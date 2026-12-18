from __future__ import annotations

import ast
import operator
from pathlib import Path
from typing import TYPE_CHECKING, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from understudy.data import owner_row
from understudy.draft import TOOLBOX
from understudy.text import ToolScanner

if TYPE_CHECKING:
    from understudy.engine import MlxEngine, Params


class Check(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["code", "tools", "text"] = "text"
    prompt: str = Field(min_length=1, max_length=6000)
    required: list[str] = Field(default_factory=list)
    forbidden: list[str] = Field(default_factory=list)

    @model_validator(mode="after")
    def has_test(self) -> Check:
        terms = self.required + self.forbidden
        if (self.kind == "text" and not terms) or any(
            not t.strip() for t in terms
        ):
            raise ValueError("provide required or forbidden phrases")
        return self

    def _passes_tool(
        self, engine: MlxEngine, text: str, tools: list[dict]
    ) -> bool:
        if not engine.tool_markers:
            return False
        scanner = ToolScanner(*engine.tool_markers)
        calls = [part.text for part in scanner.feed(text) if part.call]
        if len(calls) != 1 or scanner.flush().strip():
            return False
        try:
            call = engine.parse_tool(calls[0].strip(), tools)
        except ValueError, KeyError, TypeError, IndexError:
            return False
        args = call.get("arguments")
        return (
            call.get("name") == "read_file"
            and isinstance(args, dict)
            and set(args) == {"path"}
            and args.get("path") in ("src/menu.py", "./src/menu.py")
        )

    def passes(self, engine: MlxEngine, params: Params) -> bool:
        tools = (
            [tool.openai() for tool in TOOLBOX]
            if self.kind == "tools"
            else None
        )
        text = engine.sample(params, self.prompt, 256, tools)
        if self.kind == "code":
            return correct_code(text)
        if self.kind == "tools":
            return self._passes_tool(engine, text, tools or [])
        answer = text.casefold()
        return (
            bool(text)
            and all(t.casefold() in answer for t in self.required)
            and not any(t.casefold() in answer for t in self.forbidden)
        )


BUILTIN = (
    Check(
        kind="code",
        prompt=(
            "Write only a Python function def total(n): with a single return "
            "expression for the sum from 1 to n. Use only n, integer "
            "constants, parentheses, +, -, * and //."
        ),
    ),
    Check(
        kind="tools",
        prompt=("Read src/menu.py once with read_file. No other calls."),
    ),
)


def checks(folder: Path) -> list[dict]:
    path = folder / "checks.jsonl"
    lines = path.read_bytes().splitlines() if path.exists() else []
    personal = [
        owner_row(Check, line, f"{path.name} line {number}")
        for number, line in enumerate(lines, 1)
        if line.strip()
    ]
    return [c.model_dump() for c in (*BUILTIN, *personal)]


OPS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.FloorDiv: operator.floordiv,
}


def _value(node: ast.expr, n: int) -> int:
    match node:
        case ast.Name(id="n"):
            return n
        case ast.Constant(value=v) if type(v) is int and abs(v) < 10000:
            return v
        case ast.BinOp(left, op, right) if type(op) in OPS:
            return OPS[type(op)](_value(left, n), _value(right, n))
        case _:
            raise ValueError("unsupported syntax")


def _extract_code(text: str) -> str:
    stripped = text.strip()
    if "```" not in stripped:
        return stripped
    parts = stripped.split("```")
    for block in parts[1::2]:
        lines = block.splitlines()
        if lines and lines[0].strip().lower() in ("python", "py", ""):
            lines = lines[1:]
        candidate = "\n".join(lines).strip()
        if candidate:
            return candidate
    return stripped


def _single_n_arg(args: ast.arguments) -> bool:
    return (
        not args.posonlyargs
        and not args.kwonlyargs
        and args.vararg is None
        and args.kwarg is None
        and not args.defaults
        and len(args.args) == 1
        and args.args[0].arg == "n"
    )


def correct_code(text: str) -> bool:
    source = _extract_code(text)
    try:
        [fn] = ast.parse(source).body
        if (
            not isinstance(fn, ast.FunctionDef)
            or fn.name != "total"
            or fn.decorator_list
            or not _single_n_arg(fn.args)
        ):
            return False
        body = fn.body
        if (
            len(body) == 2
            and isinstance(body[0], ast.Expr)
            and isinstance(body[0].value, ast.Constant)
            and isinstance(body[0].value.value, str)
        ):
            body = body[1:]
        [statement] = body
        if not isinstance(statement, ast.Return) or not statement.value:
            return False
        return all(
            _value(statement.value, n) == n * (n + 1) // 2
            for n in (0, 1, 2, 7, 100)
        )
    except ValueError, SyntaxError, ZeroDivisionError, RecursionError:
        return False
