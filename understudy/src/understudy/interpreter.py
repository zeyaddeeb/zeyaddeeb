from __future__ import annotations

import ast
import builtins
import operator
import warnings
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any

FUEL = 10_000
DEPTH = 50
LARGEST = 10**12
PASSED = "1 passed"
UNVERIFIED = "This simulator cannot verify that implementation."

ALLOWED = (
    ast.Module,
    ast.FunctionDef,
    ast.arguments,
    ast.arg,
    ast.ImportFrom,
    ast.alias,
    ast.Global,
    ast.Return,
    ast.Assign,
    ast.AugAssign,
    ast.If,
    ast.For,
    ast.While,
    ast.Break,
    ast.Continue,
    ast.Pass,
    ast.Assert,
    ast.Expr,
    ast.Constant,
    ast.Name,
    ast.Load,
    ast.Store,
    ast.BoolOp,
    ast.boolop,
    ast.UnaryOp,
    ast.Not,
    ast.USub,
    ast.BinOp,
    ast.Add,
    ast.Sub,
    ast.Mult,
    ast.FloorDiv,
    ast.Mod,
    ast.Compare,
    ast.cmpop,
    ast.IfExp,
    ast.NamedExpr,
    ast.Dict,
    ast.Subscript,
    ast.Attribute,
    ast.Call,
    ast.GeneratorExp,
    ast.comprehension,
)

MATH = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.FloorDiv: operator.floordiv,
    ast.Mod: operator.mod,
}

COMPARE = {
    ast.Eq: operator.eq,
    ast.NotEq: operator.ne,
    ast.Lt: operator.lt,
    ast.LtE: operator.le,
    ast.Gt: operator.gt,
    ast.GtE: operator.ge,
    ast.Is: operator.is_,
    ast.IsNot: operator.is_not,
    ast.In: lambda item, group: operator.contains(group, item),
    ast.NotIn: lambda item, group: not operator.contains(group, item),
}

BUILTINS = {
    "range": range,
    "any": any,
    "all": all,
    "bool": bool,
    "len": len,
    "object": object,
}

TEST_ERRORS = (
    AssertionError,
    ArithmeticError,
    ImportError,
    LookupError,
    NameError,
    TypeError,
    ValueError,
)


class Unsupported(Exception):
    pass


class _Break(Exception):
    pass


class _Continue(Exception):
    pass


class _Return(Exception):
    def __init__(self, value: Any) -> None:
        super().__init__()
        self.value = value


@dataclass(eq=False)
class Function:
    node: ast.FunctionDef
    module: dict[str, Any]
    defaults: list[Any]
    local: frozenset[str]


@dataclass(eq=False)
class Scope:
    module: dict[str, Any]
    names: dict[str, Any]
    local: frozenset[str] = frozenset()
    outer: Scope | None = None


def _bound(node: ast.AST) -> set[str]:
    children = (
        [node.iter, *node.ifs]
        if isinstance(node, ast.comprehension)
        else ast.iter_child_nodes(node)
    )
    names = (
        {node.id}
        if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store)
        else set()
    )
    return names.union(*(_bound(child) for child in children))


def _local(node: ast.FunctionDef) -> frozenset[str]:
    names = {arg.arg for arg in node.args.args}
    shared: set[str] = set()
    for statement in node.body:
        names |= _bound(statement)
        for inner in ast.walk(statement):
            if isinstance(inner, ast.Global):
                shared |= set(inner.names)
    return frozenset(names - shared)


def _parse(source: str, name: str) -> ast.Module:
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        compile(source, name, "exec", dont_inherit=True)
        tree = ast.parse(source, name)
    for node in ast.walk(tree):
        if isinstance(node, ast.arg):
            node.annotation = None
        elif isinstance(node, ast.FunctionDef):
            node.returns = None
    if not all(isinstance(node, ALLOWED) for node in ast.walk(tree)):
        raise Unsupported
    for node in ast.walk(tree):
        if isinstance(node, ast.FunctionDef) and any(
            isinstance(inner, ast.FunctionDef | ast.ImportFrom)
            for statement in node.body
            for inner in ast.walk(statement)
        ):
            raise Unsupported
    return tree


class Machine:
    def __init__(self, files: dict[str, str]) -> None:
        self.files = files
        self.modules: dict[str, dict[str, Any]] = {}
        self.loading: set[str] = set()
        self.fuel = FUEL
        self.depth = 0

    def _spend(self) -> None:
        self.fuel -= 1
        if self.fuel < 0:
            raise Unsupported

    def test(self, name: str) -> str:
        names: dict[str, Any] = {}
        scope = Scope(names, names)
        for statement in _parse(self.files[name], name).body:
            try:
                self._step(statement, scope)
            except SyntaxError:
                raise
            except TEST_ERRORS as error:
                return (
                    f"{name}:{statement.lineno} "
                    f"{type(error).__name__}: {error}"
                )
        return PASSED

    def _load(self, name: str) -> dict[str, Any]:
        if name in self.modules:
            return self.modules[name]
        if name not in self.files or name in self.loading:
            raise Unsupported
        self.loading.add(name)
        names: dict[str, Any] = {}
        self._run(_parse(self.files[name], name).body, Scope(names, names))
        self.modules[name] = names
        return names

    def _run(self, body: list[ast.stmt], scope: Scope) -> None:
        for statement in body:
            self._step(statement, scope)

    def _assign(self, name: str, value: Any, scope: Scope) -> None:
        target = scope.names if name in scope.local else scope.module
        target[name] = value

    def _lookup(self, name: str, scope: Scope) -> Any:
        at: Scope | None = scope
        while at is not None:
            if name in at.local:
                if name in at.names:
                    return at.names[name]
                raise UnboundLocalError(
                    f"cannot access local variable {name!r} where it is not "
                    "associated with a value"
                )
            at = at.outer
        if name in scope.module:
            return scope.module[name]
        if name in BUILTINS:
            return BUILTINS[name]
        if hasattr(builtins, name) or name.startswith("__"):
            raise Unsupported
        raise NameError(f"name {name!r} is not defined")

    def _step(self, node: ast.stmt, scope: Scope) -> None:
        self._spend()
        match node:
            case ast.FunctionDef():
                self._define(node, scope)
            case ast.ImportFrom():
                self._import(node, scope)
            case ast.If(test=test, body=body, orelse=orelse):
                chosen = body if self._value(test, scope) else orelse
                self._run(chosen, scope)
            case ast.For():
                self._for(node, scope)
            case ast.While():
                self._while(node, scope)
            case _:
                self._simple(node, scope)

    def _simple(self, node: ast.stmt, scope: Scope) -> None:
        match node:
            case ast.Return(value=value):
                raise _Return(
                    None if value is None else self._value(value, scope)
                )
            case ast.Assign(targets=[ast.Name(id=name)], value=value):
                self._assign(name, self._value(value, scope), scope)
            case ast.AugAssign(target=ast.Name(id=name), op=op, value=value):
                old = self._lookup(name, scope)
                new = self._math(op, old, self._value(value, scope))
                self._assign(name, new, scope)
            case ast.Assert(test=test, msg=None):
                if not self._value(test, scope):
                    raise AssertionError(f"assert {ast.unparse(test)}")
            case ast.Expr(value=value):
                self._value(value, scope)
            case ast.Break():
                raise _Break
            case ast.Continue():
                raise _Continue
            case ast.Pass() | ast.Global():
                pass
            case _:
                raise Unsupported

    def _define(self, node: ast.FunctionDef, scope: Scope) -> None:
        args = node.args
        if (
            node.decorator_list
            or args.posonlyargs
            or args.kwonlyargs
            or args.vararg
            or args.kwarg
        ):
            raise Unsupported
        defaults = [self._value(value, scope) for value in args.defaults]
        scope.module[node.name] = Function(
            node, scope.module, defaults, _local(node)
        )

    def _import(self, node: ast.ImportFrom, scope: Scope) -> None:
        if node.level or not node.module:
            raise Unsupported
        names = self._load(f"{node.module}.py")
        for alias in node.names:
            if alias.name == "*":
                raise Unsupported
            if alias.name not in names:
                raise ImportError(
                    f"cannot import name {alias.name!r} from {node.module!r}"
                )
            scope.module[alias.asname or alias.name] = names[alias.name]

    def _for(self, node: ast.For, scope: Scope) -> None:
        if not isinstance(node.target, ast.Name):
            raise Unsupported
        for item in self._items(node.iter, scope):
            self._assign(node.target.id, item, scope)
            try:
                self._run(node.body, scope)
            except _Break:
                return
            except _Continue:
                continue
        self._run(node.orelse, scope)

    def _while(self, node: ast.While, scope: Scope) -> None:
        while self._value(node.test, scope):
            try:
                self._run(node.body, scope)
            except _Break:
                return
            except _Continue:
                continue
        self._run(node.orelse, scope)

    def _items(self, node: ast.expr, scope: Scope) -> Iterator[Any]:
        items = self._value(node, scope)
        if not isinstance(items, range | dict):
            raise Unsupported
        return self._count(items)

    def _count(self, items: range | dict[Any, Any]) -> Iterator[Any]:
        for item in items:
            self._spend()
            yield item

    def _math(self, op: ast.operator, left: Any, right: Any) -> Any:
        if not isinstance(left, int | float) or not isinstance(
            right, int | float
        ):
            raise Unsupported
        result = MATH[type(op)](left, right)
        if abs(result) > LARGEST:
            raise Unsupported
        return result

    def _value(self, node: ast.expr, scope: Scope) -> Any:
        self._spend()
        match node:
            case ast.Constant(value=value) if value is None or type(value) in (
                bool,
                int,
                float,
                str,
            ):
                return value
            case ast.Name(id=name):
                return self._lookup(name, scope)
            case ast.BoolOp():
                return self._logic(node, scope)
            case ast.UnaryOp() | ast.BinOp() | ast.Compare():
                return self._operate(node, scope)
            case ast.Call():
                return self._call(node, scope)
            case _:
                return self._structure(node, scope)

    def _logic(self, node: ast.BoolOp, scope: Scope) -> Any:
        found = None
        for part in node.values:
            found = self._value(part, scope)
            if bool(found) is isinstance(node.op, ast.Or):
                break
        return found

    def _operate(self, node: ast.expr, scope: Scope) -> Any:
        match node:
            case ast.UnaryOp(op=ast.Not(), operand=operand):
                return not self._value(operand, scope)
            case ast.UnaryOp(op=ast.USub(), operand=operand):
                return -self._value(operand, scope)
            case ast.BinOp(left=left, op=op, right=right):
                first = self._value(left, scope)
                return self._math(op, first, self._value(right, scope))
            case ast.Compare():
                return self._compare(node, scope)
            case _:
                raise Unsupported

    def _structure(self, node: ast.expr, scope: Scope) -> Any:
        match node:
            case ast.IfExp(test=test, body=body, orelse=orelse):
                chosen = body if self._value(test, scope) else orelse
                return self._value(chosen, scope)
            case ast.NamedExpr(target=ast.Name(id=name), value=value) if (
                scope.outer is None
            ):
                found = self._value(value, scope)
                self._assign(name, found, scope)
                return found
            case ast.Dict(keys=keys, values=values):
                pairs = {}
                for key, value in zip(keys, values, strict=True):
                    if key is None:
                        raise Unsupported
                    at = self._value(key, scope)
                    pairs[at] = self._value(value, scope)
                return pairs
            case ast.Subscript(value=value, slice=key, ctx=ast.Load()):
                group = self._value(value, scope)
                if not isinstance(group, dict):
                    raise Unsupported
                return group[self._value(key, scope)]
            case ast.GeneratorExp():
                return self._generate(node, scope)
            case _:
                raise Unsupported

    def _compare(self, node: ast.Compare, scope: Scope) -> Any:
        left = self._value(node.left, scope)
        result: Any = True
        for op, part in zip(node.ops, node.comparators, strict=True):
            right = self._value(part, scope)
            if isinstance(op, ast.In | ast.NotIn) and isinstance(
                right, range | Iterator
            ):
                raise Unsupported
            result = COMPARE[type(op)](left, right)
            if not result:
                return result
            left = right
        return result

    def _generate(self, node: ast.GeneratorExp, scope: Scope) -> Iterator[Any]:
        if len(node.generators) != 1:
            raise Unsupported
        [loop] = node.generators
        if loop.is_async or not isinstance(loop.target, ast.Name):
            raise Unsupported
        name = loop.target.id
        inner = Scope(scope.module, {}, frozenset({name}), scope)
        items = self._items(loop.iter, scope)

        def produce() -> Iterator[Any]:
            for item in items:
                inner.names[name] = item
                if all(self._value(test, inner) for test in loop.ifs):
                    yield self._value(node.elt, inner)

        return produce()

    def _call(self, node: ast.Call, scope: Scope) -> Any:
        if node.keywords:
            raise Unsupported
        if isinstance(node.func, ast.Attribute):
            group = self._value(node.func.value, scope)
            if not isinstance(group, dict) or node.func.attr != "get":
                raise Unsupported
            return group.get(*(self._value(a, scope) for a in node.args))
        target = self._value(node.func, scope)
        args = [self._value(a, scope) for a in node.args]
        if isinstance(target, Function):
            return self._invoke(target, args)
        if target in (any, all):
            safe = len(args) == 1 and isinstance(args[0], Iterator)
        elif target is len:
            safe = len(args) == 1 and isinstance(args[0], dict | str)
        elif target is object:
            safe = not args
        else:
            safe = target in (range, bool) or not callable(target)
        if not safe:
            raise Unsupported
        return target(*args)

    def _invoke(self, target: Function, args: list[Any]) -> Any:
        names = [arg.arg for arg in target.node.args.args]
        missing = len(names) - len(args)
        if missing < 0 or missing > len(target.defaults):
            raise TypeError(
                f"{target.node.name}() got {len(args)} arguments for "
                f"{len(names)} parameters"
            )
        filled = args + target.defaults[len(target.defaults) - missing :]
        scope = Scope(
            target.module, dict(zip(names, filled, strict=True)), target.local
        )
        self.depth += 1
        if self.depth > DEPTH:
            raise Unsupported
        try:
            self._run(target.node.body, scope)
        except _Return as done:
            return done.value
        finally:
            self.depth -= 1
        return None


def verdict(files: dict[str, str], test: str) -> str:
    try:
        return Machine(files).test(test)
    except SyntaxError as error:
        return f"{error.filename}:{error.lineno} SyntaxError: {error.msg}"
    except Unsupported, RecursionError, MemoryError:
        return UNVERIFIED
