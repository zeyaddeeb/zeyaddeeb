from __future__ import annotations

from dataclasses import dataclass


def _partial_suffix(text: str, marker: str) -> int:
    for size in range(min(len(text), len(marker) - 1), 0, -1):
        if marker.startswith(text[-size:]):
            return size
    return 0


@dataclass
class Split:
    reasoning: str = ""
    content: str = ""


class ThinkSplitter:
    def __init__(self, start: str, end: str, *, thinking: bool) -> None:
        self.start = start
        self.end = end
        self.thinking = thinking
        self.opened = False
        self.pending = ""
        self.trim_lead = False
        self.fresh_reasoning = True

    def feed(self, text: str) -> Split:
        out = Split()
        self.pending += text
        while self.pending:
            if self.thinking:
                at = self.pending.find(self.end)
                if at >= 0:
                    out.reasoning += self.pending[:at]
                    self.pending = self.pending[at + len(self.end) :]
                    self.thinking = False
                    self.opened = True
                    self.trim_lead = True
                    continue
                keep = _partial_suffix(self.pending, self.end)
                cut = len(self.pending) - keep
                out.reasoning += self.pending[:cut]
                self.pending = self.pending[cut:]
                break
            if not self.opened:
                stripped = self.pending.lstrip()
                if stripped.startswith(self.start):
                    self.pending = stripped[len(self.start) :]
                    self.thinking = True
                    continue
                if self.start.startswith(stripped) and stripped:
                    break
                if not stripped:
                    break
                self.opened = True
            if self.trim_lead:
                self.pending = self.pending.lstrip("\n")
                if not self.pending:
                    break
                self.trim_lead = False
            out.content += self.pending
            self.pending = ""
        out.reasoning = self._lead(out.reasoning)
        return out

    def _lead(self, reasoning: str) -> str:
        if self.fresh_reasoning and reasoning:
            reasoning = reasoning.lstrip("\n")
            if reasoning:
                self.fresh_reasoning = False
        return reasoning

    def flush(self) -> Split:
        out = Split()
        if self.thinking:
            out.reasoning = self._lead(self.pending)
        elif not self.trim_lead:
            out.content = self.pending
        self.pending = ""
        return out


class StopScanner:
    def __init__(self, stops: tuple[str, ...]) -> None:
        self.stops = tuple(s for s in stops if s)
        self.hold = max((len(s) for s in self.stops), default=1) - 1
        self.pending = ""

    def feed(self, text: str) -> tuple[str, bool]:
        self.pending += text
        hits = [(self.pending.find(s), s) for s in self.stops]
        hits = [(at, s) for at, s in hits if at >= 0]
        if hits:
            at = min(at for at, _ in hits)
            out = self.pending[:at]
            self.pending = ""
            return out, True
        if self.hold == 0:
            out, self.pending = self.pending, ""
            return out, False
        cut = max(len(self.pending) - self.hold, 0)
        out = self.pending[:cut]
        self.pending = self.pending[cut:]
        return out, False

    def flush(self) -> str:
        out, self.pending = self.pending, ""
        return out


@dataclass(frozen=True)
class Segment:
    text: str
    call: bool


class ToolScanner:
    def __init__(self, start: str, end: str) -> None:
        self.start = start
        self.end = end
        self.pending = ""
        self.inside = False

    def feed(self, text: str) -> list[Segment]:
        out: list[Segment] = []
        self.pending += text
        while self.pending:
            if self.inside:
                at = self.pending.find(self.end)
                if at < 0:
                    break
                out.append(Segment(self.pending[:at], call=True))
                self.pending = self.pending[at + len(self.end) :]
                self.inside = False
                continue
            at = self.pending.find(self.start)
            if at >= 0:
                if at:
                    out.append(Segment(self.pending[:at], call=False))
                self.pending = self.pending[at + len(self.start) :]
                self.inside = True
                continue
            cut = len(self.pending) - _partial_suffix(self.pending, self.start)
            if cut:
                out.append(Segment(self.pending[:cut], call=False))
            self.pending = self.pending[cut:]
            break
        return out

    def flush(self) -> str:
        text = self.start + self.pending if self.inside else self.pending
        self.pending = ""
        self.inside = False
        return text
