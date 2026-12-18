from __future__ import annotations

import fcntl
import hashlib
import json
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

import httpx

from understudy import curriculum, dataset
from understudy.acquisition import EditPredictor, rank_candidates
from understudy.checks import checks
from understudy.control import send
from understudy.data import OwnerFileError, read_jsonl
from understudy.draft import (
    DRAFT_TOKENS,
    ORDER,
    TOOLBOX,
    _answer,
    chat_messages,
    draft,
)
from understudy.inbox import Inbox, Item
from understudy.memory import Profile
from understudy.probes import (
    AGENT,
    AGENT_REPLAY,
    ANCHOR_TOKENS,
    GENERAL,
    REPLAY,
    agent_rows,
    anchor_digest,
    answers,
    evolving_replay_prompts,
    evolving_replay_rows,
)
from understudy.schema import (
    Command,
    Reply,
    SampleCommand,
    StatusCommand,
    TrainCommand,
    TrainSpec,
)
from understudy.site import (
    Proposal,
    Run,
    Series,
    Site,
    Status,
    Training,
)
from understudy.store import Store, write_text

POST_BATCH = 50
ACK_BATCH = 200
KEEP_RUNS = 200
MAX_TRIES = 2
ENDINGS = (
    "trained",
    "training_failed",
    "training_cancelled",
    "resume_failed",
)


def chunks[T](values: list[T], size: int) -> Iterator[list[T]]:
    for start in range(0, len(values), size):
        yield values[start : start + size]


@dataclass(frozen=True)
class Settings:
    state: Path
    server: str = "http://127.0.0.1:8642"
    api_key: str | None = None
    per_day: int = 5
    pending_cap: int = 10
    train_hour: int = 2
    train_now: bool = False
    learning_rate: float = 1e-5
    min_gain: float = 0.01
    replay_share: float = 0.4
    preference_weight: float = 0.0
    max_seq_length: int = 4096
    drift_budgets: dict[str, float] = field(default_factory=dict)
    timeout: float = 600.0
    preference_mode: Literal["sequence", "diff"] = "sequence"
    preference_beta: float = 1.0
    preference_margin: float = 0.0
    preference_ref: bool = False
    kl_anchor_weight: float = 0.0
    max_kl: float | None = None
    kl_budgets: dict[str, float] = field(default_factory=dict)
    max_entropy_drop: float | None = None
    gate_mode: Literal["threshold", "evalue"] = "threshold"
    gate_alpha: float = 0.05
    gate_bound: float = 1.0
    require_prospective: bool = False
    scaling_mode: Literal["scalar", "vector"] = "scalar"
    edit_half_life_days: float | None = None
    supersede_themes: bool = False
    passes: float = 2.0
    max_iters: int = 400
    evolving_replay: int = 0
    active_pool: int = 0
    symmetric_choose: bool = False


class Loop:
    def __init__(
        self,
        settings: Settings,
        site: Site,
        local: httpx.Client,
        control: Callable[[Command], Reply] | None = None,
        now: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        settings.state.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.settings = settings
        self.site = site
        self.local = local
        self.now = now
        self.inbox = Inbox(settings.state)
        self.store = Store(settings.state)
        socket = settings.state / "control.sock"
        self.control = control or (lambda command: send(socket, command))

    def server(self) -> dict[str, Any] | None:
        try:
            reply = self.control(StatusCommand(cmd="status"))
        except OSError:
            return None
        if not reply.ok or reply.result is None:
            raise RuntimeError(f"the server refused status: {reply.error}")
        return reply.result

    def collect(self) -> int:
        decisions = self.site.decisions()
        fresh = self.inbox.decide(decisions)
        items = self.inbox.items()
        settled = [
            d.id
            for d in decisions
            if d.id in items and items[d.id].decision is not None
        ]
        for batch in chunks(settled, ACK_BATCH):
            self.site.ack(batch)
        return len(fresh)

    def post(self) -> int:
        waiting = [
            item.proposal
            for item in self.inbox.items().values()
            if not item.posted and item.decision is None
        ]
        for batch in chunks(waiting, POST_BATCH):
            self.site.post(batch)
            self.inbox.posted([p.id for p in batch])
        return len(waiting)

    def _make(
        self,
        card: curriculum.Card,
        status: dict[str, Any],
        profile: Profile,
        day: str,
        candidate: str | None,
        *,
        history: dict[str, Item],
    ) -> tuple[Item | None, str]:
        if card.blind:
            comparison = curriculum.comparison(
                self.control, status, candidate, self.now(), day
            )
            return comparison, "no distinct answers for a blind comparison"
        model = str(status["serving"] or status["model"])[:64]
        source = card.source
        query = card.plan.theme
        if card.context:
            query += " " + card.context[-1].content
        guidance = profile.retrieve(query, card.plan.kind)
        if not source:
            guidance += profile.recall(query, card.plan.kind, history)
        if source:
            guidance.insert(0, profile.feedback(source))
            if (
                source.decision
                and source.decision.final
                and source.partition == "train"
            ):
                guidance.append(
                    "Earlier draft and owner's edit: "
                    + json.dumps(
                        [
                            source.proposal.draft.text()[:600],
                            source.decision.final.text()[:600],
                        ]
                    )
                )
        made, reason = draft(
            self.local,
            card.plan,
            model,
            created_at=self.now(),
            note="" if card.series else "\n".join(guidance),
            context=card.context,
            temperature=0.0 if card.series else 0.7,
            randomize_choose=not self.settings.symmetric_choose,
            symmetric_choose=self.settings.symmetric_choose,
        )
        if not made:
            return None, reason
        return Item(
            made,
            theme=None if card.context else card.plan.theme,
            practice_of=source.proposal.id if source else None,
            series=card.series,
            trajectory=made.id
            if card.trajectory == "new"
            else card.trajectory,
        ), ""

    def _predictor(self, history: dict[str, Item]) -> EditPredictor:
        samples = [
            (
                item.proposal.kind,
                item.theme or item.proposal.title,
                len(item.proposal.context[-1].content),
                dataset.edit_distance(
                    item.proposal.draft, item.decision.final
                ),
            )
            for item in history.values()
            if item.decision is not None
            and item.decision.final is not None
            and item.decision.verdict != "denied"
            and not item.versions
            and not item.series
        ]
        predictor = EditPredictor()
        predictor.fit(samples)
        return predictor

    def _second_action(self, entry: Item) -> Any:
        if entry.versions or entry.series:
            return None
        if self.local.base_url.host not in ("127.0.0.1", "localhost", "::1"):
            return None
        tools = TOOLBOX if entry.proposal.kind == "task" else []
        body: dict[str, Any] = {
            "messages": chat_messages(entry.proposal.context),
            "temperature": 0.7,
            "max_tokens": DRAFT_TOKENS,
            "reasoning_effort": "none",
        }
        if tools:
            body["tools"] = [tool.openai() for tool in tools]
        try:
            action, _ = _answer(self.local, body, tools)
            return action
        except httpx.HTTPError, ValueError, KeyError, IndexError, TypeError:
            return None

    def _commit_entries(self, entries: list[Item]) -> list[Proposal]:
        new: list[Proposal] = []
        for entry in entries:
            self.inbox.propose(
                [entry.proposal],
                theme=entry.theme,
                practice_of=entry.practice_of,
                series=entry.series,
                trajectory=entry.trajectory,
                versions=entry.versions,
            )
            new.append(entry.proposal)
        return new

    def draft(
        self, status: dict[str, Any], day: str, profile: Profile
    ) -> list[Proposal]:
        hour = self.settings.train_hour
        history = self.inbox.items()
        items = history.values()
        pending = sum(1 for item in items if item.decision is None)
        today_items = [
            item
            for item in items
            if dataset.day_of(item.proposal.created_at, hour) == day
        ]
        made = len(today_items)
        want = min(
            self.settings.per_day - made, self.settings.pending_cap - pending
        )
        if want <= 0:
            return []
        candidate = next(
            (
                e["adapter"]
                for e in reversed(self.store.events())
                if e["event"] == "trained"
            ),
            None,
        )
        schedule = curriculum.schedule(
            history,
            profile,
            day,
            hour,
            self.settings.per_day,
            can_compare=bool(candidate or status["serving"]),
        )
        done_keys = {curriculum.item_key(item) for item in today_items}
        done_keys |= self.inbox.failed_keys(day)
        attempts = made + self.inbox.failures(day)
        budget = 2 * self.settings.per_day
        pool_target = max(want, self.settings.active_pool)
        persist_each = self.settings.active_pool <= want
        gathered: list[Item] = []
        for card in schedule:
            if len(gathered) >= pool_target or attempts >= budget:
                break
            key = curriculum.card_key(card)
            if key in done_keys:
                continue
            done_keys.add(key)
            attempts += 1
            try:
                entry, reason = self._make(
                    card, status, profile, day, candidate, history=history
                )
            except (httpx.HTTPError, OSError, ValueError) as error:
                entry, reason = None, f"draft failed ({type(error).__name__})"
            if entry is None:
                self.inbox.failed(day, card.plan.kind, reason[:300], key=key)
                continue
            if persist_each:
                self._commit_entries([entry])
            gathered.append(entry)
        if persist_each:
            return [entry.proposal for entry in gathered[:want]]
        if len(gathered) > want:
            pinned = [
                e
                for e in gathered
                if e.versions or e.series or e.trajectory or e.practice_of
            ]
            flexible = [e for e in gathered if e not in pinned]
            slots = max(0, want - len(pinned))
            predictor = self._predictor(history)
            scored_inputs = []
            for entry in flexible:
                alt = self._second_action(entry)
                drafts = [entry.proposal.draft]
                if alt is not None:
                    drafts.append(alt)
                scored_inputs.append(
                    (
                        entry.proposal.kind,
                        entry.theme or entry.proposal.title,
                        len(entry.proposal.context[-1].content),
                        drafts,
                    )
                )
            ranked = rank_candidates(scored_inputs, predictor)
            chosen = pinned + [flexible[r.index] for r in ranked[:slots]]
            return self._commit_entries(chosen[:want])
        return self._commit_entries(gathered[:want])

    def _anchor_key(self, status: dict[str, Any]) -> dict[str, str]:
        engine = status.get("engine") or {}
        return {
            "model": str(status["model"]),
            "model_dir": str(engine.get("model_dir", "")),
            "probes": anchor_digest(),
        }

    def anchors(
        self, status: dict[str, Any]
    ) -> tuple[list[dict[str, Any]], list[dict[str, Any]]] | None:
        folder = self.inbox.folder / "anchors"
        general, replay = folder / "general.jsonl", folder / "replay.jsonl"
        meta = folder / "meta.json"
        key = self._anchor_key(status)
        if general.exists() and replay.exists():
            if meta.exists():
                try:
                    saved = json.loads(meta.read_text())
                except ValueError:
                    saved = None
                if saved == key:
                    return read_jsonl(general), read_jsonl(replay)
            elif status["serving"] is not None:
                return read_jsonl(general), read_jsonl(replay)
        if status["serving"] is not None:
            return None
        general_rows = answers(
            self.local,
            [(kind, p) for kind, prompts in GENERAL.items() for p in prompts],
        )
        general_rows += agent_rows(self.local, "tools", AGENT)
        replay_rows = answers(self.local, [("replay", p) for p in REPLAY])
        replay_rows += agent_rows(self.local, "replay", AGENT_REPLAY)
        folder.mkdir(parents=True, exist_ok=True, mode=0o700)
        for path, rows in ((replay, replay_rows), (general, general_rows)):
            write_text(path, "".join(json.dumps(r) + "\n" for r in rows))
        write_text(meta, json.dumps(key, indent=2) + "\n")
        return general_rows, replay_rows

    def _ending(self, run: dict[str, Any]) -> dict[str, Any] | None:
        ending = None
        ours = False
        for event in self.store.events():
            if event["event"] == "training_started":
                ours = Path(event["spec"]["data"]).name == run["data"]
                ending = None if ours else ending
            elif ours and event["event"] in ENDINGS:
                ending, ours = event, False
        return ending

    def _wait(
        self, last: dict[str, Any], ids: list[str], day: str
    ) -> str | None:
        now = self.settings.train_now
        resume = f"{self.settings.train_hour}:00"
        ending = self._ending(last) or {"event": "trained"}
        if ending["event"] in ("training_failed", "resume_failed"):
            tries = self.inbox.trainings(day)
            if now or tries < MAX_TRIES:
                return None
            return (
                f"stopped after {tries} runs today; the last one failed "
                f"({str(ending.get('error', ''))[:200]}); the next try is "
                f"after {resume}"
            )
        if last["ids"] == ids:
            if ending["event"] != "training_cancelled":
                return "nothing new since the last run"
            if not now:
                return (
                    "the last run was cancelled; new items or --train-now "
                    "will start another"
                )
        elif last["day"] == day and not now:
            return f"one run a day; the next after {resume}"
        return None

    def _last_promoted_at(self) -> datetime | None:
        for event in reversed(self.store.events()):
            if event["event"] == "promoted":
                return datetime.fromtimestamp(float(event["at"]), UTC)
        return None

    def _evolving_replay(
        self, status: dict[str, Any], day: str
    ) -> list[dict[str, Any]]:
        count = self.settings.evolving_replay
        if count <= 0:
            return []
        path = self.inbox.folder / "anchors" / f"evolving-{day}.jsonl"
        if path.exists():
            return read_jsonl(path)
        seed = int(hashlib.sha256(day.encode()).hexdigest()[:8], 16)
        if status["serving"] is None:
            rows = evolving_replay_rows(self.local, count, seed=seed)
        else:
            rows = []
            for prompt in evolving_replay_prompts(count, seed=seed):
                reply = self.control(
                    SampleCommand(
                        adapter=None, prompt=prompt, limit=ANCHOR_TOKENS
                    )
                )
                if not reply.ok or not reply.result:
                    raise RuntimeError(
                        f"base replay sample failed: {reply.error}"
                    )
                rows.append(
                    {
                        "kind": "replay",
                        "prompt": prompt,
                        "completion": reply.result["text"],
                    }
                )
        if rows:
            path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            write_text(path, "".join(json.dumps(r) + "\n" for r in rows))
        return rows

    def train(self, status: dict[str, Any], day: str) -> str:
        if status["training"] is not None:
            return "a run is in progress"
        try:
            tests = checks(self.inbox.folder)
        except OwnerFileError as error:
            return f"no training until this is fixed: {error}"
        reserved = {c["prompt"].strip() for c in tests}
        reserved.update((*curriculum.PROMPTS, curriculum.CUE))
        examples = dataset.usable(
            {
                key: item
                for key, item in self.inbox.items().items()
                if not any(
                    m.role == "user" and m.content.strip() in reserved
                    for m in item.proposal.context
                )
            },
            supersede_themes=self.settings.supersede_themes,
        )
        chosen = dataset.split(examples)
        if chosen is None:
            return (
                f"waiting for more approved or edited items, "
                f"{len(examples)} so far"
            )
        last = self.inbox.last_training()
        waiting = self._wait(last, chosen.ids, day) if last else None
        if waiting:
            return waiting
        anchors = self.anchors(status)
        if anchors is None:
            return (
                "the drift anchors must be the base model's answers, but an "
                "adapter is being served; roll back to the base first"
            )
        general_rows, replay_rows = anchors
        extra_replay = self._evolving_replay(status, day)
        if extra_replay:
            replay_rows = [*replay_rows, *extra_replay]
        digest = hashlib.sha256("\n".join(chosen.ids).encode()).hexdigest()
        folder = self.inbox.folder / "rounds" / f"{day}-{digest[:8]}"
        dataset.write(
            folder,
            chosen,
            general_rows,
            replay_rows,
            paired=bool(self.settings.preference_weight),
            now=self.now(),
            half_life_days=self.settings.edit_half_life_days,
            promoted_at=self._last_promoted_at(),
        )
        dataset.write_jsonl(folder / "checks.jsonl", tests)
        spec = TrainSpec(
            data=folder.resolve(),
            iters=dataset.iterations(
                len(chosen.train),
                self.settings.replay_share,
                passes=self.settings.passes,
                max_iters=self.settings.max_iters,
            ),
            learning_rate=self.settings.learning_rate,
            min_gain=self.settings.min_gain,
            drift_budgets=self.settings.drift_budgets,
            replay_share=self.settings.replay_share,
            preference_weight=self.settings.preference_weight,
            preference_mode=self.settings.preference_mode,
            preference_beta=self.settings.preference_beta,
            preference_margin=self.settings.preference_margin,
            preference_ref=self.settings.preference_ref,
            kl_anchor_weight=self.settings.kl_anchor_weight,
            max_kl=self.settings.max_kl,
            kl_budgets=self.settings.kl_budgets,
            max_entropy_drop=self.settings.max_entropy_drop,
            gate_mode=self.settings.gate_mode,
            gate_alpha=self.settings.gate_alpha,
            gate_bound=self.settings.gate_bound,
            require_prospective=self.settings.require_prospective,
            scaling_mode=self.settings.scaling_mode,
            max_seq_length=self.settings.max_seq_length,
        )
        reply = self.control(TrainCommand(cmd="train", spec=spec))
        if not reply.ok:
            raise RuntimeError(f"the server refused the run: {reply.error}")
        self.inbox.started(
            day, chosen.ids, folder.name, [e.id for e in chosen.valid]
        )
        return (
            f"started {spec.iters} steps on {len(chosen.train)} items, "
            f"{len(chosen.valid)} held out"
        )

    def runs(self) -> list[Run]:
        events = self.store.events()
        promoted = {e["adapter"] for e in events if e["event"] == "promoted"}
        runs = []
        for event in events:
            if event["event"] != "trained":
                continue
            metrics = event["metrics"]
            runs.append(
                Run(
                    id=event["adapter"],
                    at=datetime.fromtimestamp(event["at"], UTC),
                    passed=event["passed"],
                    promoted=event["adapter"] in promoted,
                    gain=metrics["gain"],
                    valid_loss=metrics["candidate_valid"],
                    serving_loss=metrics["serving_valid"],
                    drift={k[:32]: v for k, v in metrics["drift"].items()},
                    examples=metrics["train_examples"],
                    reasons=[r[:300] for r in event["reasons"][:10]],
                )
            )
        return runs[-KEEP_RUNS:]

    def snapshot(
        self, status: dict[str, Any], profile: Profile | None
    ) -> Status:
        history = self.inbox.items()
        items = {k: i for k, i in history.items() if not i.versions}
        session = status["training"]
        training = (
            Training(
                phase=str(session["phase"])[:40],
                step=session["step"],
                iters=session["iters"],
            )
            if session is not None
            else None
        )
        return Status(
            updated_at=self.now(),
            base=str(status["model"])[:80],
            serving=status["serving"],
            training=training,
            totals=dataset.totals(items),
            kinds={
                kind: dataset.totals(
                    {k: i for k, i in items.items() if i.proposal.kind == kind}
                )
                for kind in ORDER
            },
            practice=dataset.totals(
                {k: i for k, i in items.items() if i.practice_of}
            ),
            votes=curriculum.votes(history, self.settings.train_hour),
            lessons=profile.public_lessons if profile else [],
            series=Series(title=curriculum.SERIES, cue=curriculum.CUE),
            days=dataset.days(items, self.settings.train_hour),
            runs=self.runs(),
        )

    def once(self) -> dict[str, Any]:
        day = dataset.day_of(self.now(), self.settings.train_hour)
        lock_path = self.settings.state / "sync.lock"
        with lock_path.open("a+") as lock:
            try:
                fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                return {
                    "day": day,
                    "skipped": "another sync is already running",
                }
            try:
                return self._once(day)
            finally:
                fcntl.flock(lock.fileno(), fcntl.LOCK_UN)

    def _once(self, day: str) -> dict[str, Any]:
        report: dict[str, Any] = {"day": day, "collected": self.collect()}
        report["reposted"] = self.post()
        status = self.server()
        if status is None:
            report["server"] = "not running"
            return report
        report["training"] = self.train(status, day)
        status = self.server() or status
        profile = None
        try:
            profile = Profile.load(self.inbox.folder)
        except OwnerFileError as error:
            report["profile"] = f"no drafts until this is fixed: {error}"
        if status["training"] is None and profile is not None:
            report["drafted"] = len(self.draft(status, day, profile))
            report["posted"] = self.post()
        else:
            report["drafted"] = 0
        self.site.put_status(self.snapshot(status, profile))
        return report


def local_client(settings: Settings) -> httpx.Client:
    headers = (
        {"Authorization": f"Bearer {settings.api_key}"}
        if settings.api_key
        else {}
    )
    return httpx.Client(
        base_url=settings.server,
        headers=headers,
        timeout=settings.timeout,
        trust_env=False,
    )
