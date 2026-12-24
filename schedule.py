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


def load(path):
    """Read a JSON object; move an unreadable or malformed file aside as *.bad and return None."""
    try:
        data = read(path)
        if isinstance(data, dict):
            return data
    except FileNotFoundError:
        return None
    except (OSError, ValueError):
        pass
    quarantine(path)
    return None


def quarantine(path):
    log.error("Moving unreadable schedule file aside: %s", path.name)
    try:
        path.replace(path.with_name(path.name + ".bad"))
    except OSError:
        log.exception("Could not move %s aside", path.name)


SID = re.compile(r"[A-Za-z0-9_-]+")


def is_int(value):
    return isinstance(value, int) and not isinstance(value, bool)


def strings(value):
    return isinstance(value, list) and all(isinstance(v, str) for v in value)


def valid_row(row):
    return (isinstance(row, dict)
            and all(isinstance(row.get(k), str) and row[k] for k in ("sessionId", "version", "startTime", "team"))
            and bool(SID.fullmatch(row["sessionId"]))
            and is_int(row.get("sessionNumber")) and is_int(row.get("durationMinutes"))
            and strings(row.get("participants")) and len(set(row["participants"])) == len(row["participants"])
            and (row.get("participantNames") is None or (isinstance(row["participantNames"], list)
                 and all(n is None or isinstance(n, str) for n in row["participantNames"])
                 and len(row["participantNames"]) == len(row["participants"]))))


def valid_take(item):
    return (isinstance(item, dict) and isinstance(item.get("sessionId"), str) and SID.fullmatch(item["sessionId"])
            and item.get("state") in ("review", "pending", "sent", "conflict")
            and isinstance(item.get("body"), dict) and isinstance(item["body"].get("recordingId"), str))


def video_problem(dev, folder):
    """Why this device's face video cannot be used, or None (also when it was not meant to film)."""
    if not dev.get("video_expected", "video" in dev):   # session.json from before video_expected: "video" says it
        return None
    video = dev.get("video")
    if not isinstance(video, dict):
        return "video metadata missing"
    name = video.get("file")
    if not isinstance(name, str) or not name:
        return "no video was recorded"
    try:
        size = (folder / name).stat().st_size
    except (OSError, ValueError):
        return f"video file {name} is missing"
    if not size:
        return f"video file {name} is empty"
    if video.get("incomplete") or video.get("complete") is not True:
        return f"video {name} is incomplete"
    if "video_expected" not in dev:
        # That version set `complete` whenever a file existed, and its pages did not report a camera switched off
        # during the take, so nothing in session.json can show that this video is whole.
        return f"video {name} was recorded by an older version that did not check it is complete"
    return None


def take_problems(meta, folder):
    """Reasons why a take must be recorded again, naming the device; empty if it can be completed."""
    problems = [] if meta.get("stopped_at_ms") else ["Session was saved without being stopped"]
    devices = meta.get("devices")
    if not isinstance(devices, dict):
        return problems + ["Device metadata missing"]
    for label, dev in devices.items():
        if not isinstance(dev, dict):
            problems.append(f"{label}: device metadata missing")
            continue
        if dev.get("incomplete"):
            problems.append(f"{label}: recording did not finish")
        if not dev.get("frames"):
            problems.append(f"{label}: no audio")
        # A page reload on an iPad ends its recording; only the part before the reload was uploaded.
        events = dev.get("events")
        if any(isinstance(e, dict) and e.get("type") == "page_reloaded"
               for e in (events if isinstance(events, list) else [])):
            problems.append(f"{label}: page reloaded during the session")
        video = video_problem(dev, folder)
        if video:
            problems.append(f"{label}: {video}")
    return problems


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
        self.recordings = root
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
                cached = load(path)
                if not cached or not isinstance(cached.get("sessions"), list) \
                        or not all(valid_row(r) for r in cached["sessions"]):
                    raise HTTPException(503, "Offline and no cached schedule") from exc
                return {**cached, "cached": True}
            if not all(valid_row(r) for r in data["sessions"]):
                raise HTTPException(502, "Scheduler returned invalid sessions")
            data.update(cached=False, fetchedAt=datetime.now(timezone.utc).isoformat())
            write(path, data)
            return data

    def select(self, selection, labels):
        self.check(selection.get("key"))
        path = self.cache(selection.get("day"))
        rows = (load(path) or {}).get("sessions")
        rows = rows if isinstance(rows, list) else []
        row = next((r for r in rows if isinstance(r, dict) and r.get("version") == selection.get("version")), None)
        if not row or not valid_row(row):
            raise HTTPException(409, "Refresh the schedule")
        ids, expected = selection.get("participants"), selection.get("labels")
        # The control page sends the device label next to each participant; the armed speakers must not
        # have changed since the operator checked them.
        if (not strings(ids) or sorted(ids) != sorted(row["participants"]) or not strings(expected)
                or len(expected) != len(ids) or len(set(expected)) != len(expected)
                or sorted(expected) != sorted(labels)):
            raise HTTPException(409, "Speaker devices changed. Check speaker assignments and armed devices")
        row = {k: v for k, v in row.items() if k != "participantNames"}  # IDs only in session.json
        return {**row, "participants": ids, "devices": dict(zip(expected, ids)), "scheduler": self.root.name}

    def saved(self, meta):
        """Write the take file for review. Returns the reasons why it cannot be completed, if any."""
        row = meta["schedule"]
        end = meta["stopped_at_ms"] or meta["closed_at_ms"]
        sid = meta["session_id"]
        problems = take_problems(meta, self.recordings / sid)
        write(self.root / f"take-{sid}.json", {
            "sessionId": row["sessionId"], "state": "review",
            "incomplete": bool(problems), "problems": problems,
            "body": {"recordingId": sid, "startTime": row["startTime"], "version": row["version"],
                     "durationSeconds": max(0, round((end - meta["started_at_ms"]) / 1000))},
        })
        return problems

    def recheck(self, item):
        """Check a take in review against the recording as it is on disk now: a file may be gone since it
        was saved, or the take file may be from a version that did not check the video."""
        folder = self.recordings / item["body"]["recordingId"]
        try:
            meta = read(folder / "session.json")
        except (OSError, ValueError):
            meta = None
        problems = take_problems(meta, folder) if isinstance(meta, dict) else ["session.json is missing or unreadable"]
        if not problems and item.get("incomplete", True):
            problems = item.get("problems") or ["Recording was saved as incomplete"]
        return {**item, "incomplete": bool(problems), "problems": problems}

    def recover(self, rec_dir: Path):
        """Recreate take files for closed scheduled sessions whose take was never written."""
        for meta_path in sorted(rec_dir.glob("*/session.json")):
            try:
                meta = read(meta_path)
                row = meta.get("schedule")
                if (not isinstance(row, dict) or row.get("scheduler") != self.root.name
                        or not meta.get("closed_at_ms") or not SID.fullmatch(meta.get("session_id", ""))):
                    continue
                if not (self.root / f"take-{meta['session_id']}.json").exists():
                    self.saved(meta)
                    log.warning("Restored schedule result for %s", meta["session_id"])
            except (OSError, ValueError, KeyError, TypeError, AttributeError):
                log.warning("Skipping unreadable session %s", meta_path.parent.name)

    def takes(self):
        for path in sorted(self.root.glob("take-*.json")):
            item = load(path)
            if item is None:
                continue
            if not valid_take(item):
                quarantine(path)
                continue
            yield path, item

    def results(self):
        items = [item for _, item in self.takes()][::-1]  # newest first
        recent = {id(item) for item in [item for item in items if item["state"] == "sent"][:3]}
        return [self.recheck(item) if item["state"] == "review" else item
                for item in items if item["state"] != "sent" or id(item) in recent]

    def queue(self, sid, status):
        if not SID.fullmatch(sid) or status not in ("completed", "retry"):
            raise HTTPException(400, "Invalid result")
        path = self.root / f"take-{sid}.json"
        item = load(path)
        if item is not None and not valid_take(item):
            quarantine(path)
            item = None
        if item is None:
            raise HTTPException(404, "Unknown take")
        if item["state"] != "review":
            raise HTTPException(409, "Cannot submit this result")
        if status == "completed":
            item = self.recheck(item)
            if item["incomplete"]:
                raise HTTPException(409, "Cannot complete this take. " + "; ".join(item["problems"]))
        item["body"]["status"] = status
        item["state"] = "pending"
        write(path, item)
        self.wake.set()

    async def flush(self):
        for path, item in list(self.takes()):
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
    return authorized(request).results()


@router.post("/schedule/results/{sid}/{status}")
async def submit(request: LocalRequest, sid: str, status: str):
    authorized(request).queue(sid, status)
    return {"queued": True}
