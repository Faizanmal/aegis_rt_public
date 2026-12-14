"""Parse the Phase 00 contract into a validated, immutable representation."""
import hashlib
import json
import re
from dataclasses import dataclass
from pathlib import Path

from jsonschema import Draft202012Validator

SCHEMA = Path(__file__).resolve().parents[1] / "schemas" / "contract.schema.json"
NS_PER_MS = 1_000_000


def strict_json(source: str):
    def unique_object(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError(f"duplicate JSON key: {key}")
            result[key] = value
        return result

    def reject_constant(value):
        raise ValueError(f"unsupported JSON constant: {value}")

    return json.loads(source, object_pairs_hook=unique_object, parse_constant=reject_constant)


@dataclass(frozen=True)
class Contract:
    service: str
    digest: str
    timeout_ns: int
    blocking_budget_ns: int
    response_deadline_ns: int
    max_age_ns: int
    reply_delay_ns: int
    request_value: int
    scenarios: tuple[str, ...]


def load_contract(path: Path) -> Contract:
    raw = strict_json(path.read_text(encoding="utf-8"))
    schema = json.loads(SCHEMA.read_text(encoding="utf-8"))
    errors = sorted(
        Draft202012Validator(schema).iter_errors(raw),
        key=lambda error: (tuple(map(str, error.absolute_path)), error.message),
    )
    if errors:
        raise ValueError("\n".join(
            f"{'.'.join(map(str, error.absolute_path)) or '$'}: {error.message}"
            for error in errors
        ))
    timing = raw["timing"]
    verify = raw["verification"]
    timeout = raw["timeout"]["after_ms"]
    numbers = (*timing.values(), timeout, verify["reply_delay_ms"], verify["request_value"])
    if type(raw["version"]) is not int or any(type(value) is not int for value in numbers):
        raise ValueError("version, millisecond durations and request_value must use integer JSON tokens")
    if not re.fullmatch(r"[a-z][a-z0-9_]{0,31}", raw["service"]):
        raise ValueError("invalid service identifier")
    if timeout >= timing["blocking_budget_ms"]:
        raise ValueError("timeout.after_ms must be less than timing.blocking_budget_ms")
    if verify["reply_delay_ms"] <= timing["blocking_budget_ms"]:
        raise ValueError("verification.reply_delay_ms must exceed timing.blocking_budget_ms")
    canonical = json.dumps(raw, sort_keys=True, separators=(",", ":")).encode("ascii")
    return Contract(
        service=raw["service"],
        digest=hashlib.sha256(canonical).hexdigest(),
        timeout_ns=timeout * NS_PER_MS,
        blocking_budget_ns=timing["blocking_budget_ms"] * NS_PER_MS,
        response_deadline_ns=timing["response_deadline_ms"] * NS_PER_MS,
        max_age_ns=timing["max_age_ms"] * NS_PER_MS,
        reply_delay_ns=verify["reply_delay_ms"] * NS_PER_MS,
        request_value=verify["request_value"],
        scenarios=tuple(verify["scenarios"]),
    )
