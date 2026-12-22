from __future__ import annotations

import asyncio
import hmac
import json
import secrets
import threading
import time
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Any, Protocol

from jinja2 import TemplateError
from pydantic import ValidationError
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse, Response, StreamingResponse
from starlette.routing import Route

from understudy.schema import ChatRequest, Message
from understudy.worker import (
    Busy,
    Delta,
    Done,
    Event,
    Failed,
    GenerationJob,
    Sampling,
    ToolCall,
    Worker,
)


class Rendered(Protocol):
    prompt: list[int]
    thinking: bool
    opening: str


class Renderer(Protocol):
    tool_markers: tuple[str, str] | None

    def render(
        self,
        messages: list[Message],
        thinking: bool,
        effort: str | None,
        tools: list[dict[str, Any]] | None = None,
        required: bool = False,
    ) -> Rendered: ...


@dataclass(frozen=True)
class Settings:
    model_id: str
    max_tokens: int = 8192
    max_context: int = 65536
    thinking: bool = True
    api_key: str | None = None


THINKING = (1.0, 0.95, 20, None)
DIRECT = (0.7, 0.8, 20, 1.5)


def sampling(request: ChatRequest, thinking: bool) -> Sampling:
    temperature, top_p, top_k, presence = THINKING if thinking else DIRECT

    def pick(value: Any, default: Any) -> Any:
        return default if value is None else value

    return Sampling(
        temperature=pick(request.temperature, temperature),
        top_p=pick(request.top_p, top_p),
        top_k=pick(request.top_k, top_k),
        min_p=pick(request.min_p, 0.0),
        presence_penalty=pick(request.presence_penalty, presence),
        frequency_penalty=request.frequency_penalty,
        repetition_penalty=request.repetition_penalty,
        seed=request.seed,
    )


def explain(problem: ValidationError) -> str:
    return "; ".join(
        f"{'.'.join(str(part) for part in e['loc']) or 'body'}: {e['msg']}"
        for e in problem.errors(include_url=False, include_input=False)
    )


def error(status: int, message: str, kind: str) -> JSONResponse:
    return JSONResponse(
        {"error": {"message": message, "type": kind, "code": status}},
        status_code=status,
        headers={"Retry-After": "5"} if status == 429 else None,
    )


def usage(done: Done) -> dict[str, Any]:
    return {
        "prompt_tokens": done.prompt_tokens,
        "completion_tokens": done.completion_tokens,
        "total_tokens": done.prompt_tokens + done.completion_tokens,
        "prompt_tokens_details": {"cached_tokens": done.cached_tokens},
    }


def tool_item(call: ToolCall) -> dict[str, Any]:
    return {
        "id": call.id,
        "type": "function",
        "function": {"name": call.name, "arguments": call.arguments},
    }


def tool_delta(call: ToolCall, index: int) -> dict[str, Any]:
    return {"index": index, **tool_item(call)}


class Refusal(Exception):
    def __init__(self, response: Response) -> None:
        super().__init__(response.status_code)
        self.response = response


@dataclass
class Call:
    job: GenerationJob
    events: asyncio.Queue[Event]
    ident: str
    created: int


class Api:
    def __init__(
        self, worker: Worker, renderer: Renderer, settings: Settings
    ) -> None:
        self.worker = worker
        self.renderer = renderer
        self.settings = settings

    def check(self, request: Request) -> None:
        key = self.settings.api_key
        if key is None:
            return
        header = request.headers.get("authorization", "")
        token = header.removeprefix("Bearer ").strip()
        if not hmac.compare_digest(token.encode(), key.encode()):
            raise Refusal(
                error(401, "missing or wrong API key", "authentication_error")
            )

    async def health(self, _: Request) -> Response:
        return JSONResponse({"status": "ok"})

    async def models(self, request: Request) -> Response:
        try:
            self.check(request)
        except Refusal as refusal:
            return refusal.response
        model = {
            "id": self.settings.model_id,
            "object": "model",
            "created": 0,
            "owned_by": "understudy",
        }
        return JSONResponse({"object": "list", "data": [model]})

    async def parse(self, request: Request) -> ChatRequest:
        try:
            body = ChatRequest.model_validate(await request.json())
        except json.JSONDecodeError as problem:
            raise Refusal(
                error(400, "the body is not JSON", "invalid_request_error")
            ) from problem
        except ValidationError as problem:
            raise Refusal(
                error(400, explain(problem), "invalid_request_error")
            ) from problem
        if body.model not in (None, self.settings.model_id):
            raise Refusal(
                error(
                    404,
                    f"model {body.model!r} is not served",
                    "not_found_error",
                )
            )
        return body

    def start(self, body: ChatRequest) -> Call:
        tools = body.tool_specs()
        if tools and self.renderer.tool_markers is None:
            raise Refusal(
                error(
                    400,
                    "this model has no tool-call format",
                    "invalid_request_error",
                )
            )
        try:
            rendered = self.renderer.render(
                body.messages,
                body.thinking(self.settings.thinking),
                body.reasoning_effort,
                tools,
                body.tool_choice == "required",
            )
        except (TemplateError, ValueError, TypeError) as problem:
            raise Refusal(
                error(
                    400, f"chat template: {problem}", "invalid_request_error"
                )
            ) from problem
        if body.tool_choice == "required" and rendered.thinking:
            raise Refusal(
                error(
                    400,
                    "tool_choice required needs thinking turned off",
                    "invalid_request_error",
                )
            )
        explicit = (
            body.max_completion_tokens is not None
            or body.max_tokens is not None
        )
        limit = body.limit(self.settings.max_tokens)
        context = self.settings.max_context
        remaining = context - len(rendered.prompt)
        if not explicit and remaining > 0:
            limit = min(limit, remaining)
        if len(rendered.prompt) + limit > context:
            raise Refusal(
                error(
                    400,
                    f"{len(rendered.prompt)} prompt tokens plus {limit} new "
                    f"tokens exceed the {context} token context",
                    "invalid_request_error",
                )
            )
        loop = asyncio.get_running_loop()
        events: asyncio.Queue[Event] = asyncio.Queue()
        cancelled = threading.Event()

        def emit(event: Event) -> None:
            try:
                loop.call_soon_threadsafe(events.put_nowait, event)
            except RuntimeError:
                cancelled.set()

        job = GenerationJob(
            prompt=rendered.prompt,
            max_tokens=limit,
            sampling=sampling(body, rendered.thinking),
            stops=body.stops(),
            thinking=rendered.thinking,
            emit=emit,
            cancelled=cancelled,
            tools=tools,
            opening=rendered.opening,
        )
        try:
            self.worker.submit(job)
        except Busy as busy:
            raise Refusal(error(429, str(busy), "rate_limit_error")) from busy
        return Call(
            job, events, "chatcmpl-" + secrets.token_hex(12), int(time.time())
        )

    async def chat(self, request: Request) -> Response:
        try:
            self.check(request)
            body = await self.parse(request)
            call = self.start(body)
        except Refusal as refusal:
            return refusal.response
        if body.stream:
            include = bool(
                body.stream_options and body.stream_options.include_usage
            )
            return StreamingResponse(
                self.sse(call, include),
                media_type="text/event-stream",
                headers={"Cache-Control": "no-cache"},
            )
        return await self.collect(call)

    def chunk(
        self, call: Call, delta: dict[str, Any], finish: str | None
    ) -> str:
        payload = {
            "id": call.ident,
            "object": "chat.completion.chunk",
            "created": call.created,
            "model": self.settings.model_id,
            "choices": [{"index": 0, "delta": delta, "finish_reason": finish}],
        }
        return f"data: {json.dumps(payload)}\n\n"

    async def sse(self, call: Call, include_usage: bool) -> AsyncIterator[str]:
        calls = 0
        try:
            yield self.chunk(call, {"role": "assistant", "content": ""}, None)
            while True:
                event = await call.events.get()
                if isinstance(event, ToolCall):
                    delta = {"tool_calls": [tool_delta(event, calls)]}
                    calls += 1
                    yield self.chunk(call, delta, None)
                    continue
                if isinstance(event, Delta):
                    delta = {}
                    if event.reasoning:
                        delta["reasoning_content"] = event.reasoning
                    if event.content:
                        delta["content"] = event.content
                    yield self.chunk(call, delta, None)
                    continue
                if isinstance(event, Failed):
                    failure = {
                        "error": {
                            "message": event.message,
                            "type": "server_error",
                        }
                    }
                    yield f"data: {json.dumps(failure)}\n\n"
                    break
                yield self.chunk(call, {}, event.finish_reason)
                if include_usage:
                    payload = {
                        "id": call.ident,
                        "object": "chat.completion.chunk",
                        "created": call.created,
                        "model": self.settings.model_id,
                        "choices": [],
                        "usage": usage(event),
                    }
                    yield f"data: {json.dumps(payload)}\n\n"
                break
            yield "data: [DONE]\n\n"
        finally:
            call.job.cancelled.set()

    async def collect(self, call: Call) -> Response:
        reasoning: list[str] = []
        content: list[str] = []
        calls: list[ToolCall] = []
        try:
            while True:
                event = await call.events.get()
                if isinstance(event, ToolCall):
                    calls.append(event)
                elif isinstance(event, Delta):
                    reasoning.append(event.reasoning)
                    content.append(event.content)
                elif isinstance(event, Failed):
                    return error(500, event.message, "server_error")
                else:
                    done = event
                    break
        finally:
            call.job.cancelled.set()
        text = "".join(content)
        message: dict[str, Any] = {
            "role": "assistant",
            "content": text if text or not calls else None,
        }
        if any(reasoning):
            message["reasoning_content"] = "".join(reasoning)
        if calls:
            message["tool_calls"] = [tool_item(c) for c in calls]
        choice = {
            "index": 0,
            "message": message,
            "finish_reason": done.finish_reason,
        }
        return JSONResponse(
            {
                "id": call.ident,
                "object": "chat.completion",
                "created": call.created,
                "model": self.settings.model_id,
                "choices": [choice],
                "usage": usage(done),
            }
        )


def build_app(
    worker: Worker, renderer: Renderer, settings: Settings
) -> Starlette:
    api = Api(worker, renderer, settings)
    return Starlette(
        routes=[
            Route("/health", api.health, methods=["GET"]),
            Route("/v1/models", api.models, methods=["GET"]),
            Route("/v1/chat/completions", api.chat, methods=["POST"]),
        ]
    )
