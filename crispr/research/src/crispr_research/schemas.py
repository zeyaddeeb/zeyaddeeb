from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

Positive = Annotated[float, Field(gt=0)]
Chance = Annotated[float, Field(ge=0, le=1)]


class Model(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        extra="forbid",
        allow_inf_nan=False,
        frozen=True,
    )


class ProbeIn(Model):
    diffusivity: Positive
    ic50: Positive
    concentration: Positive
    dwell: Positive
    radius: Positive


class ReadingOut(Model):
    lambda_mm: float
    depth_mm: float
    touched: float
    core_mm: float
    thiele: float
    damkohler: float
    ratio: float
    margin: float
    steady: float


class RowOut(Model):
    agent: str
    depth_mm: float
    low: float
    high: float
    inside: bool


class CheckOut(Model):
    check: str
    held: bool
    detail: str


class GateOut(Model):
    replication: list[RowOut]
    limits: list[CheckOut]
    replicated: bool
    limits_held: bool
    measured: bool
    depths: int
    comparable: int
    scores: bool
    method: str


class AboutOut(Model):
    mode: str
    subject: str
    referees: list[str]
    built: list[str]
    method: str


class ShiftProbeIn(Model):
    target: str = Field(min_length=1, max_length=32)
    readout: str = Field(min_length=1, max_length=32)
    context: str = Field(default="colorectal", min_length=1, max_length=32)


class ShiftReadingOut(Model):
    direction: float
    up: float
    down: float
    shifted: float
    strength: float
    signed_strength: float
    target_down: float
    up_count: float
    down_count: float
    total_shifted: float


class ShiftGateOut(Model):
    checks: list[CheckOut]
    structural_held: bool
    expression_ready: bool
    service_ready: bool
    model: str
    ran: bool
    benchmarks: int
    measured: bool
    positive_recall: float
    sign_accuracy: float
    control_noise: float
    discrimination: float
    passed: bool
    scores: bool
    why: str
    method: str
