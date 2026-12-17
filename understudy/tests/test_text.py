from __future__ import annotations

import pytest

from understudy.text import (
    Segment,
    Split,
    StopScanner,
    ThinkSplitter,
    ToolScanner,
)


def run(splitter: ThinkSplitter, chunks: list[str]) -> Split:
    total = Split()
    for chunk in chunks:
        part = splitter.feed(chunk)
        total.reasoning += part.reasoning
        total.content += part.content
    part = splitter.flush()
    total.reasoning += part.reasoning
    total.content += part.content
    return total


def chars(text: str) -> list[str]:
    return list(text)


@pytest.mark.parametrize("split", [lambda t: [t], chars])
def test_prompt_opened_thinking(split) -> None:
    raw = "\nweigh the tide\n</think>\n\nThe log says calm."
    out = run(ThinkSplitter("<think>", "</think>", thinking=True), split(raw))
    assert out.reasoning == "weigh the tide\n"
    assert out.content == "The log says calm."


@pytest.mark.parametrize("split", [lambda t: [t], chars])
def test_model_opens_thinking(split) -> None:
    raw = "<think>\nfirst\n</think>\n\nanswer"
    out = run(ThinkSplitter("<think>", "</think>", thinking=False), split(raw))
    assert out.reasoning == "first\n"
    assert out.content == "answer"


@pytest.mark.parametrize("split", [lambda t: [t], chars])
def test_plain_answer(split) -> None:
    raw = "No thinking here, a < b."
    out = run(ThinkSplitter("<think>", "</think>", thinking=False), split(raw))
    assert out.reasoning == ""
    assert out.content == raw


def test_angle_prefix_waits_then_flushes() -> None:
    splitter = ThinkSplitter("<think>", "</think>", thinking=False)
    assert splitter.feed("<th").content == ""
    assert splitter.flush().content == "<th"


def test_unfinished_thinking_flushes_as_reasoning() -> None:
    out = run(ThinkSplitter("<think>", "</think>", thinking=True), ["a</th"])
    assert out.reasoning == "a</th"
    assert out.content == ""


@pytest.mark.parametrize("split", [lambda t: [t], chars])
def test_stop_cuts_before_marker(split) -> None:
    scanner = StopScanner(("END", "\n\n"))
    emitted = ""
    hit = False
    for piece in split("kettle cold END mood"):
        text, hit = scanner.feed(piece)
        emitted += text
        if hit:
            break
    assert hit
    assert emitted == "kettle cold "


def test_stop_flushes_tail_without_hit() -> None:
    scanner = StopScanner(("ENDING",))
    text, hit = scanner.feed("the END")
    assert not hit
    assert text + scanner.flush() == "the END"


def test_no_stops_passes_through() -> None:
    scanner = StopScanner(())
    assert scanner.feed("abc") == ("abc", False)


CALL = (
    "<tool_call>\n<function=read>\n<parameter=path>\na.py\n</parameter>\n"
    "</function>\n</tool_call>"
)


def scan(pieces: list[str]) -> tuple[list[Segment], str]:
    scanner = ToolScanner("<tool_call>", "</tool_call>")
    out: list[Segment] = []
    for piece in pieces:
        out += scanner.feed(piece)
    return out, scanner.flush()


def test_tool_call_is_cut_out_of_the_text() -> None:
    segments, rest = scan(["Let me look.\n", CALL])
    assert segments[0] == Segment("Let me look.\n", call=False)
    assert segments[1].call
    assert "<function=read>" in segments[1].text
    assert rest == ""


def test_tool_markers_split_across_tokens() -> None:
    text = "ok " + CALL + "\n" + CALL
    pieces = [text[i : i + 3] for i in range(0, len(text), 3)]
    segments, rest = scan(pieces)
    calls = [s for s in segments if s.call]
    words = "".join(s.text for s in segments if not s.call)
    assert len(calls) == 2
    assert words == "ok \n"
    assert rest == ""


def test_unfinished_call_comes_back_as_text() -> None:
    segments, rest = scan(["see <tool_call>\n<function=read>"])
    assert segments == [Segment("see ", call=False)]
    assert rest == "<tool_call>\n<function=read>"


def test_text_that_only_looks_like_a_marker_is_released() -> None:
    segments, rest = scan(["a <tool", "box> b"])
    assert "".join(s.text for s in segments) + rest == "a <toolbox> b"
