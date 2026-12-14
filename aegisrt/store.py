"""Small SQLite persistence layer for specifications, artifacts, runs, and results."""
import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def db_path() -> Path:
    base = Path(os.environ.get("AEGIS_STATE_DIR", ROOT / "state")).resolve()
    base.mkdir(parents=True, exist_ok=True)
    return base / "engineering.sqlite3"


@contextmanager
def connect():
    connection = sqlite3.connect(db_path(), timeout=5)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys=ON")
    try:
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def initialize() -> None:
    with connect() as db:
        db.executescript("""
        CREATE TABLE IF NOT EXISTS systems (
          system_id TEXT PRIMARY KEY, current_digest TEXT NOT NULL, updated_utc TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS spec_versions (
          digest TEXT PRIMARY KEY, system_id TEXT NOT NULL, canonical_json TEXT NOT NULL,
          created_utc TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS artifacts (
          system_digest TEXT NOT NULL, interface_id TEXT NOT NULL, generated_path TEXT NOT NULL,
          manifest_json TEXT NOT NULL, created_utc TEXT NOT NULL,
          PRIMARY KEY(system_digest, interface_id)
        );
        CREATE TABLE IF NOT EXISTS runs (
          run_id TEXT PRIMARY KEY, system_digest TEXT NOT NULL, interface_id TEXT NOT NULL,
          status TEXT NOT NULL, raw_path TEXT, report_path TEXT, counterexample_path TEXT,
          error TEXT, created_utc TEXT NOT NULL, updated_utc TEXT NOT NULL,
          request_key TEXT, request_fingerprint TEXT
        );
        CREATE TABLE IF NOT EXISTS run_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, stage TEXT NOT NULL,
          message TEXT NOT NULL, created_utc TEXT NOT NULL,
          FOREIGN KEY(run_id) REFERENCES runs(run_id)
        );
        CREATE TABLE IF NOT EXISTS reproductions (
          run_id TEXT PRIMARY KEY, original_run_id TEXT NOT NULL, scenario TEXT NOT NULL,
          variant TEXT NOT NULL, created_utc TEXT NOT NULL,
          FOREIGN KEY(run_id) REFERENCES runs(run_id), FOREIGN KEY(original_run_id) REFERENCES runs(run_id)
        );
        """)
        columns = {row["name"] for row in db.execute("PRAGMA table_info(runs)")}
        if "request_key" not in columns:
            db.execute("ALTER TABLE runs ADD COLUMN request_key TEXT")
        if "request_fingerprint" not in columns:
            db.execute("ALTER TABLE runs ADD COLUMN request_fingerprint TEXT")
        db.execute("CREATE UNIQUE INDEX IF NOT EXISTS runs_request_key_unique "
                   "ON runs(request_key) WHERE request_key IS NOT NULL")


def recover_interrupted_runs() -> int:
    """Mark jobs left in flight by a previous API process without inventing a verdict."""
    message = "The API process ended before recording a final verification verdict; inspect available evidence or submit a new run."
    with connect() as db:
        rows = list(db.execute("SELECT run_id FROM runs WHERE status IN ('PENDING','RUNNING')"))
        for row in rows:
            db.execute("UPDATE runs SET status='BLOCKED',error=?,updated_utc=? WHERE run_id=?",
                       (message, now(), row["run_id"]))
            db.execute("INSERT INTO run_events(run_id,stage,message,created_utc) VALUES(?,?,?,?)",
                       (row["run_id"], "INTERRUPTED", message, now()))
    return len(rows)


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def save_spec(system_id: str, digest: str, canonical_json: str) -> None:
    stamp = now()
    with connect() as db:
        db.execute("INSERT OR IGNORE INTO spec_versions VALUES (?, ?, ?, ?)",
                   (digest, system_id, canonical_json, stamp))
        db.execute("INSERT INTO systems VALUES (?, ?, ?) ON CONFLICT(system_id) DO UPDATE SET "
                   "current_digest=excluded.current_digest, updated_utc=excluded.updated_utc",
                   (system_id, digest, stamp))


def get_spec(system_id: str):
    with connect() as db:
        return db.execute("SELECT v.digest, v.canonical_json FROM systems s JOIN spec_versions v "
                          "ON v.digest=s.current_digest WHERE s.system_id=?", (system_id,)).fetchone()


def list_specs():
    with connect() as db:
        return [dict(row) for row in db.execute(
            "SELECT s.system_id,s.current_digest AS digest,s.updated_utc,v.canonical_json "
            "FROM systems s JOIN spec_versions v ON v.digest=s.current_digest "
            "ORDER BY s.updated_utc DESC")]


def list_spec_versions(system_id: str):
    with connect() as db:
        return [dict(row) for row in db.execute(
            "SELECT digest,created_utc,canonical_json FROM spec_versions "
            "WHERE system_id=? ORDER BY created_utc DESC", (system_id,))]


def save_artifact(digest: str, interface_id: str, path: str, manifest: str) -> None:
    with connect() as db:
        db.execute("INSERT OR REPLACE INTO artifacts VALUES (?, ?, ?, ?, ?)",
                   (digest, interface_id, path, manifest, now()))


def get_artifact(digest: str, interface_id: str):
    with connect() as db:
        return db.execute("SELECT * FROM artifacts WHERE system_digest=? AND interface_id=?",
                          (digest, interface_id)).fetchone()


def create_run(run_id: str, digest: str, interface_id: str, raw_path: str,
               request_key: str | None = None, request_fingerprint: str | None = None) -> None:
    stamp = now()
    with connect() as db:
        db.execute("INSERT INTO runs(run_id,system_digest,interface_id,status,raw_path,created_utc,updated_utc,request_key,request_fingerprint) "
                   "VALUES (?,?,?,'PENDING',?,?,?,?,?)",
                   (run_id, digest, interface_id, raw_path, stamp, stamp, request_key, request_fingerprint))


def get_run_by_request_key(request_key: str):
    with connect() as db:
        row = db.execute("SELECT run_id,system_digest,interface_id,status,request_fingerprint FROM runs WHERE request_key=?",
                         (request_key,)).fetchone()
        return dict(row) if row else None


def get_system_id(digest: str):
    with connect() as db:
        row = db.execute("SELECT system_id FROM spec_versions WHERE digest=?", (digest,)).fetchone()
        return row["system_id"] if row else None


def list_runs(system_id: str | None = None, limit: int = 100):
    with connect() as db:
        where = "WHERE v.system_id=?" if system_id else ""
        parameters = (system_id, limit) if system_id else (limit,)
        return [dict(row) for row in db.execute(
            "SELECT r.run_id,v.system_id,r.system_digest,r.interface_id,r.status,r.error,"
            "r.created_utc,r.updated_utc,CASE WHEN r.counterexample_path IS NULL THEN 0 ELSE 1 END AS has_counterexample "
            "FROM runs r JOIN spec_versions v ON v.digest=r.system_digest " + where +
            " ORDER BY r.created_utc DESC LIMIT ?", parameters)]


def update_run(run_id: str, status: str, report_path: str | None = None,
               counterexample_path: str | None = None, error: str | None = None) -> None:
    with connect() as db:
        db.execute("UPDATE runs SET status=?,report_path=COALESCE(?,report_path),"
                   "counterexample_path=COALESCE(?,counterexample_path),error=?,updated_utc=? WHERE run_id=?",
                   (status, report_path, counterexample_path, error, now(), run_id))


def add_event(run_id: str, stage: str, message: str) -> None:
    with connect() as db:
        db.execute("INSERT INTO run_events(run_id,stage,message,created_utc) VALUES(?,?,?,?)",
                   (run_id, stage, message[:1000], now()))


def get_run(run_id: str):
    with connect() as db:
        row = db.execute("SELECT * FROM runs WHERE run_id=?", (run_id,)).fetchone()
        if not row:
            return None
        result = dict(row)
        result["events"] = [dict(item) for item in db.execute(
            "SELECT stage,message,created_utc FROM run_events WHERE run_id=? ORDER BY id", (run_id,))]
        return result


def create_reproduction(run_id: str, original_run_id: str, scenario: str, variant: str) -> None:
    with connect() as db:
        db.execute("INSERT INTO reproductions VALUES(?,?,?,?,?)",
                   (run_id, original_run_id, scenario, variant, now()))


def get_reproduction(run_id: str):
    with connect() as db:
        row = db.execute("SELECT * FROM reproductions WHERE run_id=?", (run_id,)).fetchone()
        return dict(row) if row else None
