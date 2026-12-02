import http.client
import json
import sys

import duckdb

from .config import method_sha256
from .data import pack
from .kernels import gate

USAGE = "usage: crispr-research gate | pack [--optional] [--rebuild]"


def main() -> int:
    args = sys.argv[1:]
    if args == ["gate"]:
        return _gate()
    if args and args[0] == "pack":
        flags = set(args[1:])
        if flags <= {"--optional", "--rebuild"}:
            return _pack(
                optional="--optional" in flags,
                rebuild="--rebuild" in flags,
            )

    print(USAGE, file=sys.stderr)
    return 2


def _gate() -> int:
    report = gate.run() | {"method": method_sha256()[:12]}
    print(json.dumps(report, indent=2))

    if not (report["replicated"] and report["limits_held"]):
        return 1

    return 0


def _pack(*, optional: bool, rebuild: bool = False) -> int:
    try:
        report = pack.prepare(rebuild=True) if rebuild else pack.prepare()
    except (
        OSError,
        RuntimeError,
        http.client.HTTPException,
        duckdb.Error,
    ) as error:
        why = f"{type(error).__name__}: {error}"
        print(json.dumps({"pack": "unavailable", "why": why}), file=sys.stderr)

        return 0 if optional else 1

    print(json.dumps(report, indent=2))

    return 0
