import json
import logging
import urllib.parse
import urllib.request
from collections.abc import Sequence
from dataclasses import dataclass
from threading import Lock

import httpx

log = logging.getLogger("crispr_research.later")

REGISTRY = "https://clinicaltrials.gov/api/v2/studies"
TIMEOUT = 20
RESULTS_GRACE_YEARS = 1.0
BATCH_FIELDS = (
    "NCTId,BriefTitle,OverallStatus,HasResults,"
    "PrimaryCompletionDate,CompletionDate"
)
FIELDS = (
    "has_results",
    "completed",
    "stopped",
    "recruiting",
    "years_to_report",
    "known",
)
PROBE = ("trial",)
STATES = {
    "COMPLETED": "completed",
    "TERMINATED": "stopped",
    "WITHDRAWN": "stopped",
    "SUSPENDED": "suspended",
    "RECRUITING": "recruiting",
    "NOT_YET_RECRUITING": "recruiting",
    "ACTIVE_NOT_RECRUITING": "recruiting",
    "ENROLLING_BY_INVITATION": "recruiting",
}
ACTIVE_FILTERS = (
    "RECRUITING",
    "NOT_YET_RECRUITING",
    "ACTIVE_NOT_RECRUITING",
    "ENROLLING_BY_INVITATION",
)

_CLIENT_LOCK = Lock()
_CLIENT: httpx.Client | None = None


def _client() -> httpx.Client:
    global _CLIENT  # noqa: PLW0603
    with _CLIENT_LOCK:
        if _CLIENT is None or _CLIENT.is_closed:
            _CLIENT = httpx.Client(timeout=TIMEOUT)
        return _CLIENT


@dataclass(frozen=True, slots=True)
class Reading:
    fields: dict[str, float]
    ungraded: str | None = None
    detail: str = ""
    status: str = ""
    date: str = ""


def fetch(nct: str) -> dict | None:
    url = f"{REGISTRY}/{urllib.parse.quote(nct)}?format=json"

    try:
        answer = _client().get(url)
        answer.raise_for_status()
        payload = answer.json()
        return payload if isinstance(payload, dict) else None
    except Exception as error:
        log.warning("registry fetch failed for %s: %s", nct, error)
        return None


def fetch_many(ncts: Sequence[str]) -> dict[str, dict] | None:
    unique = list(dict.fromkeys(code.strip().upper() for code in ncts if code))
    if not unique:
        return {}
    query = urllib.parse.urlencode(
        {
            "filter.ids": ",".join(unique),
            "fields": BATCH_FIELDS,
            "pageSize": len(unique),
            "format": "json",
        }
    )
    try:
        answer = _client().get(f"{REGISTRY}?{query}")
        answer.raise_for_status()
        payload = answer.json()
    except Exception as error:
        log.warning("registry batch fetch failed for %s: %s", unique, error)
        return None

    studies = payload.get("studies") if isinstance(payload, dict) else None
    if not isinstance(studies, list):
        return None

    by_id: dict[str, dict] = {}
    for study in studies:
        if not isinstance(study, dict):
            continue
        ident = (study.get("protocolSection") or {}).get(
            "identificationModule"
        ) or {}
        nct = str(ident.get("nctId", "")).strip().upper()
        if nct:
            by_id[nct] = study
    return by_id


def search(
    condition: str, most: int = 40, *, active_only: bool = True
) -> list[dict]:
    params: dict[str, object] = {
        "query.cond": condition,
        "pageSize": most,
        "format": "json",
        "fields": "NCTId,BriefTitle,OverallStatus,HasResults,"
        "PrimaryCompletionDate",
    }
    if active_only:
        params["filter.overallStatus"] = ",".join(ACTIVE_FILTERS)
    query = urllib.parse.urlencode(params)

    try:
        with urllib.request.urlopen(
            f"{REGISTRY}?{query}", timeout=TIMEOUT
        ) as answer:
            found = json.load(answer)
    except Exception as error:
        log.warning("registry search failed for %r: %s", condition, error)
        return []

    return found.get("studies", [])


def _when(study: dict) -> str:
    status = study.get("protocolSection", {}).get("statusModule", {})
    struct = (
        status.get("primaryCompletionDateStruct")
        or status.get("completionDateStruct")
        or {}
    )

    return struct.get("date", "")


def _years(date: str, today: str) -> float:
    if not date or len(date) < 4:
        return 0.0

    try:
        year = int(date[:4])
        month = int(date[5:7]) if len(date) >= 7 else 6
    except ValueError:
        return 0.0

    now_year = int(today[:4])
    now_month = int(today[5:7])

    return (year - now_year) + (month - now_month) / 12.0


def _parse_study(nct: str, study: dict | None, today: str) -> Reading:
    if study is None:
        return Reading({}, f"the registry did not answer for {nct}")

    section = study.get("protocolSection") or {}
    status = (section.get("statusModule") or {}).get("overallStatus", "")
    title = (section.get("identificationModule") or {}).get("briefTitle", "")
    results = bool(study.get("hasResults"))
    shape = STATES.get(status, "other")
    when = _when(study)

    if not results and shape == "other":
        return Reading(
            {},
            f"{nct} has status {status or 'unknown'}, so its outcome cannot "
            "be tracked as an active or settled trial",
            detail=f"{nct}: {title[:70]} — {status}",
            status=status,
            date=when,
        )

    return Reading(
        fields={
            "has_results": float(results),
            "completed": float(shape == "completed"),
            "stopped": float(shape == "stopped"),
            "recruiting": float(shape == "recruiting"),
            "years_to_report": _years(when, today),
            "known": float(results or shape in ("completed", "stopped")),
        },
        detail=f"{nct}: {title[:70]} — {status}, primary completion {when}",
        status=status,
        date=when,
    )


def reading(nct: str, today: str) -> Reading:
    return _parse_study(nct, fetch(nct), today)


def readings(ncts: Sequence[str], today: str) -> dict[str, Reading]:
    unique = list(dict.fromkeys(code.strip().upper() for code in ncts if code))
    if not unique:
        return {}
    batch = fetch_many(unique)
    if batch is None:
        return {
            nct: Reading({}, f"the registry did not answer for {nct}")
            for nct in unique
        }
    return {
        nct: _parse_study(nct, batch.get(nct), today)
        for nct in unique
    }


def probe(values: dict[str, object], today: str) -> Reading:
    return reading(str(values["trial"]).strip().upper(), today)


SETTLING = ("has_results", "completed", "stopped")


def open_bet(card_field: str, fields: dict[str, float]) -> bool:
    if card_field not in SETTLING:
        return False

    return fields.get("known", 0.0) == 0.0


def _results_settled(found: Reading) -> bool:
    if found.fields.get("has_results", 0.0) >= 1.0:
        return True
    if found.fields.get("known", 0.0) == 0.0:
        return False
    if found.status == "WITHDRAWN":
        return True
    return not (
        found.date
        and found.fields.get("years_to_report", -RESULTS_GRACE_YEARS)
        > -RESULTS_GRACE_YEARS
    )


def settled(card_field: str, found: Reading) -> bool:
    if found.ungraded or card_field not in SETTLING:
        return False
    if card_field == "has_results":
        return _results_settled(found)
    return found.fields.get("known", 0.0) != 0.0
