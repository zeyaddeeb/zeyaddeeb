from __future__ import annotations

import gc
import json
import platform
import subprocess
import time
from importlib.metadata import version
from pathlib import Path
from typing import Any

import mlx.core as mx
import numpy as np
from huggingface_hub import snapshot_download

from understudy import corpus
from understudy.adapter import to_peft
from understudy.convert import adapter_gguf, base_gguf
from understudy.fetch import llama_bin
from understudy.llama import Server
from understudy.mlxref import Reference
from understudy.pins import BASE_REPO, BASE_REVISION, LLAMA_BUILD, RUNS
from understudy.train import Recipe, train_lora

SCALES = (0.0, 1.0)
TOP = 10
GATE = {
    "top1_agreement_min": 0.98,
    "effect_correlation_min": 0.99,
    "effect_relative_error_max": 0.10,
    "greedy_identical_min": 0.75,
}


def hf_snapshot() -> Path:
    return Path(snapshot_download(BASE_REPO, revision=BASE_REVISION))


def lora(scale: float) -> list[dict[str, float]]:
    return [{"id": 0, "scale": scale}]


def machine() -> dict[str, Any]:
    def sysctl(name: str) -> str:
        return subprocess.run(
            ["sysctl", "-n", name], capture_output=True, text=True, check=True
        ).stdout.strip()

    return {
        "chip": sysctl("machdep.cpu.brand_string"),
        "memory_gb": int(sysctl("hw.memsize")) / 2**30,
        "macos": platform.mac_ver()[0],
        "mlx": version("mlx"),
        "mlx_lm": version("mlx-lm"),
        "llama_cpp": LLAMA_BUILD,
        "base": f"{BASE_REPO}@{BASE_REVISION}",
    }


def compare_tokenization(
    ref: Reference, srv: Server, texts: list[str]
) -> dict[str, Any]:
    same = sum(ref.encode(t) == srv.tokenize(t) for t in texts)
    return {"texts": len(texts), "identical": same}


def compare_logits(
    ref: Reference, srv: Server, texts: list[str]
) -> dict[str, Any]:
    agree = {s: [] for s in SCALES}
    clear_miss = {s: 0 for s in SCALES}
    top_diff = {s: [] for s in SCALES}
    nll_mlx = {s: [] for s in SCALES}
    effect_mlx: list[float] = []
    effect_llama: list[float] = []
    positions = 0
    covered = 0
    started = time.perf_counter()
    for text in texts:
        tokens = ref.encode(text)
        rows = {}
        for s in SCALES:
            ref.set_scale(s)
            rows[s] = ref.logprobs(tokens)
        for p in range(1, len(tokens)):
            positions += 1
            truth = tokens[p]
            tops = {}
            for s in SCALES:
                top = srv.next_token(tokens[:p], lora=lora(s))
                tops[s] = top
                row = rows[s][p - 1]
                ranked = sorted(top, key=top.__getitem__, reverse=True)
                best = ranked[0]
                agree[s].append(best == int(np.argmax(row)))
                if best != int(np.argmax(row)):
                    gap = row[int(np.argmax(row))] - row[best]
                    if gap > 0.05:
                        clear_miss[s] += 1
                ids = ranked[:TOP]
                top_diff[s].extend(abs(top[i] - float(row[i])) for i in ids)
                nll_mlx[s].append(-float(row[truth]))
            if all(truth in tops[s] for s in SCALES):
                covered += 1
                effect_llama.append(tops[1.0][truth] - tops[0.0][truth])
                effect_mlx.append(
                    float(rows[1.0][p - 1][truth] - rows[0.0][p - 1][truth])
                )
    em = np.array(effect_mlx)
    el = np.array(effect_llama)
    return {
        "positions": positions,
        "seconds": time.perf_counter() - started,
        "per_scale": {
            str(s): {
                "top1_agreement": float(np.mean(agree[s])),
                "top1_misses_with_gap_over_0.05": clear_miss[s],
                "top10_abs_diff_mean": float(np.mean(top_diff[s])),
                "top10_abs_diff_p99": float(np.percentile(top_diff[s], 99)),
                "top10_abs_diff_max": float(np.max(top_diff[s])),
                "mlx_nll_per_token": float(np.mean(nll_mlx[s])),
            }
            for s in SCALES
        },
        "effect": {
            "covered_positions": covered,
            "mean_mlx": float(em.mean()),
            "mean_llama": float(el.mean()),
            "mean_abs_mlx": float(np.abs(em).mean()),
            "mean_abs_diff": float(np.abs(em - el).mean()),
            "correlation": float(np.corrcoef(em, el)[0, 1]),
        },
    }


def first_divergence(a: list[int], b: list[int]) -> int:
    for i, (x, y) in enumerate(zip(a, b, strict=False)):
        if x != y:
            return i
    return min(len(a), len(b)) if len(a) != len(b) else -1


def compare_greedy(
    ref: Reference,
    srv: Server,
    texts: list[str],
    prompt_tokens: int,
    max_tokens: int,
) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for s in SCALES:
        ref.set_scale(s)
        identical = 0
        splits: list[int] = []
        samples: list[dict[str, Any]] = []
        for text in texts:
            prompt = ref.encode(text)[:prompt_tokens]
            a = ref.greedy(prompt, max_tokens)
            b = srv.greedy(prompt, max_tokens, lora=lora(s))
            at = first_divergence(a, b)
            if at == -1:
                identical += 1
            else:
                splits.append(at)
            if len(samples) < 3:
                samples.append(
                    {
                        "prompt": ref.tokenizer.decode(prompt),
                        "mlx": ref.tokenizer.decode(a),
                        "llama": ref.tokenizer.decode(b),
                    }
                )
        out[str(s)] = {
            "texts": len(texts),
            "identical": identical,
            "divergence_at": splits,
            "samples": samples,
        }
    return out


def distance(a: dict[int, float], b: dict[int, float]) -> float:
    ids = sorted(b, key=b.__getitem__, reverse=True)[:20]
    shared = [i for i in ids if i in a]
    if len(shared) < len(ids) // 2:
        return float("inf")
    return max(abs(a[i] - b[i]) for i in shared)


def lora_semantics(srv: Server, prompt: list[int]) -> dict[str, Any]:
    base = srv.next_token(prompt, lora=lora(0.0))
    tuned = srv.next_token(prompt, lora=lora(1.0))

    def which(top: dict[int, float]) -> dict[str, Any]:
        d0, d1 = distance(top, base), distance(top, tuned)
        return {
            "acts_as": "base" if d0 < d1 else "adapter",
            "to_base": d0,
            "to_adapter": d1,
        }

    checks: dict[str, Any] = {
        "adapter_effect_max_abs": distance(base, tuned),
        "listed_at_start": srv.adapters_state(),
        "no_field_at_start": which(srv.next_token(prompt, lora=None)),
        "empty_list": which(srv.next_token(prompt, lora=[])),
        "scale_1": which(srv.next_token(prompt, lora=lora(1.0))),
        "no_field_after_scale_1": which(srv.next_token(prompt, lora=None)),
        "unknown_id_7": which(
            srv.next_token(prompt, lora=[{"id": 7, "scale": 1.0}])
        ),
    }
    lead = max(tuned, key=tuned.__getitem__)
    half = srv.next_token(prompt, lora=lora(0.5))
    checks["scale_0.5_lead_token"] = {
        "base": base.get(lead),
        "half": half.get(lead),
        "adapter": tuned[lead],
    }
    sequence = []
    for s in (0.0, 1.0, 0.0, 1.0):
        top = srv.next_token(prompt, lora=lora(s), cache_prompt=True)
        sequence.append({"asked": s, **which(top)})
    checks["cached_alternation"] = sequence
    srv.next_token(prompt[:-4], lora=lora(1.0), cache_prompt=True)
    checks["cached_prefix_then_switch_to_base"] = which(
        srv.next_token(prompt, lora=lora(0.0), cache_prompt=True)
    )
    srv.set_global(1.0)
    checks["global_1_no_field"] = which(srv.next_token(prompt, lora=None))
    checks["global_1_empty_list"] = which(srv.next_token(prompt, lora=[]))
    checks["global_1_field_0"] = which(srv.next_token(prompt, lora=lora(0.0)))
    srv.set_global(0.0)
    checks["global_0_no_field"] = which(srv.next_token(prompt, lora=None))
    checks["listed_at_end"] = srv.adapters_state()
    return checks


def verdict(logits: dict[str, Any], greedy: dict[str, Any]) -> dict[str, Any]:
    scales = logits["per_scale"]
    effect = logits["effect"]
    relative = effect["mean_abs_diff"] / effect["mean_abs_mlx"]
    tuned = greedy["1.0"]
    checks = {
        "top1_agreement": min(s["top1_agreement"] for s in scales.values())
        >= GATE["top1_agreement_min"],
        "effect_correlation": effect["correlation"]
        >= GATE["effect_correlation_min"],
        "effect_relative_error": relative <= GATE["effect_relative_error_max"],
        "greedy_identical": tuned["identical"] / tuned["texts"]
        >= GATE["greedy_identical_min"],
    }
    return {
        "thresholds": GATE,
        "effect_relative_error": relative,
        "checks": checks,
        "passed": all(checks.values()),
    }


def run(
    recipe: Recipe,
    *,
    prompt_tokens: int = 12,
    max_tokens: int = 48,
) -> Path:
    stamp = time.strftime("%Y%m%d-%H%M%S")
    run_dir = RUNS / f"roundtrip-{stamp}"
    run_dir.mkdir(parents=True)
    hf_dir = hf_snapshot()
    report: dict[str, Any] = {"machine": machine()}

    report["corpus"] = corpus.build(run_dir / "data", seed=recipe.seed)
    report["training"] = train_lora(
        hf_dir, run_dir / "data", run_dir / "mlx-adapter", recipe
    )
    gc.collect()
    mx.clear_cache()

    report["peft"] = to_peft(
        run_dir / "mlx-adapter", hf_dir, run_dir / "peft", BASE_REPO
    )
    adapter = adapter_gguf(run_dir / "peft", hf_dir, run_dir / "adapter.gguf")
    base = base_gguf(hf_dir)
    report["files"] = {
        "base_gguf": str(base),
        "adapter_gguf_bytes": adapter.stat().st_size,
    }

    ref = Reference(hf_dir, run_dir / "mlx-adapter")
    texts = corpus.read(run_dir / "data" / "test.jsonl")
    with Server(
        llama_bin(), base, (adapter,), run_dir / "llama-server.log"
    ) as srv:
        report["tokenization"] = compare_tokenization(ref, srv, texts)
        report["logits"] = compare_logits(ref, srv, texts)
        report["greedy"] = compare_greedy(
            ref, srv, texts, prompt_tokens, max_tokens
        )
        report["lora_semantics"] = lora_semantics(
            srv, ref.encode(texts[0])[:32]
        )
    report["verdict"] = verdict(report["logits"], report["greedy"])
    (run_dir / "report.json").write_text(
        json.dumps(report, indent=2, default=str) + "\n"
    )
    return run_dir
