"""Optional connection to the scheduler. Only metadata crosses the network."""
import asyncio
import hashlib
import hmac
import json
import logging
import os
import re
from datetime import date, datetime, timezone
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from http.client import HTTPException as TransportError

from fastapi import APIRouter, HTTPException, Request as LocalRequest

router = APIRouter()
log = logging.getLogger(__name__)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None  # never forward the bearer token


def write(path, obj):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False))
    tmp.replace(path)


def read(path):
    return json.loads(path.read_text())


class Schedule:
    def __init__(self, root: Path, url: str, token: str, control_key: str):
        self.url = url.rstrip("/")
        host = urlsplit(self.url)
        if not (host.hostname and (host.scheme == "https" or
                (host.scheme == "http" and host.hostname in ("localhost", "127.0.0.1")))):
            raise ValueError("SCHEDULE_URL must use HTTPS or localhost")
        if len(token) < 32 or len(control_key) < 16 or token == control_key:
            raise ValueError("Set separate RECORDER_API_TOKEN (32+) and RECORDER_CONTROL_KEY (16+)")
        self.token = token
        self.key = control_key
        self.root = root / ".schedule" / hashlib.sha256(self.url.encode()).hexdigest()[:16]
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.wake = asyncio.Event()
        self.refresh = asyncio.Lock()

    def check(self, key):
        if not isinstance(key, str) or not hmac.compare_digest(key.encode(), self.key.encode()):
            raise HTTPException(403, "Invalid control key")

    def api(self, path, body=None):
        req = Request(self.url + "/api/recorder/sessions" + path,
                      data=json.dumps(body).encode() if body else None,
                      headers={"Authorization": "Bearer " + self.token, "Content-Type": "application/json"})
        with build_opener(NoRedirect()).open(req, timeout=6) as response:
            return json.load(response)

    def cache(self, day):
        if not isinstance(day, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day):
            raise HTTPException(400, "Invalid date")
        return self.root / f"day-{day}.json"

    async def sessions(self, day):
        path = self.cache(day)
        async with self.refresh:
            try:
                data = await asyncio.to_thread(self.api, "?date=" + day)
                if not isinstance(data, dict) or not isinstance(data.get("sessions"), list):
                    raise ValueError("Invalid schedule")
            except (OSError, TransportError, ValueError) as exc:
                if isinstance(exc, HTTPError) and exc.code < 500 and exc.code != 429:
                    raise HTTPException(502, f"Scheduler HTTP {exc.code}") from exc
                if not path.exists():
                    raise HTTPException(503, "Offline and no cached schedule") from exc
                return {**read(path), "cached": True}
            data.update(cached=False, fetchedAt=datetime.now(timezone.utc).isoformat())
            write(path, data)
            return data

    def select(self, selection, labels):
        self.check(selection.get("key"))
        path = self.cache(selection.get("day"))
        rows = read(path)["sessions"] if path.exists() else []
        row = next((r for r in rows if r["version"] == selection.get("version")), None)
        if not row:
            raise HTTPException(409, "Refresh the schedule")
        ids = selection.get("participants")
        if (not isinstance(ids, list) or not all(isinstance(i, str) for i in ids)
                or sorted(ids) != sorted(row["participants"]) or len(labels) != len(ids)):
            raise HTTPException(409, "Check speaker assignments and armed devices")
        row.pop("participantNames", None)  # IDs only in session.json
        return {**row, "participants": ids, "devices": dict(zip(sorted(labels), ids))}

    def saved(self, meta):
        row = meta["schedule"]
        end = meta["stopped_at_ms"] or meta["closed_at_ms"]
        sid = meta["session_id"]
        write(self.root / f"take-{sid}.json", {
            "sessionId": row["sessionId"], "state": "review",
            "incomplete": not meta["stopped_at_ms"] or any(
                d.get("incomplete") or not d.get("frames") for d in meta["devices"].values()),
            "body": {"recordingId": sid, "startTime": row["startTime"], "version": row["version"],
                     "durationSeconds": max(0, round((end - meta["started_at_ms"]) / 1000))},
        })

    def queue(self, sid, status):
        if not re.fullmatch(r"[A-Za-z0-9_-]+", sid) or status not in ("completed", "retry"):
            raise HTTPException(400, "Invalid result")
        path = self.root / f"take-{sid}.json"
        if not path.exists():
            raise HTTPException(404, "Unknown take")
        item = read(path)
        if item["state"] != "review" or (item["incomplete"] and status == "completed"):
            raise HTTPException(409, "Cannot submit this result")
        item["body"]["status"] = status
        item["state"] = "pending"
        write(path, item)
        self.wake.set()

    async def flush(self):
        for path in sorted(self.root.glob("take-*.json")):
            item = read(path)
            if item["state"] != "pending":
                continue
            try:
                result = await asyncio.to_thread(self.api, "/" + item["sessionId"] + "/result", item["body"])
                if not isinstance(result, dict) or not result.get("id"):
                    continue
                item.update(state="sent", attemptId=result["id"])
            except HTTPError as exc:
                if exc.code in (400, 404, 409):
                    item.update(state="conflict", error=exc.code)
                else:
                    item.update(error=exc.code)
            except (OSError, TransportError, ValueError):
                item.update(error="offline")
            write(path, item)

    async def worker(self):
        while True:
            self.wake.clear()
            try:
                await self.flush()
            except Exception:
                log.exception("Schedule sync failed")
            try:
                await asyncio.wait_for(self.wake.wait(), timeout=60)
            except asyncio.TimeoutError:
                pass


def configure(root):
    # Only opt-in configuration may affect the recorder. Leave existing .env files alone.
    config = Path(__file__).with_name(".env.schedule.local")
    values = {}
    if config.is_file():
        from dotenv import dotenv_values
        values = dotenv_values(config)

    def setting(name):
        return os.environ.get(name, values.get(name)) or ""

    url = setting("SCHEDULE_URL")
    if url:
        return Schedule(root, url, setting("RECORDER_API_TOKEN"), setting("RECORDER_CONTROL_KEY"))


def authorized(request):
    sync = request.app.state.schedule
    if not sync:
        raise HTTPException(404)
    sync.check(request.headers.get("x-control-key"))
    return sync


@router.get("/schedule/sessions")
async def sessions(request: LocalRequest, day: date):
    return await authorized(request).sessions(day.isoformat())


@router.get("/schedule/results")
async def results(request: LocalRequest):
    sync = authorized(request)
    items = [read(p) for p in sorted(sync.root.glob("take-*.json"), reverse=True)]
    return [item for i, item in enumerate(items) if i < 3 or item["state"] != "sent"]


@router.post("/schedule/results/{sid}/{status}")
async def submit(request: LocalRequest, sid: str, status: str):
    authorized(request).queue(sid, status)
    return {"queued": True}
