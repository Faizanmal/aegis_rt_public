"""Version 2 system-spec parser, typed IR, and conservative architecture analysis."""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator

from compiler.contract import strict_json

SCHEMA = Path(__file__).resolve().parents[1] / "schemas" / "system.schema.json"


@dataclass(frozen=True)
class Diagnostic:
    code: str
    severity: str
    location: str
    message: str


@dataclass(frozen=True)
class Service:
    id: str
    role: str
    criticality: str
    location: str


@dataclass(frozen=True)
class Interface:
    id: str
    name: str
    caller_service: str
    server_service: str
    transport: str
    request: str
    response: str
    blocking_budget_ms: int
    response_deadline_ms: int
    max_age_ms: int
    timeout_behavior: str
    retry_policy: str
    idempotency: str
    fallback_policy: str
    response_validation: str
    verification: tuple[str, ...]
    location: str


@dataclass(frozen=True)
class Dependency:
    caller_service: str
    server_service: str
    interface_id: str
    location: str


@dataclass(frozen=True)
class SystemSpec:
    version: int
    system_id: str
    digest: str
    services: tuple[Service, ...]
    interfaces: tuple[Interface, ...]
    dependencies: tuple[Dependency, ...]
    verification: tuple[str, ...]
    canonical_json: str


def _location(path: Any) -> str:
    return "$" + "".join(f".{item}" if isinstance(item, str) else f"[{item}]" for item in path)


def _cycles(graph: dict[str, list[str]], diagnostics: list[Diagnostic]) -> None:
    visiting: list[str] = []
    visited: set[str] = set()

    def visit(node: str) -> None:
        if node in visiting:
            cycle = visiting[visiting.index(node):] + [node]
            diagnostics.append(Diagnostic("synchronous_dependency_cycle", "error", "$.dependencies",
                                          "synchronous dependency cycle: " + " -> ".join(cycle)))
            return
        if node in visited:
            return
        visiting.append(node)
        for child in graph.get(node, []):
            visit(child)
        visiting.pop()
        visited.add(node)

    for node in graph:
        visit(node)


def analyze(spec: SystemSpec) -> list[Diagnostic]:
    diagnostics: list[Diagnostic] = []

    def duplicates(items, kind):
        seen: dict[str, str] = {}
        for item in items:
            identifier = item.id
            if identifier in seen:
                diagnostics.append(Diagnostic(f"duplicate_{kind}_id", "error", item.location,
                                              f"{kind} identifier {identifier!r} duplicates {seen[identifier]}"))
            else:
                seen[identifier] = item.location

    duplicates(spec.services, "service")
    duplicates(spec.interfaces, "interface")
    service_map = {service.id: service for service in spec.services}
    interface_map = {interface.id: interface for interface in spec.interfaces}
    for interface in spec.interfaces:
        path = interface.location
        for endpoint_name, endpoint in (("caller_service", interface.caller_service),
                                        ("server_service", interface.server_service)):
            if endpoint not in service_map:
                diagnostics.append(Diagnostic("undefined_service", "error", f"{path}.{endpoint_name}",
                                              f"undefined service {endpoint!r}"))
        if interface.blocking_budget_ms <= interface.response_deadline_ms:
            diagnostics.append(Diagnostic("invalid_timing_budget", "error", f"{path}.timing",
                                          "blocking budget must exceed response deadline"))
        if interface.response_deadline_ms > interface.blocking_budget_ms:
            diagnostics.append(Diagnostic("deadline_exceeds_blocking_budget", "error",
                                          f"{path}.timing.response_deadline_ms",
                                          "response deadline cannot exceed blocking budget"))
        if interface.retry_policy != "never" or interface.idempotency != "single_attempt":
            diagnostics.append(Diagnostic("unsupported_retry", "error", f"{path}.retry_policy",
                                          "only one attempt with retry_policy=never is implemented"))
        if interface.timeout_behavior != "return_error":
            diagnostics.append(Diagnostic("missing_timeout_behavior", "error", f"{path}.timeout_behavior",
                                          "timeout must explicitly return an error"))
        if not interface.verification:
            diagnostics.append(Diagnostic("missing_verification", "error", f"{path}.verification",
                                          "interface must declare verification scenarios"))
        if (interface.caller_service in service_map and interface.server_service in service_map
                and service_map[interface.caller_service].criticality == "critical"
                and service_map[interface.server_service].criticality == "noncritical"):
            diagnostics.append(Diagnostic("critical_to_noncritical_blocking", "warning", path,
                                          "synchronous blocking dependency from critical caller to noncritical server; native scheduling analysis is still required"))
    graph = {service.id: [] for service in spec.services}
    seen: set[tuple[str, str, str]] = set()
    represented_interfaces: set[str] = set()
    for dependency in spec.dependencies:
        key = dependency.caller_service, dependency.server_service, dependency.interface_id
        if key in seen:
            diagnostics.append(Diagnostic("duplicate_dependency", "error", dependency.location,
                                          "duplicate service dependency"))
        seen.add(key)
        if dependency.caller_service not in service_map or dependency.server_service not in service_map:
            diagnostics.append(Diagnostic("undefined_service", "error", dependency.location,
                                          "dependency references an undefined service"))
            continue
        interface = interface_map.get(dependency.interface_id)
        if interface is None:
            diagnostics.append(Diagnostic("undefined_interface", "error", f"{dependency.location}.interface_id",
                                          f"undefined interface {dependency.interface_id!r}"))
        elif (interface.caller_service, interface.server_service) != (dependency.caller_service,
                                                                      dependency.server_service):
            diagnostics.append(Diagnostic("dependency_interface_mismatch", "error", dependency.location,
                                          "dependency endpoints do not match the interface"))
        else:
            represented_interfaces.add(interface.id)
        graph[dependency.caller_service].append(dependency.server_service)
    for interface in spec.interfaces:
        if interface.id not in represented_interfaces:
            diagnostics.append(Diagnostic("missing_dependency", "error", interface.location,
                                          "interface is not represented by a service dependency"))
    _cycles(graph, diagnostics)
    declared = set(spec.verification)
    required = set().union(*(set(interface.verification) for interface in spec.interfaces))
    if required - declared:
        diagnostics.append(Diagnostic("incomplete_system_verification", "error", "$.verification.scenarios",
                                      "system is missing interface scenarios: " + ", ".join(sorted(required - declared))))
    return diagnostics


def parse_system(raw_text: str) -> tuple[SystemSpec | None, list[Diagnostic]]:
    try:
        raw = strict_json(raw_text)
    except (ValueError, json.JSONDecodeError) as error:
        return None, [Diagnostic("invalid_json", "error", "$", str(error))]
    if not isinstance(raw, dict):
        return None, [Diagnostic("invalid_root", "error", "$", "system specification must be an object")]
    unsupported: list[Diagnostic] = []
    if isinstance(raw.get("interfaces"), list):
        for index, item in enumerate(raw["interfaces"]):
            if not isinstance(item, dict):
                continue
            path = f"$.interfaces[{index}]"
            if item.get("transport") not in (None, "qnx_sync_msg"):
                unsupported.append(Diagnostic("unsupported_transport", "error", f"{path}.transport",
                                              f"transport {item.get('transport')!r} is unsupported; use qnx_sync_msg"))
            if item.get("async_semantics") is not None:
                unsupported.append(Diagnostic("unsupported_async_semantics", "error",
                                              f"{path}.async_semantics",
                                              "asynchronous notification is not implemented"))
            capabilities = {
                "request": ("u32", "unsupported_request_type"),
                "timeout_behavior": ("return_error", "unsupported_timeout_behavior"),
                "retry_policy": ("never", "unsupported_retry_policy"),
                "idempotency": ("single_attempt", "unsupported_idempotency_policy"),
                "fallback_policy": ("return_error", "unsupported_fallback_policy"),
                "response_validation": ("echo_request", "unsupported_response_validation"),
            }
            for field, (supported, code) in capabilities.items():
                if field in item and item[field] != supported:
                    unsupported.append(Diagnostic(code, "error", f"{path}.{field}",
                                                  f"{item[field]!r} is not implemented; supported value is {supported!r}"))
            scenarios = item.get("verification")
            if isinstance(scenarios, list):
                for scenario_index, scenario in enumerate(scenarios):
                    if scenario not in ("normal", "incorrect_response"):
                        unsupported.append(Diagnostic("unsupported_verification_scenario", "error",
                                                      f"{path}.verification[{scenario_index}]",
                                                      f"scenario {scenario!r} is not implemented"))
    if unsupported:
        return None, unsupported
    try:
        schema = json.loads(SCHEMA.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        return None, [Diagnostic("schema_unavailable", "error", "$", str(error))]
    errors = sorted(Draft202012Validator(schema).iter_errors(raw),
                    key=lambda error: (tuple(map(str, error.absolute_path)), error.message))
    if errors:
        return None, [Diagnostic("schema_violation", "error", _location(error.absolute_path), error.message)
                      for error in errors]
    services = tuple(Service(item["id"], item["role"], item["criticality"], f"$.services[{n}]")
                     for n, item in enumerate(raw["services"]))
    interfaces = tuple(Interface(
        item["id"], item["name"], item["caller_service"], item["server_service"],
        item["transport"], item["request"], "u32+monotonic_ns_u64",
        item["timing"]["blocking_budget_ms"], item["timing"]["response_deadline_ms"],
        item["timing"]["max_age_ms"], item["timeout_behavior"], item["retry_policy"],
        item["idempotency"], item["fallback_policy"], item["response_validation"],
        tuple(item["verification"]), f"$.interfaces[{n}]") for n, item in enumerate(raw["interfaces"]))
    dependencies = tuple(Dependency(item["caller_service"], item["server_service"], item["interface_id"],
                                    f"$.dependencies[{n}]") for n, item in enumerate(raw["dependencies"]))
    canonical = json.dumps(raw, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    spec = SystemSpec(2, raw["system_id"], hashlib.sha256(canonical.encode("ascii")).hexdigest(),
                      services, interfaces, dependencies, tuple(raw["verification"]["scenarios"]), canonical)
    return spec, analyze(spec)


def load_system(path: Path) -> tuple[SystemSpec | None, list[Diagnostic]]:
    try:
        return parse_system(path.read_text(encoding="utf-8"))
    except OSError as error:
        return None, [Diagnostic("source_unavailable", "error", str(path), str(error))]
