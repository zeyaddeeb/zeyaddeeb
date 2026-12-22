from __future__ import annotations

import json
from pathlib import Path
from typing import Annotated, Any, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    field_validator,
    model_validator,
)


class TextPart(BaseModel):
    model_config = ConfigDict(extra="ignore")
    type: Literal["text"]
    text: str


class FunctionCall(BaseModel):
    model_config = ConfigDict(extra="ignore")
    name: str = Field(min_length=1)
    arguments: dict[str, Any] = Field(default_factory=dict)

    @field_validator("arguments", mode="before")
    @classmethod
    def decode(cls, value: Any) -> Any:
        if isinstance(value, str):
            value = json.loads(value) if value.strip() else {}
            if not isinstance(value, dict):
                raise ValueError("arguments must encode a JSON object")
        return value


class ToolCallItem(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str | None = None
    type: Literal["function"] = "function"
    function: FunctionCall


class FunctionSpec(BaseModel):
    model_config = ConfigDict(extra="ignore")
    name: str = Field(min_length=1)
    description: str | None = None
    parameters: dict[str, Any] | None = None


class Tool(BaseModel):
    model_config = ConfigDict(extra="ignore")
    type: Literal["function"]
    function: FunctionSpec


class Message(BaseModel):
    model_config = ConfigDict(extra="ignore")
    role: Literal["system", "developer", "user", "assistant", "tool"]
    content: str | list[TextPart] | None = None
    tool_calls: list[ToolCallItem] | None = None
    tool_call_id: str | None = None
    reasoning_content: str | None = None

    def text(self) -> str:
        if self.content is None:
            return ""
        if isinstance(self.content, str):
            return self.content
        return "".join(part.text for part in self.content)

    def template(self) -> dict[str, Any]:
        out: dict[str, Any] = {"role": self.role, "content": self.text()}
        if self.tool_calls:
            out["tool_calls"] = [
                {
                    "id": call.id,
                    "type": "function",
                    "function": {
                        "name": call.function.name,
                        "arguments": call.function.arguments,
                    },
                }
                for call in self.tool_calls
            ]
        if self.tool_call_id is not None:
            out["tool_call_id"] = self.tool_call_id
        if self.reasoning_content:
            out["reasoning_content"] = self.reasoning_content
        return out


class ChatRow(BaseModel):
    model_config = ConfigDict(extra="ignore")
    messages: list[Message] = Field(min_length=1)
    tools: list[Tool] | None = None

    @model_validator(mode="after")
    def ends_with_the_reply(self) -> ChatRow:
        if self.messages[-1].role != "assistant":
            raise ValueError(
                "the last message of a chat row must be the assistant's"
            )
        return self

    def tool_specs(self) -> list[dict[str, Any]] | None:
        if not self.tools:
            return None
        return [tool.model_dump(exclude_none=True) for tool in self.tools]


class StreamOptions(BaseModel):
    model_config = ConfigDict(extra="ignore")
    include_usage: bool = False


class ChatRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    model: str | None = None
    messages: list[Message] = Field(min_length=1)
    stream: bool = False
    stream_options: StreamOptions | None = None
    max_tokens: int | None = Field(default=None, ge=1)
    max_completion_tokens: int | None = Field(default=None, ge=1)
    temperature: float | None = Field(default=None, ge=0.0, le=2.0)
    top_p: float | None = Field(default=None, gt=0.0, le=1.0)
    top_k: int | None = Field(default=None, ge=0)
    min_p: float | None = Field(default=None, ge=0.0, le=1.0)
    presence_penalty: float | None = Field(default=None, ge=-2.0, le=2.0)
    frequency_penalty: float | None = Field(default=None, ge=-2.0, le=2.0)
    repetition_penalty: float | None = Field(default=None, gt=0.0)
    stop: str | list[str] | None = None
    seed: int | None = None
    n: int = Field(default=1, ge=1, le=1)
    reasoning_effort: (
        Literal["none", "minimal", "low", "medium", "high", "xhigh"] | None
    ) = None
    chat_template_kwargs: dict[str, Any] | None = None
    tools: list[Tool] | None = None
    tool_choice: Literal["auto", "none", "required"] | None = None
    logprobs: bool | None = None

    @model_validator(mode="after")
    def supported(self) -> ChatRequest:
        if self.logprobs:
            raise ValueError("logprobs are not supported")
        if self.tool_choice == "required" and not self.tools:
            raise ValueError("tool_choice required needs tools")
        return self

    def tool_specs(self) -> list[dict[str, Any]] | None:
        if not self.tools or self.tool_choice == "none":
            return None
        return [tool.model_dump(exclude_none=True) for tool in self.tools]

    def thinking(self, default: bool) -> bool:
        kwargs = self.chat_template_kwargs or {}
        if "enable_thinking" in kwargs:
            return bool(kwargs["enable_thinking"])
        if self.reasoning_effort is not None:
            return self.reasoning_effort != "none"
        return default

    def stops(self) -> tuple[str, ...]:
        if self.stop is None:
            return ()
        if isinstance(self.stop, str):
            return (self.stop,)
        return tuple(self.stop)

    def limit(self, default: int) -> int:
        return self.max_completion_tokens or self.max_tokens or default


class TrainSpec(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    data: Path
    iters: int = Field(default=200, ge=1)
    batch_size: int = Field(default=1, ge=1)
    learning_rate: float = Field(default=1e-5, gt=0.0)
    max_seq_length: int = Field(default=1024, ge=16)
    seed: int = 0
    min_gain: float = Field(default=0.0, ge=0.0)
    max_drift: float = Field(default=0.05, ge=0.0)
    drift_budgets: dict[str, Annotated[float, Field(ge=0.0)]] = Field(
        default_factory=dict
    )
    replay_share: float = Field(default=0.4, ge=0.0, lt=1.0)
    preference_weight: float = Field(default=0.0, ge=0.0, le=1.0)
    preference_mode: Literal["sequence", "diff"] = "sequence"
    preference_beta: float = Field(default=1.0, gt=0.0)
    preference_margin: float = Field(default=0.0, ge=0.0)
    preference_ref: bool = False
    kl_anchor_weight: float = Field(default=0.0, ge=0.0, le=10.0)
    max_kl: float | None = Field(default=None, ge=0.0)
    kl_budgets: dict[str, Annotated[float, Field(ge=0.0)]] = Field(
        default_factory=dict
    )
    max_entropy_drop: float | None = Field(default=None, ge=0.0)
    topk_kl: int = Field(default=64, ge=4, le=512)
    gate_mode: Literal["threshold", "evalue"] = "threshold"
    gate_alpha: float = Field(default=0.05, gt=0.0, lt=1.0)
    gate_bound: float = Field(default=1.0, gt=0.0)
    require_prospective: bool = False
    scaling_mode: Literal["scalar", "vector"] = "scalar"
    eval_batch_size: int = Field(default=1, ge=1)
    checkpoint_every: int = Field(default=25, ge=1)

    @model_validator(mode="after")
    def single_pairs(self) -> TrainSpec:
        if self.preference_weight and self.batch_size != 1:
            raise ValueError("paired training needs batch size 1")
        if self.kl_anchor_weight and self.batch_size != 1:
            raise ValueError("KL anchoring needs batch size 1")
        return self


class StatusCommand(BaseModel):
    model_config = ConfigDict(extra="forbid")
    cmd: Literal["status"]


class TrainCommand(BaseModel):
    model_config = ConfigDict(extra="forbid")
    cmd: Literal["train"]
    spec: TrainSpec


class CancelCommand(BaseModel):
    model_config = ConfigDict(extra="forbid")
    cmd: Literal["cancel"]


class RollbackCommand(BaseModel):
    model_config = ConfigDict(extra="forbid")
    cmd: Literal["rollback"]


class SampleCommand(BaseModel):
    model_config = ConfigDict(extra="forbid")
    cmd: Literal["sample"] = "sample"
    adapter: str | None = Field(default=None, pattern=r"^[A-Za-z0-9_-]{1,64}$")
    prompt: str = Field(min_length=1, max_length=16000)
    limit: int = Field(default=256, ge=1, le=2048)


Command = Annotated[
    StatusCommand
    | TrainCommand
    | CancelCommand
    | RollbackCommand
    | SampleCommand,
    Field(discriminator="cmd"),
]


class Envelope(BaseModel):
    model_config = ConfigDict(extra="forbid")
    command: Command


class Reply(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ok: bool
    result: dict[str, Any] | None = None
    error: str | None = None
