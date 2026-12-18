from __future__ import annotations

import gc
import json
from datetime import datetime
from pathlib import Path
from typing import Any, Literal

import mlx.core as mx

from understudy.anatomy import (
    PRESETS,
    detect_mtp,
    routing_overlap,
    save_expert_mask,
    select_experts,
)
from understudy.anatomy_mlx import capture_routing_stats
from understudy.data import load_kinds, load_split
from understudy.engine import MlxEngine, MlxSession, scaled
from understudy.gate import STRENGTHS, judge
from understudy.pins import RUNS
from understudy.schema import TrainSpec
from understudy.worker import Outcome

DEFAULT_ABLATION_PRESETS = (
    "default",
    "shared_only",
    "hyper_only",
    "routed_experts",
)


def _worst(values: dict[str, float] | None, *, mode: str = "max") -> str:
    if not values:
        return "-"
    val = min(values.values()) if mode == "min" else max(values.values())
    return f"{val:+.4f}" if mode != "kl" else f"{val:.4f}"


def format_report(rows: list[dict[str, Any]]) -> str:
    header = (
        "| Preset | Seed | Params | Valid gain | Worst drift | Worst KL | "
        "Min dH | Strength | Passed | Train s |"
    )
    sep = (
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: |"
    )
    lines = [header, sep]
    for row in rows:
        metrics = row.get("metrics") or {}
        seed = row.get("seed", 0)
        if "error" in row:
            lines.append(
                f"| `{row['preset']}` | {seed} | - | ERROR | - | - | - | - "
                "| no | - |"
            )
            continue
        lines.append(
            f"| `{row['preset']}` "
            f"| {seed} "
            f"| {row.get('lora_parameters', 0):,} "
            f"| {metrics.get('gain', 0.0):+.4f} "
            f"| {_worst(metrics.get('drift'))} "
            f"| {_worst(metrics.get('kl'), mode='kl')} "
            f"| {_worst(metrics.get('entropy_delta'), mode='min')} "
            f"| {metrics.get('strength', 1.0):.2f} "
            f"| {'yes' if row.get('passed') else 'no'} "
            f"| {metrics.get('train_seconds', 0.0):.1f} |"
        )
    return "\n".join(lines) + "\n"


def _stamp_dir(prefix: str, out_dir: Path | None) -> Path:
    target = (
        out_dir
        if out_dir is not None
        else RUNS / f"{prefix}-{datetime.now().strftime('%Y%m%d-%H%M%S')}"
    )
    target.mkdir(parents=True, exist_ok=True)
    return target


def run_routing(
    model_dir: Path,
    data_dir: Path,
    *,
    per_layer: int = 16,
    max_seq_length: int = 1024,
    out_dir: Path | None = None,
) -> Path:
    target = _stamp_dir("routing", out_dir)
    engine = MlxEngine(model_dir, model_dir.name)
    domains = dict(load_kinds(data_dir / "general.jsonl", engine.tokenizer))
    domains["owner"] = load_split(data_dir / "train.jsonl", engine.tokenizer)
    stats = capture_routing_stats(
        engine.model, domains, max_seq_length=max_seq_length
    )
    overlap = routing_overlap(stats)
    expert_map = select_experts(
        stats,
        owner_domain="owner",
        protected_domains=("code", "tools"),
        per_layer=per_layer,
    )
    save_expert_mask(target / "expert_mask.json", expert_map)
    payload = {
        "model": str(model_dir),
        "data": str(data_dir),
        "per_layer": per_layer,
        "mtp": engine.mtp_info,
        "overlap": overlap,
        "expert_mask": str(target / "expert_mask.json"),
    }
    (target / "routing.json").write_text(json.dumps(payload, indent=2) + "\n")
    return target


def _run_preset(
    model_dir: Path,
    preset: str,
    spec: TrainSpec,
    *,
    rank: int,
    scale: float,
    expert_mask: Path | None,
    all_strengths: bool = False,
) -> dict[str, Any]:
    if preset not in PRESETS:
        raise ValueError(f"unknown preset {preset!r}")
    use_mask = expert_mask if preset == "routed_experts" else None
    engine = MlxEngine(
        model_dir,
        model_dir.name,
        rank=rank,
        scale=scale,
        lora_preset=preset,
        expert_mask=use_mask,
    )
    info = engine.describe()
    session = MlxSession(engine, spec, engine.serving())
    if all_strengths:
        result = _evaluate_all_strengths(session, spec)
    else:
        result = _finish_session(session)
    session.close()
    del session, engine
    gc.collect()
    mx.clear_cache()
    return {
        "preset": preset,
        "seed": spec.seed,
        "lora_parameters": info["lora_parameters"],
        "keys": info["keys"],
        **result,
    }


def _finish_session(session: MlxSession) -> dict[str, Any]:
    result: Outcome | None = None
    while result is None:
        stepped = session.step()
        if isinstance(stepped, Outcome):
            result = stepped
    return {
        "passed": result.passed,
        "reasons": result.reasons,
        "metrics": result.metrics,
    }


def _eval_phase(session: MlxSession, name: str) -> None:
    session.phase = name
    session._eval = None
    while session.phase == name:
        session.step()


def _evaluate_all_strengths(
    session: MlxSession, spec: TrainSpec
) -> dict[str, Any]:
    while session.phase == "train":
        session.step()
    trained_params = session.engine._lora()
    session.params = trained_params
    _eval_phase(session, "serving_valid")
    for kind in session.kinds:
        _eval_phase(session, f"base_{kind}")
    all_trials: list[dict[str, Any]] = []
    chosen_trial: dict[str, Any] | None = None
    for strength in STRENGTHS:
        session.strength = strength
        session.candidate = scaled(trained_params, strength)
        session._kl = {}
        session._entropy_delta = {}
        _eval_phase(session, "candidate_valid")
        for kind in session.kinds:
            session.phase = f"candidate_{kind}"
            session._eval = None
            while session.phase == f"candidate_{kind}":
                dataset = session.kinds[kind]
                session._start_eval_phase(
                    session.phase, dataset, False, False, kind
                )
                assert session._eval is not None
                try:
                    batch, lengths = next(session._eval)
                except StopIteration:
                    session.results[session.phase] = (
                        session._sum / session._count
                    )
                    if session._kl_count > 0:
                        session._kl[kind] = session._kl_sum / session._kl_count
                        session._entropy_delta[kind] = (
                            session._ent_sum / session._kl_count
                        )
                    session._eval = None
                    break
                value, count = session._score_eval_batch(
                    session.candidate,
                    batch,
                    lengths,
                    is_base_kind=False,
                    is_cand_kind=True,
                    kind_name=kind,
                )
                session._batch_idx += 1
                session._sum += value * count
                session._count += count
        verdict = judge(
            session.results,
            session.kinds,
            spec,
            kl=session._kl,
            entropy_delta=session._entropy_delta,
            evalue=session._current_evalue(),
            prospective_gain=session._prospective_gain(),
        )
        entry: dict[str, Any] = {
            "strength": strength,
            "valid": round(session.results["candidate_valid"], 5),
            "gain": round(verdict.gain, 5),
            "drift": {k: round(v, 5) for k, v in verdict.drift.items()},
            "kl": {k: round(v, 5) for k, v in (verdict.kl or {}).items()},
            "entropy_delta": {
                k: round(v, 5)
                for k, v in (verdict.entropy_delta or {}).items()
            },
            "passed": verdict.passed,
            "reasons": verdict.reasons,
        }
        all_trials.append(entry)
        if chosen_trial is None and verdict.passed:
            chosen_trial = entry
    picked = chosen_trial or all_trials[0]
    return {
        "passed": bool(picked["passed"]),
        "reasons": list(picked["reasons"]),
        "metrics": {
            "serving_valid": round(session.results["serving_valid"], 5),
            "candidate_valid": picked["valid"],
            "gain": picked["gain"],
            "drift": picked["drift"],
            "kl": picked["kl"],
            "entropy_delta": picked["entropy_delta"],
            "strength": picked["strength"],
            "trials": all_trials,
            "iters": session.done,
            "trained_tokens": session.trained_tokens,
            "train_seconds": round(session.train_seconds, 2),
            "peak_memory_gb": round(mx.get_peak_memory() / 1e9, 2),
        },
    }


def run_ablation(
    model_dir: Path,
    data_dir: Path,
    *,
    presets: tuple[str, ...] = DEFAULT_ABLATION_PRESETS,
    iters: int = 40,
    learning_rate: float = 1e-5,
    rank: int = 8,
    scale: float = 20.0,
    replay_share: float = 0.4,
    max_seq_length: int = 1024,
    scaling_mode: Literal["scalar", "vector"] = "scalar",
    gate_mode: Literal["threshold", "evalue"] = "threshold",
    max_kl: float | None = None,
    expert_mask: Path | None = None,
    seeds: tuple[int, ...] = (0,),
    all_strengths: bool = False,
    out_dir: Path | None = None,
) -> Path:
    target = _stamp_dir("ablate", out_dir)
    if "routed_experts" in presets and expert_mask is None:
        routing_dir = run_routing(
            model_dir,
            data_dir,
            max_seq_length=max_seq_length,
            out_dir=target / "routing",
        )
        expert_mask = routing_dir / "expert_mask.json"
    rows: list[dict[str, Any]] = []
    for seed in seeds:
        spec = TrainSpec(
            data=data_dir.resolve(),
            iters=iters,
            learning_rate=learning_rate,
            replay_share=replay_share,
            max_seq_length=max_seq_length,
            scaling_mode=scaling_mode,
            gate_mode=gate_mode,
            max_kl=max_kl,
            seed=seed,
        )
        for preset in presets:
            try:
                row = _run_preset(
                    model_dir,
                    preset,
                    spec,
                    rank=rank,
                    scale=scale,
                    expert_mask=expert_mask,
                    all_strengths=all_strengths,
                )
            except Exception as error:
                row = {
                    "preset": preset,
                    "seed": seed,
                    "error": str(error),
                    "passed": False,
                }
            rows.append(row)
            report = {
                "model": str(model_dir),
                "data": str(data_dir),
                "seeds": list(seeds),
                "all_strengths": all_strengths,
                "expert_mask": str(expert_mask) if expert_mask else None,
                "mtp": detect_mtp(model_dir),
                "results": rows,
            }
            (target / "report.json").write_text(
                json.dumps(report, indent=2) + "\n"
            )
            (target / "report.md").write_text(format_report(rows))
            print(
                f"ablate {preset} seed={seed}: passed={row.get('passed')}",
                flush=True,
            )
    return target


def run_objective_ablation(
    model_dir: Path,
    data_dir: Path,
    *,
    preset: str = "default",
    iters: int = 40,
    learning_rate: float = 1e-5,
    rank: int = 8,
    scale: float = 20.0,
    replay_share: float = 0.4,
    max_seq_length: int = 1024,
    expert_mask: Path | None = None,
    out_dir: Path | None = None,
) -> Path:
    target = _stamp_dir("objectives", out_dir)
    configs: tuple[tuple[str, dict[str, Any]], ...] = (
        ("sft", {"preference_weight": 0.0, "kl_anchor_weight": 0.0}),
        (
            "sequence_pref",
            {
                "preference_weight": 0.2,
                "preference_mode": "sequence",
                "preference_ref": False,
                "kl_anchor_weight": 0.0,
            },
        ),
        (
            "diff_pref",
            {
                "preference_weight": 0.2,
                "preference_mode": "diff",
                "preference_ref": False,
                "kl_anchor_weight": 0.0,
            },
        ),
        (
            "diff_ref_kl",
            {
                "preference_weight": 0.2,
                "preference_mode": "diff",
                "preference_ref": True,
                "kl_anchor_weight": 0.1,
            },
        ),
    )
    rows: list[dict[str, Any]] = []
    for label, overrides in configs:
        spec = TrainSpec(
            data=data_dir.resolve(),
            iters=iters,
            learning_rate=learning_rate,
            replay_share=replay_share,
            max_seq_length=max_seq_length,
            **overrides,
        )
        try:
            row = _run_preset(
                model_dir,
                preset,
                spec,
                rank=rank,
                scale=scale,
                expert_mask=expert_mask,
            )
            row["preset"] = label
        except Exception as error:
            row = {"preset": label, "error": str(error), "passed": False}
        rows.append(row)
    report = {
        "model": str(model_dir),
        "data": str(data_dir),
        "base_preset": preset,
        "mtp": detect_mtp(model_dir),
        "results": rows,
    }
    (target / "report.json").write_text(json.dumps(report, indent=2) + "\n")
    (target / "report.md").write_text(format_report(rows))
    return target
