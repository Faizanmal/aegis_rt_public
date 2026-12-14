"""Local-only FastAPI surface for the AEGIS RT engineering workflow."""
from __future__ import annotations

import io
import hashlib
import json
import os
import re
import shutil
import subprocess
import threading
import uuid
import zipfile
from contextlib import asynccontextmanager
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Literal

from fastapi import FastAPI, HTTPException, Path as ApiPath
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field
from starlette.types import ASGIApp, Message, Receive, Scope, Send
from starlette.staticfiles import StaticFiles

from compiler.system import parse_system
from compiler.contract import strict_json
from aegisrt import store
from aegisrt import intelligence
from aegisrt.paths import confined
from aegisrt.workflow import ROOT, build, ensure_generated, run_workflow
from verification.system_check import evaluate

@asynccontextmanager
async def _lifespan(_app):
    store.initialize()
    store.recover_interrupted_runs()
    yield


app = FastAPI(title="AEGIS RT Engineering Core", version="0.1.0",
              description="Local-first contract compiler, native QNX runner, and evidence verifier.",
              lifespan=_lifespan)


class RequestSizeLimit:
    """Buffer and replay HTTP request messages with a strict 1 MiB cap."""
    def __init__(self, application: ASGIApp, limit: int = 1_048_576):
        self.application = application
        self.limit = limit

    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if scope["type"] != "http":
            await self.application(scope, receive, send)
            return
        if scope.get("method") not in ("POST", "PUT", "PATCH"):
            await self.application(scope, receive, send)
            return
        headers = {key.lower(): value for key, value in scope.get("headers", [])}
        raw_length = headers.get(b"content-length", b"")
        if raw_length.isdigit() and int(raw_length) > self.limit:
            response = JSONResponse(status_code=413, content={"detail": "request body exceeds 1 MiB"})
            await response(scope, receive, send)
            return
        messages: list[Message] = []
        size = 0
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            size += len(message.get("body", b""))
            if size > self.limit:
                response = JSONResponse(status_code=413, content={"detail": "request body exceeds 1 MiB"})
                await response(scope, receive, send)
                return
            messages.append(message)
            if not message.get("more_body", False):
                break
        index = 0
        async def replay() -> Message:
            nonlocal index
            if index < len(messages):
                message = messages[index]
                index += 1
                return message
            return {"type": "http.disconnect"}
        await self.application(scope, replay, send)


class LocalOriginBoundary:
    """Reject cross-origin browser requests while leaving command-line use intact."""
    allowed = {"http://localhost:5173", "http://127.0.0.1:5173",
               "http://localhost:8765", "http://127.0.0.1:8765"}
    allowed_hosts = {"localhost:5173", "127.0.0.1:5173", "localhost:8765", "127.0.0.1:8765"}

    def __init__(self, application: ASGIApp):
        self.application = application

    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if scope["type"] == "http":
            headers = {key.lower(): value for key, value in scope.get("headers", [])}
            host = headers.get(b"host", b"").decode("latin1").lower()
            if host not in self.allowed_hosts:
                response = JSONResponse(status_code=403, content={"detail": "host is not allowed"})
                await response(scope, receive, send)
                return
            origin = headers.get(b"origin")
            if origin and origin.decode("latin1") not in self.allowed:
                response = JSONResponse(status_code=403, content={"detail": "origin is not allowed"})
                await response(scope, receive, send)
                return
        await self.application(scope, receive, send)


app.add_middleware(RequestSizeLimit)
app.add_middleware(LocalOriginBoundary)
store.initialize()
_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="aegis-qnx")
_jobs: dict[str, Any] = {}
_jobs_lock = threading.Lock()
_SYSTEM_ID = r"^[a-z][a-z0-9_]{0,31}$"


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SpecRequest(StrictModel):
    specification: dict[str, Any]


class GenerateRequest(StrictModel):
    interface_id: str = Field(pattern=_SYSTEM_ID)


class RunRequest(StrictModel):
    interface_id: str = Field(pattern=_SYSTEM_ID)
    target: Literal["qnx-lab"] = "qnx-lab"
    repeats: int = Field(default=5, ge=1, le=5)
    request_key: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")
    scenarios: list[Literal["normal", "incorrect_response"]] | None = Field(default=None, min_length=1, max_length=2)
    variants: list[Literal["system_sync", "system_worker"]] | None = Field(default=None, min_length=1, max_length=2)


class RecommendationRequest(StrictModel):
    run_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    objective: Literal["response_latency", "blocking_duration"] | None = None


class RegressionRequest(StrictModel):
    baseline_run_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    current_run_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    threshold_percent: float = Field(default=20.0, ge=0, le=500)


class ReproductionRequest(StrictModel):
    repeats: int = Field(default=1, ge=1, le=5)


class ExplorationRequest(StrictModel):
    interface_id: str = Field(pattern=_SYSTEM_ID)
    bounds: dict[str, list[int]]


class MessageResponse(BaseModel):
    result: str
    system_id: str | None = None
    system_sha256: str | None = None
    diagnostics: list[dict[str, Any]] = Field(default_factory=list)


class RunQueuedResponse(BaseModel):
    run_id: str
    status: str
    target: str


def _spec(system_id: str):
    row = store.get_spec(system_id)
    if not row:
        raise HTTPException(404, "system not found")
    spec, diagnostics = parse_system(row["canonical_json"])
    if spec is None or any(item.severity == "error" for item in diagnostics):
        raise HTTPException(500, "persisted system no longer validates")
    return spec, diagnostics


def _diagnostic_payload(diagnostics):
    return [item.__dict__ for item in diagnostics]


def _generate(spec, interface_id: str):
    directory, plan = ensure_generated(spec, interface_id)
    store.save_artifact(spec.digest, interface_id, str(directory), json.dumps(plan))
    return directory, plan


def _execute_job(run_id: str, spec, interface_id: str, target: str, repeats: int,
                 scenarios: list[str], variants: list[str]) -> None:
    store.update_run(run_id, "RUNNING")
    store.add_event(run_id, "START", "Phase 01 workflow started")
    try:
        result = run_workflow(spec, interface_id, run_id,
                              lambda stage, message: store.add_event(run_id, stage, message),
                              repeats, target, scenarios, variants)
        store.update_run(run_id, result["report"]["result"], result["report_path"],
                         result["counterexample_path"])
        store.add_event(run_id, "COMPLETE", f"Workflow verdict: {result['report']['result']}")
    except Exception as error:
        store.update_run(run_id, "BLOCKED", error=str(error))
        store.add_event(run_id, "ERROR", str(error))


@app.get("/v1/health")
def health():
    return {"status": "ready", "service": "aegis-rt-engineering-core",
            "target_allowlist": ["qnx-lab"], "execution_scope": "local_only"}


@app.get("/v1/readiness")
def readiness():
    compiler = shutil.which("qcc")
    qnx_target = os.environ.get("QNX_TARGET")
    sdk_ready = bool(compiler and qnx_target and Path(qnx_target).is_dir())
    command = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5",
               "-o", "StrictHostKeyChecking=yes", "-o", "MACs=hmac-sha2-256-etm@openssh.com",
               "qnx-lab", "uname -s; uname -r; uname -a"]
    try:
        result = subprocess.run(command, capture_output=True, text=True, errors="replace", timeout=8)
        lines = result.stdout.strip().splitlines()
        target_ready = (result.returncode == 0 and len(lines) >= 3 and lines[0] == "QNX"
                        and re.fullmatch(r"8\.0(?:\.[0-9]+)?", lines[1]) is not None
                        and "x86_64" in lines[2])
        target = ({"status": "ready", "release": lines[1], "architecture": "x86_64"}
                  if target_ready else {"status": "unavailable", "detail": "qnx-lab did not confirm QNX 8.0 x86_64"})
    except (OSError, subprocess.TimeoutExpired):
        target = {"status": "unavailable", "detail": "qnx-lab readiness check failed or timed out"}
    return {"backend": "ready", "sdk": {"status": "ready" if sdk_ready else "unavailable",
            "compiler": "qcc" if compiler else None,
            "detail": None if sdk_ready else "Load the QNX SDP 8.0 SDK environment before starting the backend"},
            "target": target, "target_allowlist": ["qnx-lab"]}


@app.get("/v1/examples/{example_id}")
def get_example(example_id: str = ApiPath(pattern=r"^industrial_control$")):
    path = ROOT / "examples" / "industrial_control" / "system.json"
    return {"example_id": example_id, "title": "Industrial Control Reference",
            "description": "Simulated services and sensor values; no physical equipment is controlled.",
            "system": strict_json(path.read_text(encoding="utf-8"))}


@app.post("/v1/examples/{example_id}/load")
def load_example(example_id: str = ApiPath(pattern=r"^industrial_control$")):
    example = get_example(example_id)
    spec, diagnostics = parse_system(json.dumps(example["system"], ensure_ascii=True))
    if spec is None or any(item.severity == "error" for item in diagnostics):
        raise HTTPException(500, "bundled example does not validate")
    store.save_spec(spec.system_id, spec.digest, spec.canonical_json)
    return {"result": "PASS", "system_id": spec.system_id, "system_sha256": spec.digest,
            "system": json.loads(spec.canonical_json), "diagnostics": _diagnostic_payload(diagnostics)}


@app.get("/v1/specifications")
def list_specifications():
    projects = []
    for row in store.list_specs():
        spec, _ = parse_system(row["canonical_json"])
        projects.append({"system_id": row["system_id"], "system_sha256": row["digest"],
                         "service_count": len(spec.services) if spec else 0,
                         "interface_count": len(spec.interfaces) if spec else 0,
                         "updated_utc": row["updated_utc"]})
    return {"projects": projects}


@app.post("/v1/specifications", response_model=MessageResponse)
def save_specification(body: SpecRequest):
    spec, diagnostics = parse_system(json.dumps(body.specification, ensure_ascii=True))
    if spec is None or any(item.severity == "error" for item in diagnostics):
        raise HTTPException(422, {"result": "FAIL", "diagnostics": _diagnostic_payload(diagnostics)})
    store.save_spec(spec.system_id, spec.digest, spec.canonical_json)
    return MessageResponse(result="PASS", system_id=spec.system_id, system_sha256=spec.digest,
                           diagnostics=_diagnostic_payload(diagnostics))


@app.get("/v1/specifications/{system_id}")
def get_specification(system_id: str = ApiPath(pattern=_SYSTEM_ID)):
    spec, diagnostics = _spec(system_id)
    return {"system": json.loads(spec.canonical_json), "system_sha256": spec.digest,
            "diagnostics": _diagnostic_payload(diagnostics)}


@app.get("/v1/specifications/{system_id}/versions")
def specification_versions(system_id: str = ApiPath(pattern=_SYSTEM_ID)):
    _spec(system_id)
    versions = store.list_spec_versions(system_id)
    return {"system_id": system_id, "versions": [
        {"system_sha256": row["digest"], "created_utc": row["created_utc"]} for row in versions]}


@app.get("/v1/specifications/{system_id}/versions/{digest}")
def specification_at_version(system_id: str = ApiPath(pattern=_SYSTEM_ID),
                              digest: str = ApiPath(pattern=r"^[0-9a-f]{64}$")):
    with store.connect() as db:
        row = db.execute("SELECT canonical_json FROM spec_versions WHERE system_id=? AND digest=?",
                         (system_id, digest)).fetchone()
    if not row:
        raise HTTPException(404, "specification version not found")
    spec, diagnostics = parse_system(row["canonical_json"])
    if spec is None:
        raise HTTPException(500, "stored specification version is invalid")
    return {"system": json.loads(spec.canonical_json), "system_sha256": spec.digest,
            "diagnostics": _diagnostic_payload(diagnostics)}


@app.post("/v1/specifications/{system_id}/validate", response_model=MessageResponse)
def validate_specification(system_id: str = ApiPath(pattern=_SYSTEM_ID)):
    spec, diagnostics = _spec(system_id)
    return MessageResponse(result="PASS", system_id=system_id, system_sha256=spec.digest,
                           diagnostics=_diagnostic_payload(diagnostics))


@app.post("/v1/specifications/{system_id}/analyze")
def analyze_specification(system_id: str = ApiPath(pattern=_SYSTEM_ID)):
    spec, diagnostics = _spec(system_id)
    return {"result": "PASS", "system_id": system_id, "system_sha256": spec.digest,
            "service_count": len(spec.services), "interface_count": len(spec.interfaces),
            "diagnostics": _diagnostic_payload(diagnostics),
            "claims": {"formal_deadlock_freedom": False, "schedulability_proven": False}}


@app.post("/v1/specifications/{system_id}/generate")
def generate(system_id: str = ApiPath(pattern=_SYSTEM_ID), body: GenerateRequest = ...):
    spec, diagnostics = _spec(system_id)
    if any(item.severity == "error" for item in diagnostics):
        raise HTTPException(422, "architecture analysis failed")
    try:
        directory, plan = _generate(spec, body.interface_id)
    except (OSError, ValueError) as error:
        raise HTTPException(422, str(error)) from error
    return {"result": "PASS", "generated_path": str(directory.relative_to(ROOT)),
            "manifest": plan, "warnings": _diagnostic_payload(diagnostics)}


@app.get("/v1/specifications/{system_id}/artifacts/{interface_id}/{name}")
def inspect_artifact(system_id: str = ApiPath(pattern=_SYSTEM_ID),
                     interface_id: str = ApiPath(pattern=_SYSTEM_ID),
                     name: str = ApiPath(pattern=r"^(system\.c|plan\.json|build-report\.json)$")):
    spec, _ = _spec(system_id)
    artifact = store.get_artifact(spec.digest, interface_id)
    if not artifact:
        raise HTTPException(404, "generated artifact not found")
    try:
        path = confined(Path(artifact["generated_path"]), ROOT / "build" / "systems", must_exist=True)
        target = confined(path / name, path, must_exist=True)
    except (ValueError, FileNotFoundError) as error:
        raise HTTPException(404, "artifact not found") from error
    if not target.is_file():
        raise HTTPException(404, "artifact not found")
    return {"name": name, "content": target.read_text(encoding="utf-8"),
            "sha256": __import__("hashlib").sha256(target.read_bytes()).hexdigest()}


@app.post("/v1/specifications/{system_id}/build")
def build_specification(system_id: str = ApiPath(pattern=_SYSTEM_ID), body: GenerateRequest = ...):
    spec, diagnostics = _spec(system_id)
    if any(item.severity == "error" for item in diagnostics):
        raise HTTPException(422, "architecture analysis failed")
    try:
        directory, _ = _generate(spec, body.interface_id)
        result = build(directory)
    except (OSError, ValueError, RuntimeError) as error:
        raise HTTPException(422, str(error)) from error
    report_path = directory / "build-report.json"
    report_path.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    return result


@app.post("/v1/specifications/{system_id}/runs", response_model=RunQueuedResponse, status_code=202)
def submit_run(system_id: str = ApiPath(pattern=_SYSTEM_ID), body: RunRequest = ...):
    spec, diagnostics = _spec(system_id)
    if any(item.severity == "error" for item in diagnostics):
        raise HTTPException(422, "architecture analysis failed")
    if not any(item.id == body.interface_id for item in spec.interfaces):
        raise HTTPException(404, "interface not found")
    declared = next(item.verification for item in spec.interfaces if item.id == body.interface_id)
    selected = body.scenarios if body.scenarios is not None else declared
    if not selected or len(set(selected)) != len(selected) or any(item not in declared for item in selected):
        raise HTTPException(422, "scenarios must be a unique non-empty selection declared by the interface")
    selected = [item for item in declared if item in selected]
    declared_variants = ["system_sync", "system_worker"]
    selected_variants = body.variants if body.variants is not None else declared_variants
    if not selected_variants or len(set(selected_variants)) != len(selected_variants):
        raise HTTPException(422, "variants must be a unique non-empty selection")
    selected_variants = [item for item in declared_variants if item in selected_variants]
    fingerprint = hashlib.sha256(json.dumps([spec.digest, body.interface_id, body.target,
                                             body.repeats, selected, selected_variants], separators=(",", ":")).encode()).hexdigest()
    with _jobs_lock:
        if body.request_key:
            prior = store.get_run_by_request_key(body.request_key)
            if prior:
                if ((prior["system_digest"], prior["interface_id"]) != (spec.digest, body.interface_id)
                        or (prior.get("request_fingerprint") and prior["request_fingerprint"] != fingerprint)):
                    raise HTTPException(409, "request_key was already used for a different run request")
                if not prior.get("request_fingerprint") and (selected != declared or selected_variants != declared_variants or body.repeats != 1):
                    raise HTTPException(409, "legacy request_key cannot be reused with changed run options")
                return RunQueuedResponse(run_id=prior["run_id"], status=prior["status"], target=body.target)
        pending = sum(not future.done() for future in _jobs.values())
        if pending >= 4:
            raise HTTPException(429, "native run queue is full")
        run_id = uuid.uuid4().hex
        try:
            _generate(spec, body.interface_id)
        except (OSError, ValueError) as error:
            raise HTTPException(422, str(error)) from error
        raw_path = ROOT / "evidence" / "phase01" / "raw" / f"{run_id}.json"
        store.create_run(run_id, spec.digest, body.interface_id, str(raw_path), body.request_key, fingerprint)
        _jobs[run_id] = _executor.submit(_execute_job, run_id, spec, body.interface_id,
                                         body.target, body.repeats, selected, selected_variants)
    return RunQueuedResponse(run_id=run_id, status="PENDING", target=body.target)


@app.get("/v1/runs/{run_id}")
def run_status(run_id: str = ApiPath(pattern=r"^[a-f0-9]{32}$")):
    result = store.get_run(run_id)
    if not result:
        raise HTTPException(404, "run not found")
    report_path_value = result.get("report_path")
    result["system_id"] = store.get_system_id(result["system_digest"])
    result["has_counterexample"] = bool(result.get("counterexample_path"))
    for internal_path in ("raw_path", "report_path", "counterexample_path", "request_key", "request_fingerprint"):
        result.pop(internal_path, None)
    if report_path_value:
        try:
            report = confined(Path(report_path_value), ROOT / "evidence" / "phase01" / "derived",
                              must_exist=True)
            result["verification"] = _redact_remote_paths(strict_json(report.read_text(encoding="utf-8")))
        except (OSError, ValueError):
            result["verification"] = {"result": "INCONCLUSIVE", "reason": "stored report unavailable"}
    return result


def _redact_remote_paths(value):
    if isinstance(value, dict):
        return {key: _redact_remote_paths(child) for key, child in value.items()
                if key != "artifact_directory"}
    if isinstance(value, list):
        return [_redact_remote_paths(child) for child in value]
    return value


def _add_shareable_generated_artifacts(archive: zipfile.ZipFile, generated: Path) -> None:
    """Add source/manifest/report only; native executables stay on the local host."""
    for name in ("system.c", "plan.json", "build-report.json"):
        artifact = generated / name
        if artifact.is_file() and not artifact.is_symlink():
            archive.write(artifact, f"generated/{name}")
    archive.writestr("generated/README.txt",
                     "Generated text and build report are included. QNX executables are omitted; rebuild locally with licensed QNX SDP 8.0.\n")


@app.get("/v1/runs")
def run_history(system_id: str | None = None, limit: int = 50):
    if system_id and not re.fullmatch(_SYSTEM_ID, system_id):
        raise HTTPException(422, "invalid system_id")
    if not 1 <= limit <= 100:
        raise HTTPException(422, "limit must be from 1 through 100")
    return {"runs": store.list_runs(system_id, limit)}


@app.get("/v1/runs/{run_id}/evidence")
def run_evidence(run_id: str = ApiPath(pattern=r"^[a-f0-9]{32}$")):
    record = store.get_run(run_id)
    if not record:
        raise HTTPException(404, "run not found")
    if record["status"] in ("PENDING", "RUNNING"):
        raise HTTPException(409, "native evidence is not ready")
    if not record.get("raw_path"):
        raise HTTPException(404, "native evidence is unavailable for this run")
    try:
        raw_path = confined(Path(record["raw_path"]), ROOT / "evidence" / "phase01" / "raw",
                            must_exist=True)
    except FileNotFoundError as error:
        raise HTTPException(404, "native evidence file is unavailable") from error
    except ValueError as error:
        raise HTTPException(403, "raw evidence path is outside the evidence root") from error
    return _redact_remote_paths(strict_json(raw_path.read_text(encoding="utf-8")))


@app.get("/v1/runs/{run_id}/logs")
def run_logs(run_id: str = ApiPath(pattern=r"^[a-f0-9]{32}$")):
    result = store.get_run(run_id)
    if not result:
        raise HTTPException(404, "run not found")
    return {"run_id": run_id, "events": result["events"], "error": result["error"]}


@app.post("/v1/runs/{run_id}/verify")
def verify_run(run_id: str = ApiPath(pattern=r"^[a-f0-9]{32}$")):
    record = store.get_run(run_id)
    if not record:
        raise HTTPException(404, "run not found")
    if record["status"] in ("PENDING", "RUNNING"):
        raise HTTPException(409, "run is still executing")
    if not record.get("raw_path"):
        raise HTTPException(409, "native evidence is unavailable for verification")
    spec, _ = _spec_by_digest(record["system_digest"])
    directory, _ = ensure_generated(spec, record["interface_id"])
    try:
        raw_path = confined(Path(record["raw_path"]), ROOT / "evidence" / "phase01" / "raw",
                            must_exist=True)
    except FileNotFoundError as error:
        raise HTTPException(404, "native evidence file is unavailable") from error
    except ValueError as error:
        raise HTTPException(403, "raw evidence path is outside the evidence root") from error
    plan = strict_json((directory / "plan.json").read_text(encoding="utf-8"))
    report = evaluate(strict_json(raw_path.read_text(encoding="utf-8")), plan)
    return _redact_remote_paths(report)


def _spec_by_digest(digest: str):
    with store.connect() as db:
        row = db.execute("SELECT system_id,canonical_json FROM spec_versions WHERE digest=?", (digest,)).fetchone()
    if not row:
        raise HTTPException(404, "specification version not found")
    spec, diagnostics = parse_system(row["canonical_json"])
    if spec is None:
        raise HTTPException(500, "persisted specification is invalid")
    return spec, diagnostics


@app.get("/v1/runs/{run_id}/comparison")
def run_comparison(run_id: str = ApiPath(pattern=r"^[a-f0-9]{32}$")):
    record = store.get_run(run_id)
    if not record:
        raise HTTPException(404, "run not found")
    if not record["report_path"]:
        raise HTTPException(409, "comparison is not ready")
    try:
        report_path = confined(Path(record["report_path"]), ROOT / "evidence" / "phase01" / "derived",
                               must_exist=True)
    except FileNotFoundError as error:
        raise HTTPException(404, "verification report is unavailable") from error
    except ValueError as error:
        raise HTTPException(403, "report path is outside the evidence root") from error
    return strict_json(report_path.read_text(encoding="utf-8"))["comparison"]


@app.get("/v1/runs/{run_id}/counterexample")
def run_counterexample(run_id: str = ApiPath(pattern=r"^[a-f0-9]{32}$")):
    record = store.get_run(run_id)
    if not record:
        raise HTTPException(404, "run not found")
    if not record["counterexample_path"]:
        raise HTTPException(404, "run has no counterexample")
    try:
        path = confined(Path(record["counterexample_path"]), ROOT / "evidence" / "phase01" / "counterexamples",
                        must_exist=True)
    except FileNotFoundError as error:
        raise HTTPException(404, "counterexample artifact is unavailable") from error
    except ValueError as error:
        raise HTTPException(403, "counterexample path is outside the evidence root") from error
    result = strict_json(path.read_text(encoding="utf-8"))
    result.setdefault("original_run_id", run_id)
    result.setdefault("system_id", store.get_system_id(record["system_digest"]))
    result.setdefault("contract_version", record["system_digest"])
    result.setdefault("reproduction_configuration", {"target": "qnx-lab", "scenario": result.get("scenario"),
                                                       "variant": result.get("variant"), "repeats": 1})
    return _redact_remote_paths(result)


def _intelligence_data(run_id: str):
    record = store.get_run(run_id)
    if not record:
        raise HTTPException(404, "run not found")
    if record["status"] in ("PENDING", "RUNNING"):
        raise HTTPException(409, "run is still executing")
    try:
        raw_path = confined(Path(record["raw_path"]), ROOT / "evidence" / "phase01" / "raw", must_exist=True)
        report_path = confined(Path(record["report_path"]), ROOT / "evidence" / "phase01" / "derived", must_exist=True)
    except FileNotFoundError as error:
        raise HTTPException(409, "complete raw evidence and independent report are required") from error
    except (TypeError, ValueError) as error:
        raise HTTPException(403, "stored evidence path is invalid") from error
    raw = strict_json(raw_path.read_text(encoding="utf-8"))
    report = strict_json(report_path.read_text(encoding="utf-8"))
    spec, _ = _spec_by_digest(record["system_digest"])
    directory, plan = ensure_generated(spec, record["interface_id"])
    plan["scenarios"] = raw.get("scenarios", ["normal", "incorrect_response"])
    plan["variants"] = raw.get("variants", ["system_sync", "system_worker"])
    return record, raw, report, plan, directory


@app.post("/v1/intelligence/recommendations")
def implementation_recommendation(body: RecommendationRequest):
    _, raw, report, plan, _ = _intelligence_data(body.run_id)
    return intelligence.recommend(raw, report, plan, body.objective)


@app.post("/v1/intelligence/regressions")
def regression_comparison(body: RegressionRequest):
    def load(run_id):
        record, raw, report, plan, directory = _intelligence_data(run_id)
        build_report = {}
        try:
            build_report = strict_json((directory / "build-report.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            pass
        spec, _ = _spec_by_digest(record["system_digest"])
        interface = next(item for item in spec.interfaces if item.id == record["interface_id"])
        build_config = {}
        for variant, entry in build_report.get("builds", {}).items():
            command = list(entry.get("command", []))
            if "-o" in command:
                at = command.index("-o")
                command = command[:at] + ["-o", "<binary>"] + command[at + 2:]
            command = ["<generated-system.c>" if value.replace("\\", "/").endswith("/system.c") else value
                       for value in command]
            build_config[variant] = command
        compatibility = {"system_id": store.get_system_id(record["system_digest"]),
                         "interface_id": record["interface_id"], "target_arch": "x86_64" if "x86_64" in raw.get("target", {}).get("uname", "") else None,
                         "contract_schema_version": spec.version,
                         "interface_semantics": [interface.transport, interface.request, interface.timeout_behavior,
                                                 interface.retry_policy, interface.idempotency, interface.fallback_policy,
                                                 interface.response_validation, interface.caller_service,
                                                 interface.server_service],
                         "service_semantics": sorted((s.id, s.role, s.criticality) for s in spec.services),
                         "dependencies": sorted((d.caller_service, d.server_service, d.interface_id)
                                                for d in spec.dependencies),
                         "runtime_release": raw.get("target", {}).get("release"),
                         "scenarios": sorted(raw.get("scenarios", [])), "variants": sorted(raw.get("variants", [])),
                         "repeats": raw.get("repeats"),
                         "build_config": build_config if set(build_config) == set(raw.get("variants", [])) else None,
                         "contract_digest": record["system_digest"]}
        return {"run_id": run_id, "report": report, "compatibility": compatibility}
    return intelligence.compare_regression(load(body.baseline_run_id), load(body.current_run_id), body.threshold_percent)


@app.get("/v1/specifications/{system_id}/impact")
def specification_impact(system_id: str = ApiPath(pattern=_SYSTEM_ID), from_digest: str = "", to_digest: str = ""):
    if not re.fullmatch(r"[a-f0-9]{64}", from_digest) or not re.fullmatch(r"[a-f0-9]{64}", to_digest):
        raise HTTPException(422, "from_digest and to_digest must be SHA-256 contract digests")
    def load_digest(digest):
        with store.connect() as db:
            row = db.execute("SELECT canonical_json,system_id FROM spec_versions WHERE digest=?", (digest,)).fetchone()
        if not row or row["system_id"] != system_id:
            raise HTTPException(404, "contract version not found for this system")
        return json.loads(row["canonical_json"])
    before, after = load_digest(from_digest), load_digest(to_digest)
    before["_digest"], after["_digest"] = from_digest, to_digest
    with store.connect() as db:
        rows = db.execute("SELECT run_id FROM runs WHERE system_digest=? ORDER BY created_utc", (from_digest,)).fetchall()
    return intelligence.contract_impact(before, after, [r["run_id"] for r in rows])


@app.get("/v1/specifications/{system_id}/traceability")
def specification_traceability(system_id: str = ApiPath(pattern=_SYSTEM_ID), digest: str | None = None):
    current, _ = _spec(system_id)
    chosen = digest or current.digest
    with store.connect() as db:
        row = db.execute("SELECT canonical_json FROM spec_versions WHERE digest=? AND system_id=?", (chosen, system_id)).fetchone()
    if not row:
        raise HTTPException(404, "contract version not found")
    system = json.loads(row["canonical_json"])
    records = [store.get_run(run["run_id"]) for run in store.list_runs(system_id, 100)]
    plans, reports = {}, {}
    for record in records:
        if not record or record["system_digest"] != chosen:
            continue
        try:
            _, raw, report, plan, directory = _intelligence_data(record["run_id"])
            plan["scenarios"] = raw.get("scenarios", [])
            plan["artifacts"] = {name: True for name in ("system.c", "plan.json", "system_sync", "system_worker") if (directory / name).is_file()}
            plans[record["run_id"]] = plan
            recommendation = intelligence.recommend(raw, report, plan)
            report["_recommendation_outcome"] = recommendation["outcome"]
            report["_recommendation"] = recommendation.get("recommendation")
            reports[record["run_id"]] = report
        except HTTPException:
            continue
    runs = [r for r in records if r]
    return intelligence.traceability(system, chosen, runs, plans, reports)


@app.post("/v1/specifications/{system_id}/explore")
def design_exploration(system_id: str = ApiPath(pattern=_SYSTEM_ID), body: ExplorationRequest = ...):
    spec, _ = _spec(system_id)
    try:
        return intelligence.explore(json.loads(spec.canonical_json), body.interface_id, body.bounds, parse_system)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.post("/v1/runs/{run_id}/reproduce", status_code=202)
def reproduce_counterexample(run_id: str = ApiPath(pattern=r"^[a-f0-9]{32}$"), body: ReproductionRequest = ...):
    original = store.get_run(run_id)
    if not original:
        raise HTTPException(404, "run not found")
    if original["status"] in ("PENDING", "RUNNING"):
        raise HTTPException(409, "original run is still executing")
    if not original.get("counterexample_path"):
        raise HTTPException(409, "run has no counterexample to reproduce")
    try:
        path = confined(Path(original["counterexample_path"]), ROOT / "evidence" / "phase01" / "counterexamples", must_exist=True)
        counterexample = strict_json(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise HTTPException(404, "counterexample artifact is unavailable") from error
    scenario, variant = counterexample.get("scenario"), counterexample.get("variant")
    if scenario != "incorrect_response" or variant not in ("system_sync", "system_worker"):
        raise HTTPException(422, "counterexample reproduction configuration is unsupported")
    spec, _ = _spec_by_digest(original["system_digest"])
    with _jobs_lock:
        if sum(not future.done() for future in _jobs.values()) >= 4:
            raise HTTPException(429, "native run queue is full")
        new_id = uuid.uuid4().hex
        try:
            _generate(spec, original["interface_id"])
        except (OSError, ValueError) as error:
            raise HTTPException(422, str(error)) from error
        raw_path = ROOT / "evidence" / "phase01" / "raw" / f"{new_id}.json"
        store.create_run(new_id, original["system_digest"], original["interface_id"], str(raw_path))
        store.create_reproduction(new_id, run_id, scenario, variant)
        _jobs[new_id] = _executor.submit(_execute_job, new_id, spec, original["interface_id"], "qnx-lab",
                                         body.repeats, [scenario], [variant])
    return {"run_id": new_id, "original_run_id": run_id, "status": "PENDING",
            "scenario": scenario, "variant": variant, "repeats": body.repeats}


@app.get("/v1/runs/{run_id}/reproduction")
def reproduction_result(run_id: str = ApiPath(pattern=r"^[a-f0-9]{32}$")):
    link = store.get_reproduction(run_id)
    if not link:
        raise HTTPException(404, "run is not a counterexample reproduction")
    record = store.get_run(run_id)
    if record["status"] in ("PENDING", "RUNNING"):
        outcome = "PENDING"
    elif record["status"] in ("BLOCKED", "CANCELLED"):
        outcome = "BLOCKED"
    else:
        try:
            _, raw, report, _, _ = _intelligence_data(run_id)
            rows = [r for r in report.get("scenario_results", []) if r.get("scenario") == link["scenario"] and r.get("variant") == link["variant"]]
            original = store.get_run(link["original_run_id"])
            original_cex_path = confined(Path(original["counterexample_path"]), ROOT / "evidence" / "phase01" / "counterexamples", must_exist=True) if original and original.get("counterexample_path") else None
            original_cex = strict_json(original_cex_path.read_text(encoding="utf-8")) if original_cex_path else {}
            reproduction_cex = report.get("counterexample") or {}
            matching_violation = (original_cex.get("observed", {}).get("response_value") is not None
                                  and reproduction_cex.get("observed", {}).get("response_value") ==
                                  original_cex.get("observed", {}).get("response_value"))
            if rows and all(r.get("verdict") == "FAIL" and r.get("test_result") == "PASS" for r in rows) and matching_violation:
                outcome = "REPRODUCED"
            elif rows and all(r.get("verdict") == "PASS" and r.get("test_result") == "PASS" for r in rows):
                outcome = "NOT_REPRODUCED_IN_THIS_ATTEMPT"
            else:
                outcome = "INCONCLUSIVE"
        except HTTPException:
            outcome = "INCONCLUSIVE"
        except (OSError, ValueError, TypeError):
            outcome = "INCONCLUSIVE"
    return {**link, "outcome": outcome, "status": record["status"], "original_preserved": True}


@app.post("/v1/runs/{run_id}/cancel")
def cancel_run(run_id: str = ApiPath(pattern=r"^[a-f0-9]{32}$")):
    with _jobs_lock:
        future = _jobs.get(run_id)
        if not future:
            raise HTTPException(404, "run not found")
        if future.cancel():
            store.update_run(run_id, "CANCELLED", error="cancelled before execution")
            store.add_event(run_id, "CANCELLED", "queued run cancelled before target access")
            return {"run_id": run_id, "result": "CANCELLED"}
        return {"run_id": run_id, "result": "NOT_CANCELLABLE", "detail": "active SSH/native commands run to their bounded timeout"}


@app.get("/v1/runs/{run_id}/export")
def export_run(run_id: str = ApiPath(pattern=r"^[a-f0-9]{32}$")):
    record = store.get_run(run_id)
    if not record:
        raise HTTPException(404, "run not found")
    if record["status"] in ("PENDING", "RUNNING"):
        raise HTTPException(409, "evidence export is not ready while the run is active")
    if not record.get("raw_path"):
        raise HTTPException(409, "native evidence is unavailable for export")
    try:
        raw_path = confined(Path(record["raw_path"]), ROOT / "evidence" / "phase01" / "raw", must_exist=True)
        report_path = (confined(Path(record["report_path"]), ROOT / "evidence" / "phase01" / "derived", must_exist=True)
                       if record.get("report_path") else None)
        counterexample_path = (confined(Path(record["counterexample_path"]),
                                        ROOT / "evidence" / "phase01" / "counterexamples", must_exist=True)
                               if record.get("counterexample_path") else None)
    except FileNotFoundError as error:
        raise HTTPException(409, "one or more run evidence files are unavailable") from error
    except ValueError as error:
        raise HTTPException(403, "export contains a path outside evidence root") from error
    memory = io.BytesIO()
    with zipfile.ZipFile(memory, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.write(raw_path, f"raw/{raw_path.name}")
        if report_path:
            archive.write(report_path, f"derived/{report_path.name}")
        if counterexample_path:
            archive.write(counterexample_path, f"counterexamples/{counterexample_path.name}")
        with store.connect() as db:
            row = db.execute("SELECT system_id,canonical_json FROM spec_versions WHERE digest=?",
                             (record["system_digest"],)).fetchone()
        if row:
            archive.writestr("system-specification.json", row["canonical_json"])
            trace = specification_traceability(row["system_id"], record["system_digest"])
            archive.writestr("traceability.json", json.dumps(trace, indent=2) + "\n")
            try:
                _, raw, report, plan, _ = _intelligence_data(run_id)
                archive.writestr("recommendation.json", json.dumps(
                    intelligence.recommend(raw, report, plan), indent=2) + "\n")
            except HTTPException:
                pass
            generated = ROOT / "build" / "systems" / row["system_id"] / record["system_digest"][:12] / record["interface_id"]
            try:
                generated = confined(generated, ROOT / "build" / "systems", must_exist=True)
                # Preserve local binaries but leave them out of portable share bundles.
                _add_shareable_generated_artifacts(archive, generated)
            except ValueError:
                pass
    memory.seek(0)
    return StreamingResponse(memory, media_type="application/zip",
                             headers={"Content-Disposition": f"attachment; filename=aegis-{run_id}.zip"})


def _initialize_api():
    store.initialize()


_initialize_api()

_studio_dist = ROOT / "studio" / "dist"
if _studio_dist.is_dir():
    app.mount("/", StaticFiles(directory=str(_studio_dist), html=True), name="engineering-studio")
