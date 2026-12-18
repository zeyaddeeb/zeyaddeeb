from __future__ import annotations

import argparse
import getpass
import json
import os
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal, get_args, get_origin

import httpx
from pydantic import ValidationError

from understudy import smoke
from understudy.anatomy import PRESETS
from understudy.control import send
from understudy.distill import generate_distill_rows
from understudy.fetch import llama_bin, llama_source
from understudy.inbox import Inbox
from understudy.loop import Loop, Settings, local_client
from understudy.memory import Profile
from understudy.pins import RUNS
from understudy.schema import (
    CancelCommand,
    Command,
    RollbackCommand,
    SampleCommand,
    StatusCommand,
    TrainCommand,
    TrainSpec,
)
from understudy.site import LINK, Link, Site, SiteError
from understudy.store import Store

STATE = RUNS / "state"


def _serve_parser(sub: argparse._SubParsersAction) -> None:
    p = sub.add_parser("serve", help="serve and train one model in MLX")
    p.add_argument("--model", type=Path, required=True)
    p.add_argument("--model-id", default=None)
    p.add_argument("--state", type=Path, default=STATE)
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=8642)
    p.add_argument("--api-key-file", type=Path, default=None)
    p.add_argument("--rank", type=int, default=8)
    p.add_argument("--scale", type=float, default=20.0)
    p.add_argument("--max-tokens", type=int, default=8192)
    p.add_argument("--max-context", type=int, default=65536)
    p.add_argument("--thinking", choices=("on", "off"), default="on")
    p.add_argument("--max-waiting", type=int, default=8)
    p.add_argument("--memory-limit-gb", type=float, default=None)
    p.add_argument("--cache-gb", type=float, default=8.0)
    p.add_argument(
        "--lora-preset",
        choices=tuple(sorted(PRESETS)),
        default="default",
    )
    p.add_argument("--expert-mask", type=Path, default=None)


def _add_model_field(
    group: argparse.ArgumentParser,
    name: str,
    annotation: object,
    default: object,
) -> None:
    flag = f"--{name.replace('_', '-')}"
    origin = get_origin(annotation)
    args = get_args(annotation)
    if annotation is bool or default is True or default is False:
        if default:
            group.add_argument(flag, action="store_false", default=True)
        else:
            group.add_argument(flag, action="store_true", default=False)
        return
    if origin is Literal:
        group.add_argument(flag, choices=args, default=default)
        return
    if float in args and type(None) in args:
        group.add_argument(flag, type=float, default=default)
        return
    if int in args and type(None) in args:
        group.add_argument(flag, type=int, default=default)
        return
    group.add_argument(flag, type=type(default), default=default)


def _ctl_parser(sub: argparse._SubParsersAction) -> None:
    p = sub.add_parser("ctl", help="talk to a running server")
    p.add_argument("--state", type=Path, default=STATE)
    actions = p.add_subparsers(dest="action", required=True)
    actions.add_parser("status")
    actions.add_parser("cancel")
    actions.add_parser("rollback")
    train = actions.add_parser("train")
    train.add_argument("--data", type=Path, required=True)
    train.add_argument(
        "--drift-budget",
        dest="drift_budgets",
        type=_budget,
        action="append",
        default=[],
        metavar="KIND=NATS",
    )
    train.add_argument(
        "--kl-budget",
        dest="kl_budgets",
        type=_budget,
        action="append",
        default=[],
        metavar="KIND=NATS",
    )
    for name, field in TrainSpec.model_fields.items():
        if name in ("data", "drift_budgets", "kl_budgets"):
            continue
        _add_model_field(train, name, field.annotation, field.default)


def _link_parser(sub: argparse._SubParsersAction) -> None:
    p = sub.add_parser("link", help="connect this machine to the site")
    p.add_argument("--site", required=True)
    p.add_argument("--link", type=Path, default=LINK)


def _sync_parser(sub: argparse._SubParsersAction) -> None:
    p = sub.add_parser(
        "sync", help="collect decisions, train, draft and post status once"
    )
    p.add_argument("--state", type=Path, default=STATE)
    p.add_argument("--link", type=Path, default=LINK)
    p.add_argument("--server", default=Settings.server)
    p.add_argument("--api-key-file", type=Path, default=None)
    p.add_argument("--per-day", type=int, default=Settings.per_day)
    p.add_argument("--pending-cap", type=int, default=Settings.pending_cap)
    p.add_argument(
        "--train-hour",
        type=int,
        choices=range(24),
        default=Settings.train_hour,
        metavar="HOUR",
    )
    p.add_argument("--train-now", action="store_true")
    p.add_argument(
        "--learning-rate", type=float, default=Settings.learning_rate
    )
    p.add_argument("--replay-share", type=float, default=Settings.replay_share)
    p.add_argument(
        "--preference-weight", type=float, default=Settings.preference_weight
    )
    p.add_argument(
        "--min-gain",
        type=float,
        default=Settings.min_gain,
        help="validation margin in nats per token (default: %(default)s)",
    )
    p.add_argument(
        "--max-seq-length", type=int, default=Settings.max_seq_length
    )
    p.add_argument(
        "--drift-budget",
        dest="drift_budgets",
        type=_budget,
        action="append",
        default=[],
        metavar="KIND=NATS",
    )
    p.add_argument(
        "--kl-budget",
        dest="kl_budgets",
        type=_budget,
        action="append",
        default=[],
        metavar="KIND=NATS",
    )
    p.add_argument(
        "--preference-mode",
        choices=("sequence", "diff"),
        default=Settings.preference_mode,
    )
    p.add_argument(
        "--preference-beta", type=float, default=Settings.preference_beta
    )
    p.add_argument(
        "--preference-margin", type=float, default=Settings.preference_margin
    )
    p.add_argument("--preference-ref", action="store_true")
    p.add_argument(
        "--kl-anchor-weight", type=float, default=Settings.kl_anchor_weight
    )
    p.add_argument("--max-kl", type=float, default=Settings.max_kl)
    p.add_argument(
        "--max-entropy-drop", type=float, default=Settings.max_entropy_drop
    )
    p.add_argument(
        "--gate-mode",
        choices=("threshold", "evalue"),
        default=Settings.gate_mode,
    )
    p.add_argument("--gate-alpha", type=float, default=Settings.gate_alpha)
    p.add_argument("--gate-bound", type=float, default=Settings.gate_bound)
    p.add_argument("--require-prospective", action="store_true")
    p.add_argument(
        "--scaling-mode",
        choices=("scalar", "vector"),
        default=Settings.scaling_mode,
    )
    p.add_argument(
        "--edit-half-life-days",
        type=float,
        default=Settings.edit_half_life_days,
    )
    p.add_argument("--supersede-themes", action="store_true")
    p.add_argument("--passes", type=float, default=Settings.passes)
    p.add_argument("--max-iters", type=int, default=Settings.max_iters)
    p.add_argument(
        "--evolving-replay", type=int, default=Settings.evolving_replay
    )
    p.add_argument("--active-pool", type=int, default=Settings.active_pool)
    p.add_argument("--symmetric-choose", action="store_true")


def _link(args: argparse.Namespace) -> None:
    token = getpass.getpass("Token from the review page: ").strip()
    try:
        link = Link(site=args.site.rstrip("/"), token=token)
    except ValidationError as error:
        raise SystemExit(f"not a usable link: {error}") from error
    site = Site(link)
    try:
        site.decisions()
    except SiteError as error:
        raise SystemExit(f"the site refused the token: {error}") from error
    except httpx.HTTPError as error:
        raise SystemExit(f"could not reach {link.site}: {error}") from error
    finally:
        site.close()
    link.save(args.link)
    print(f"linked to {link.site}; the token is in {args.link}")


def sync_settings(args: argparse.Namespace) -> Settings:
    key = args.api_key_file.read_text().strip() if args.api_key_file else None
    return Settings(
        state=args.state,
        server=args.server,
        api_key=key,
        per_day=args.per_day,
        pending_cap=args.pending_cap,
        train_hour=args.train_hour,
        train_now=args.train_now,
        learning_rate=args.learning_rate,
        min_gain=args.min_gain,
        replay_share=args.replay_share,
        preference_weight=args.preference_weight,
        preference_mode=args.preference_mode,
        preference_beta=args.preference_beta,
        preference_margin=args.preference_margin,
        preference_ref=args.preference_ref,
        kl_anchor_weight=args.kl_anchor_weight,
        max_kl=args.max_kl,
        kl_budgets=dict(args.kl_budgets),
        max_entropy_drop=args.max_entropy_drop,
        gate_mode=args.gate_mode,
        gate_alpha=args.gate_alpha,
        gate_bound=args.gate_bound,
        require_prospective=args.require_prospective,
        scaling_mode=args.scaling_mode,
        edit_half_life_days=args.edit_half_life_days,
        supersede_themes=args.supersede_themes,
        passes=args.passes,
        max_iters=args.max_iters,
        evolving_replay=args.evolving_replay,
        active_pool=args.active_pool,
        symmetric_choose=args.symmetric_choose,
        max_seq_length=args.max_seq_length,
        drift_budgets=dict(args.drift_budgets),
    )


def _sync(args: argparse.Namespace) -> None:
    settings = sync_settings(args)
    site = Site(Link.load(args.link))
    try:
        with local_client(settings) as local:
            report = Loop(settings, site, local).once()
    finally:
        site.close()
    print(json.dumps(report))


def _memory(args: argparse.Namespace) -> None:
    inbox = Inbox(args.state)
    path = inbox.folder / "profile.json"
    profile = Profile.load(inbox.folder)
    if not path.exists():
        args.state.mkdir(mode=0o700, parents=True, exist_ok=True)
        inbox.folder.mkdir(mode=0o700, exist_ok=True)
        fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        with os.fdopen(fd, "w") as file:
            file.write(profile.model_dump_json(indent=2) + "\n")
    print(f"Edit preferences, facts and note overrides in {path}")
    if args.week:
        prompt = profile.week(inbox.items(), datetime.now(UTC))
        print("Private suggestions for the last seven days")
        if prompt:
            _answer(args.state, prompt)
        else:
            print("No recent corrections to summarize.")
        return
    for item in inbox.items().values():
        if item.decision and item.decision.note and not item.versions:
            print(
                json.dumps(
                    {
                        "id": item.proposal.id,
                        "theme": item.theme,
                        "note": profile.feedback(item),
                    }
                )
            )


def _ask(args: argparse.Namespace) -> None:
    inbox = Inbox(args.state)
    profile = Profile.load(inbox.folder)
    prompt = profile.prompt(args.prompt, args.kind, inbox.items())
    _answer(args.state, prompt)


def _answer(state: Path, prompt: str) -> None:
    reply = send(
        state / "control.sock",
        SampleCommand(
            adapter=Store(state).current(), prompt=prompt, limit=1024
        ),
    )
    if not reply.ok or reply.result is None:
        raise SystemExit(reply.error)
    print(reply.result["text"])


def _budget(text: str) -> tuple[str, float]:
    kind, sep, nats = text.partition("=")
    if not kind or not sep:
        raise argparse.ArgumentTypeError(f"expected KIND=NATS, got {text!r}")
    try:
        return kind, float(nats)
    except ValueError as error:
        raise argparse.ArgumentTypeError(
            f"expected KIND=NATS, got {text!r}"
        ) from error


def train_spec(args: argparse.Namespace) -> TrainSpec:
    values = {
        name: getattr(args, name)
        for name in TrainSpec.model_fields
        if name != "data"
    }
    values["drift_budgets"] = dict(args.drift_budgets)
    values["kl_budgets"] = dict(args.kl_budgets)
    return TrainSpec(data=args.data.resolve(), **values)


def _ctl(args: argparse.Namespace) -> None:
    command: Command
    match args.action:
        case "status":
            command = StatusCommand(cmd="status")
        case "cancel":
            command = CancelCommand(cmd="cancel")
        case "rollback":
            command = RollbackCommand(cmd="rollback")
        case "train":
            command = TrainCommand(cmd="train", spec=train_spec(args))
    reply = send(args.state / "control.sock", command)
    print(json.dumps(reply.model_dump(exclude_none=True), indent=2))
    if not reply.ok:
        raise SystemExit(1)


def _research_parser(sub: argparse._SubParsersAction) -> None:
    routing = sub.add_parser(
        "routing", help="map MoE routing overlap and write an expert mask"
    )
    routing.add_argument("--model", type=Path, required=True)
    routing.add_argument("--data", type=Path, required=True)
    routing.add_argument("--per-layer", type=int, default=16)
    routing.add_argument("--max-seq-length", type=int, default=1024)
    routing.add_argument("--out", type=Path, default=None)
    abl = sub.add_parser(
        "ablate", help="compare Qwen4 LoRA presets on one dataset"
    )
    abl.add_argument("--model", type=Path, required=True)
    abl.add_argument("--data", type=Path, required=True)
    abl.add_argument(
        "--preset",
        dest="presets",
        action="append",
        choices=tuple(sorted(PRESETS)),
        default=[],
    )
    abl.add_argument("--iters", type=int, default=40)
    abl.add_argument("--learning-rate", type=float, default=1e-5)
    abl.add_argument("--rank", type=int, default=8)
    abl.add_argument("--scale", type=float, default=20.0)
    abl.add_argument("--replay-share", type=float, default=0.4)
    abl.add_argument("--max-seq-length", type=int, default=1024)
    abl.add_argument(
        "--scaling-mode", choices=("scalar", "vector"), default="scalar"
    )
    abl.add_argument(
        "--gate-mode", choices=("threshold", "evalue"), default="threshold"
    )
    abl.add_argument("--max-kl", type=float, default=None)
    abl.add_argument(
        "--mode", choices=("components", "objectives"), default="components"
    )
    abl.add_argument(
        "--seed", dest="seeds", action="append", type=int, default=[]
    )
    abl.add_argument("--all-strengths", action="store_true")
    abl.add_argument("--expert-mask", type=Path, default=None)
    abl.add_argument("--out", type=Path, default=None)
    dist = sub.add_parser(
        "distill",
        help="offline experiment: write unreviewed rows from profile.json",
    )
    dist.add_argument("--state", type=Path, default=STATE)
    dist.add_argument("--server", default=Settings.server)
    dist.add_argument("--api-key-file", type=Path, default=None)
    dist.add_argument("--count", type=int, default=12)
    dist.add_argument("--out", type=Path, required=True)


def _run_research(args: argparse.Namespace) -> None:
    from understudy import ablate

    if args.command == "routing":
        print(
            ablate.run_routing(
                args.model,
                args.data,
                per_layer=args.per_layer,
                max_seq_length=args.max_seq_length,
                out_dir=args.out,
            )
        )
        return
    if args.command == "ablate":
        if args.mode == "objectives":
            preset = args.presets[0] if args.presets else "default"
            out = ablate.run_objective_ablation(
                args.model,
                args.data,
                preset=preset,
                iters=args.iters,
                learning_rate=args.learning_rate,
                rank=args.rank,
                scale=args.scale,
                replay_share=args.replay_share,
                max_seq_length=args.max_seq_length,
                expert_mask=args.expert_mask,
                out_dir=args.out,
            )
            print(out)
            print((out / "report.md").read_text())
            return
        presets = (
            tuple(args.presets)
            if args.presets
            else ablate.DEFAULT_ABLATION_PRESETS
        )
        out = ablate.run_ablation(
            args.model,
            args.data,
            presets=presets,
            iters=args.iters,
            learning_rate=args.learning_rate,
            rank=args.rank,
            scale=args.scale,
            replay_share=args.replay_share,
            max_seq_length=args.max_seq_length,
            scaling_mode=args.scaling_mode,
            gate_mode=args.gate_mode,
            max_kl=args.max_kl,
            expert_mask=args.expert_mask,
            seeds=tuple(args.seeds) if args.seeds else (0,),
            all_strengths=args.all_strengths,
            out_dir=args.out,
        )
        print(out)
        print((out / "report.md").read_text())
        return
    inbox = Inbox(args.state)
    profile = Profile.load(inbox.folder)
    key = args.api_key_file.read_text().strip() if args.api_key_file else None
    settings = Settings(state=args.state, server=args.server, api_key=key)
    day = datetime.now(UTC).date().isoformat()
    with local_client(settings) as local:
        rows = generate_distill_rows(
            local, profile, inbox.items(), day, args.count
        )
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text("".join(json.dumps(r) + "\n" for r in rows))
    print(json.dumps({"out": str(args.out), "rows": len(rows)}))


def parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="understudy")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("fetch")
    trip = sub.add_parser("roundtrip")
    trip.add_argument("--iters", type=int, default=200)
    trip.add_argument("--rank", type=int, default=8)
    trip.add_argument("--learning-rate", type=float, default=1e-4)
    trip.add_argument("--seed", type=int, default=0)
    _serve_parser(sub)
    _ctl_parser(sub)
    _link_parser(sub)
    _sync_parser(sub)
    memory = sub.add_parser(
        "memory", help="list feedback and initialize the local profile"
    )
    memory.add_argument("--state", type=Path, default=STATE)
    memory.add_argument(
        "--week",
        action="store_true",
        help="summarize the week's feedback privately",
    )
    ask = sub.add_parser("ask", help="answer privately with matching context")
    ask.add_argument("--state", type=Path, default=STATE)
    ask.add_argument("--kind", choices=("reply", "code", "chat", "task"))
    ask.add_argument("prompt")
    prep = sub.add_parser("convert", help="fetch Qwen4 and quantize for MLX")
    prep.add_argument("--source", type=Path, default=None)
    prep.add_argument("--out", type=Path, default=None)
    prep.add_argument("--bits", type=int, default=4)
    check = sub.add_parser("smoke", help="serve, train and swap end to end")
    check.add_argument("--model", type=Path, required=True)
    check.add_argument("--iters", type=int, default=100)
    check.add_argument("--memory-limit-gb", type=float, default=None)
    _research_parser(sub)
    return parser


def main() -> None:
    args = parser().parse_args()

    match args.command:
        case "fetch":
            print(llama_bin())
            print(llama_source())
        case "roundtrip":
            from understudy import roundtrip
            from understudy.train import Recipe

            recipe = Recipe(
                iters=args.iters,
                rank=args.rank,
                learning_rate=args.learning_rate,
                seed=args.seed,
            )
            run_dir = roundtrip.run(recipe)
            report = json.loads((run_dir / "report.json").read_text())
            print(run_dir)
            print(json.dumps(report["verdict"], indent=2))
        case "serve":
            from understudy import serve

            key = (
                args.api_key_file.read_text().strip()
                if args.api_key_file
                else None
            )
            serve.run(
                serve.Options(
                    model=args.model,
                    model_id=args.model_id or args.model.name,
                    state=args.state,
                    host=args.host,
                    port=args.port,
                    api_key=key,
                    rank=args.rank,
                    scale=args.scale,
                    max_tokens=args.max_tokens,
                    max_context=args.max_context,
                    thinking=args.thinking == "on",
                    max_waiting=args.max_waiting,
                    memory_limit_gb=args.memory_limit_gb,
                    cache_gb=args.cache_gb,
                    lora_preset=args.lora_preset,
                    expert_mask=args.expert_mask,
                )
            )
        case "ctl":
            _ctl(args)
        case "link":
            _link(args)
        case "sync":
            _sync(args)
        case "memory":
            _memory(args)
        case "ask":
            _ask(args)
        case "convert":
            from understudy import qwen4

            source = args.source or qwen4.fetch()
            out = args.out or qwen4.default_out(args.bits)
            done = qwen4.quantize(source, out, bits=args.bits)
            print(done)
            print((done / "footprint.json").read_text())
        case "smoke":
            out = smoke.run(
                args.model,
                iters=args.iters,
                memory_limit_gb=args.memory_limit_gb,
            )
            print(out)
        case "routing" | "ablate" | "distill":
            _run_research(args)


if __name__ == "__main__":
    main()
