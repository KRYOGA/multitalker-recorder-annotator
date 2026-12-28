"""Multi-iPad synchronized recording server.

Run:  python server.py            (HTTPS on :8443, CA-download helper on :8080)
iPads open   https://<laptop-ip>:8443/record
Admin opens  https://<laptop-ip>:8443/control
Afterwards   annotate with github.com/human-ai-lab/multitalker-annotator (its own launcher, not this server)
"""
from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import re
import shutil
import socket
import struct
import subprocess
import time
import urllib.request
from datetime import datetime
from pathlib import Path

import uvicorn
import schedule
from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles

import numpy as np

from ai_bridge.bridge import Bridge
from tools.common import raw_to_wav

ROOT = Path(__file__).parent
STATIC = ROOT / "static"
REC_DIR = ROOT / "recordings"
AI_CONFIG = ROOT / "ai_agents.json"
CERT_DIR = ROOT / "certs"

app = FastAPI()
app.state.schedule = None
app.include_router(schedule.router)

# --- version stamps, so stale pages / a stale server are visible instead of silently misbehaving ---
_build_cache: tuple[float, str] = (0.0, "")


def static_build() -> str:
    """Short hash of everything in static/ (names, sizes, mtimes); cached for 1 s."""
    global _build_cache
    if time.time() - _build_cache[0] < 1.0:
        return _build_cache[1]
    h = hashlib.sha1()
    for f in sorted(STATIC.rglob("*")):
        if f.is_file():
            st = f.stat()
            h.update(f"{f.relative_to(STATIC)}:{st.st_size}:{st.st_mtime_ns}".encode())
    _build_cache = (time.time(), h.hexdigest()[:8])
    return _build_cache[1]


def server_src_hash() -> str:
    return hashlib.sha1(Path(__file__).read_bytes()).hexdigest()[:8]


SERVER_BOOT_HASH = server_src_hash()  # server.py as it was when this process started


def stamped_js(name: str):
    """Serve a page script with its build id baked in, so each page can report which version it runs."""
    text = (STATIC / name).read_text().replace("__BUILD__", static_build())
    return Response(text, media_type="text/javascript", headers={"Cache-Control": "no-cache"})


@app.get("/static/record.js")
def record_js():
    return stamped_js("record.js")


@app.get("/static/control.js")
def control_js():
    return stamped_js("control.js")


app.mount("/static", StaticFiles(directory=STATIC), name="static")


def now_ms() -> float:
    return time.time() * 1000.0


def load_ai_config() -> dict:
    """ai_agents.json, re-read on every use so edits apply without a restart."""
    try:
        return json.loads(AI_CONFIG.read_text())
    except Exception as e:  # noqa: BLE001
        print(f"  ! ai_agents.json: {e}")
        return {"agents": {}}


def ai_agents_public() -> list[dict]:
    import os
    return [{"key": k, "title": a.get("title", k), "ready": bool(os.environ.get(a.get("key_env", ""), ""))}
            for k, a in load_ai_config().get("agents", {}).items()]


# iPad video events after which the file does not cover the whole take
VIDEO_CUT = {"upload_refused", "camera_ended", "camera_closed", "stopped_early", "no_stop_event", "error"}

AI_SCENARIOS = ("none", "room", "laptop", "api")


class Hub:
    def __init__(self) -> None:
        self.devices: dict[str, dict] = {}      # device_id -> info (incl. "ws")
        self.admins: set[WebSocket] = set()
        self.session: dict | None = None       # active session
        self.last_session: str | None = None
        self.rotate = False        # "mics toward the participant" guide for speaker iPads
        self.rotate_epoch = 0      # bumps each time it is switched on, so devices ask again
        self.lock = asyncio.Lock()
        self.bridge: Bridge | None = None   # API bridge of the running session (scenario "api")
        self.ai_agents = ai_agents_public()

    # ---------- state ----------
    def public_devices(self) -> list[dict]:
        out = []
        for did, d in self.devices.items():
            out.append({k: v for k, v in d.items() if k not in ("ws", "assign")} | {"id": did})
        return sorted(out, key=lambda d: d.get("label", ""))

    def state(self) -> dict:
        s = self.session
        sess = None
        if s:
            sess = {
                "id": s["meta"]["session_id"], "name": s["meta"]["name"], "mode": s["meta"]["mode"],
                "state": s["state"], "started_at": s["meta"]["started_at_ms"],
                "finished": sorted(s["finished"]), "members": sorted(s["members"].values()),
                "markers": len(s["meta"]["markers"]), "minutes": s["meta"].get("schedule", {}).get("durationMinutes"),
                "ai": {k: s["meta"]["ai"].get(k) for k in ("scenario", "agent", "provider", "device")},
            }
        b = self.bridge
        return {"type": "state", "server_ms": now_ms(), "devices": self.public_devices(),
                "scheduleEnabled": bool(app.state.schedule), "session": sess, "last_session": self.last_session,
                "rotate": self.rotate, "ai_agents": self.ai_agents,
                "ai_status": b.status if b else None, "build": static_build(), "update": UPDATE if UPDATE["available"] else None, "server_stale": server_src_hash() != SERVER_BOOT_HASH}

    async def to_admins(self, msg: dict) -> None:
        dead = []
        for ws in self.admins:
            try:
                await ws.send_text(json.dumps(msg))
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.admins.discard(ws)

    async def to_device(self, did: str, msg: dict) -> None:
        d = self.devices.get(did)
        if d and d.get("ws"):
            try:
                await d["ws"].send_text(json.dumps(msg))
            except Exception:
                pass

    # ---------- session control ----------
    async def start(self, name: str, mode: str, notes: str, ai: dict | None = None, selection=None) -> str | None:
        async with self.lock:
            if self.session:
                return "A session is already running."
            armed = {did: d for did, d in self.devices.items() if d.get("ws") and d.get("armed")}
            if not armed:
                return "No armed recorders connected."
            labels = [d["label"] for d in armed.values()]
            dup = {l for l in labels if labels.count(l) > 1}
            if dup:
                return f"Duplicate device labels: {', '.join(sorted(dup))}"
            ai = ai or {}
            scenario = ai.get("scenario") if ai.get("scenario") in AI_SCENARIOS else "none"
            ai_devs = [did for did, d in armed.items() if is_ai(d["label"])]
            ai_cfg = load_ai_config()
            agent_cfg = None
            if scenario != "none":
                if not ai_devs:
                    return ("AI agent selected, but no armed AI device. Name an iPad 'ai' (or start "
                            "tools/loopback.py for the laptop scenario).")
                if len(ai_devs) > 1 and scenario != "room":
                    return "More than one AI device is armed; keep exactly one."
                kinds = {armed[did].get("kind", "ipad") for did in ai_devs}
                if scenario == "laptop" and kinds != {"loopback"}:
                    return "Laptop scenario: the AI device must be tools/loopback.py, not an iPad."
                if scenario in ("room", "api") and "loopback" in kinds:
                    return "This scenario needs an iPad named 'ai' (the laptop loopback is connected instead)."
                if scenario == "api":
                    agent_cfg = ai_cfg.get("agents", {}).get(ai.get("provider", ""))
                    if not agent_cfg:
                        return "Choose an AI provider (configured in ai_agents.json)."
                    import os
                    if not os.environ.get(agent_cfg.get("key_env", ""), ""):
                        return (f"No API key: set {agent_cfg.get('key_env')} in the terminal, then restart "
                                "python server.py.")

            booking = None
            if selection is not None:
                if not app.state.schedule or not isinstance(selection, dict):
                    return "Schedule unavailable"
                try:
                    booking = app.state.schedule.select(selection, [l for l in labels if is_speaker(l)])
                except HTTPException as exc:
                    return exc.detail
                name = f"{booking['team']}_{booking['sessionNumber']:02d}_{booking['sessionId']}"
            else:   # scheduled sessions take their participant IDs from the scheduler
                ids = {d["label"]: participant_id(d.get("speaker")) for d in armed.values() if has_participant(d)}
                missing = sorted(label for label, pid in ids.items() if not pid)
                if missing:
                    return f"Set a three-letter participant ID for: {', '.join(missing)}"
                used = list(ids.values())
                same = sorted(label for label, pid in ids.items() if used.count(pid) > 1)
                if same:
                    return f"Participant IDs must differ: {', '.join(f'{label} {ids[label]}' for label in same)}"
                # tools/ look a speaker up by device name or by ID, so one must not mean two devices
                clash = sorted(pid for label, pid in ids.items() if pid != label and pid in labels)
                if clash:
                    return f"Participant ID is also another device's name: {', '.join(clash)}"

            stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
            slug = re.sub(r"[^A-Za-z0-9_-]+", "-", name).strip("-")[:40]
            sid = f"{stamp}_{slug}" if slug else stamp
            sdir = REC_DIR / sid
            sdir.mkdir(parents=True, exist_ok=False)

            meta = {
                "session_id": sid, "name": name, "mode": mode, "notes": notes,
                "started_at_ms": now_ms(), "stopped_at_ms": None,
                "chirp": {"f0": 1000, "f1": 6000, "dur": 0.5},
                "chirps": [], "markers": [], "devices": {},
                "ai": {"scenario": scenario, "agent": str(ai.get("agent", ""))[:120],
                       "provider": ai.get("provider", "") if scenario == "api" else "",
                       "device": armed[ai_devs[0]]["label"] if scenario != "none" and ai_devs else "",
                       "instructions": ai_cfg.get("instructions", "") if scenario == "api" else "",
                       "barge_in": bool(ai_cfg.get("barge_in")) if scenario == "api" else None,
                       "config": {k: v for k, v in (agent_cfg or {}).items() if k != "key_env"}},
            }
            if booking:
                meta["schedule"] = booking
            members, files = {}, {}
            for did, d in armed.items():
                key = d["label"]
                members[did] = key
                # an iPad that was a speaker before still remembers that participant's ID
                speaker = participant_id(d.get("speaker")) if has_participant(d) else ""
                meta["devices"][key] = {
                    "device_id": did, "label": key, "speaker_id": (booking or {}).get("devices", {}).get(key, speaker),
                    "sample_rate": d.get("sample_rate"), "channels": d.get("channels"),
                    "raw_file": f"{key}.f32", "wav_file": f"{key}.wav",
                    "mic": d.get("mic", ""), "clock_rtt_ms": d.get("rtt_ms"),
                    "first_sample_server_ms": None, "frames": None, "user_agent": d.get("ua", ""),
                    "emotions": [], "ui_lang": d.get("lang", ""), "kind": d.get("kind", "ipad"),
                }
                dev = meta["devices"][key]
                if d.get("channel_names"):           # e.g. the laptop loopback: ["ai", "mic"]
                    dev["channel_names"] = d["channel_names"]
                if d.get("chirp_channel") is not None:
                    dev["chirp_channel"] = d["chirp_channel"]
                # "Face video" is on, even if the camera failed or is still opening: without this a lost video
                # would look like an audio-only recording. Pages from before cam_wanted only report `camera`.
                dev["video_expected"] = bool(d.get("cam_wanted")) or d.get("camera") in ("on", "error")
                if dev["video_expected"]:
                    # face video: the file is named once the first chunk says which format it is
                    dev["video"] = {"file": None, "mime": None, "camera": d.get("cam", ""), "complete": False}
                if scenario == "api" and did == ai_devs[0]:
                    # The AI iPad records its mic plus, as one extra channel, exactly what it plays.
                    mic_ch = int(d.get("channels") or 1)
                    dev["channels"] = mic_ch + 1
                    dev["channel_names"] = (["mic"] if mic_ch == 1 else [f"mic{i + 1}" for i in range(mic_ch)]) + ["ai"]
                    dev["chirp_channel"] = 0
                    dev["ai_turns"] = []
                files[did] = open(sdir / f"{key}.f32", "w+b")
            self.session = {"meta": meta, "dir": sdir, "members": members, "files": files,
                            "vfiles": {}, "finished": set(), "state": "recording"}
            if scenario == "api":
                bdid = ai_devs[0]
                self.bridge = Bridge(agent_cfg, meta["ai"]["instructions"], armed[bdid].get("sample_rate") or 48000,
                                     sdir, send_bytes=lambda b, _d=bdid: self.to_device_bytes(_d, b),
                                     send_json=lambda m, _d=bdid: self.to_device(_d, m), save=self._save_meta)
                self.bridge.start()
            self._save_meta()
        for did in members:
            msg = {"type": "start", "sid": sid}
            if scenario == "api" and did == ai_devs[0]:
                msg |= {"ai_bridge": True, "barge_in": bool(meta["ai"]["barge_in"])}
            await self.to_device(did, msg)
        return None

    async def stop(self) -> None:
        s = self.session
        if not s or s["state"] != "recording":
            return
        s["state"] = "stopping"
        s["meta"]["stopped_at_ms"] = now_ms()
        await self.close_bridge()
        self._save_meta()
        for did in s["members"]:
            await self.to_device(did, {"type": "stop", "sid": s["meta"]["session_id"]})

    async def close_bridge(self) -> None:
        b, self.bridge = self.bridge, None
        if b:
            await b.close()
            if self.session:
                self.session["meta"]["ai"].update(b.export())

    async def device_finished(self, did: str, sid: str, frames: int, events: list,
                              emotions: list | None = None, ai_turns: list | None = None,
                              video: dict | None = None) -> None:
        s = self.session
        if not s or sid != s["meta"]["session_id"] or did not in s["members"] or did in s["finished"]:
            return
        key = s["members"][did]
        dev = s["meta"]["devices"][key]
        dev["events"] = events
        if emotions is not None:  # the device's own full list replaces the live-streamed copy
            dev["emotions"] = emotions
        if ai_turns is not None and "ai_turns" in dev:
            dev["ai_turns"] = ai_turns
        if "video" in dev:
            # the iPad sends "finished" only after the server confirmed every video chunk
            # (or refused one: then fewer chunks arrived than it recorded). A count below what arrived is an
            # outdated report (e.g. stored before a page reload), so it cannot show that the rest arrived.
            received = self._close_video(did)
            video = video if isinstance(video, dict) else {}
            if video:
                dev["video"].update({k: video.get(k) for k in (
                    "mime", "chunks", "bytes", "slice_ms", "start_frame", "start_server_ms",
                    "width", "height", "frame_rate", "events")})
            chunks, vevents = video.get("chunks"), video.get("events")
            dev["video"]["complete"] = bool(
                dev["video"]["file"] and isinstance(chunks, int) and 0 < chunks == received
                and not any(isinstance(e, dict) and e.get("type") in VIDEO_CUT
                            for e in (vevents if isinstance(vevents, list) else [])))
        f = s["files"].pop(did)
        f.flush()
        f.close()
        dev["frames"] = frames
        await asyncio.to_thread(raw_to_wav, s["dir"] / dev["raw_file"], s["dir"] / dev["wav_file"],
                                dev["sample_rate"], dev["channels"])
        s["finished"].add(did)
        self._save_meta()
        await self.to_device(did, {"type": "saved", "sid": sid, "file": dev["wav_file"], "frames": frames,
                                   "sr": dev["sample_rate"]})
        if s["finished"] == set(s["members"]):
            await self._close()

    async def force_close(self) -> None:
        """Finalize whatever arrived, even if some devices never reported 'finished'."""
        s = self.session
        if not s:
            return
        for did, f in list(s["files"].items()):
            f.flush()
            f.close()
            dev = s["meta"]["devices"][s["members"][did]]
            dev["incomplete"] = True
            dev["frames"] = await asyncio.to_thread(
                raw_to_wav, s["dir"] / dev["raw_file"], s["dir"] / dev["wav_file"],
                dev["sample_rate"], dev["channels"])
        s["files"].clear()
        for did in list(s["vfiles"]):
            self._close_video(did)
            s["meta"]["devices"][s["members"][did]]["video"]["incomplete"] = True
        await self._close()

    async def _close(self) -> None:
        await self.close_bridge()
        s = self.session
        s["meta"]["closed_at_ms"] = now_ms()
        self._save_meta()
        if "schedule" in s["meta"]:
            try:
                problems = app.state.schedule.saved(s["meta"])
                if problems:
                    await self.to_admins({"type": "error", "text": "Re-record this take. " + "; ".join(problems)})
            except OSError:
                await self.to_admins({"type": "error", "text": "Audio saved. Register result manually in Schedule Manager."})
        self.last_session = s["meta"]["session_id"]
        self.session = None
        await self.to_admins({"type": "info", "text": f"Session saved: recordings/{self.last_session}"})

    def _save_meta(self) -> None:
        s = self.session
        if not s:
            return
        if self.bridge:
            s["meta"]["ai"].update(self.bridge.export())
        (s["dir"] / "session.json").write_text(json.dumps(s["meta"], indent=2, ensure_ascii=False))

    # ---------- audio chunks ----------
    async def to_device_bytes(self, did: str, data: bytes) -> None:
        d = self.devices.get(did)
        if d and d.get("ws"):
            try:
                await d["ws"].send_bytes(data)
            except Exception:
                pass

    def ai_input(self, did: str, hdr: dict, payload: bytes) -> None:
        """Live mic audio from the AI iPad, forwarded to the AI service (not the archival upload)."""
        s, b = self.session, self.bridge
        if b and s and hdr.get("sid") == s["meta"]["session_id"] and s["members"].get(did) == s["meta"]["ai"]["device"]:
            b.feed(np.frombuffer(payload, dtype="<f4"), hdr.get("frame"))

    def write_chunk(self, did: str, hdr: dict, payload: bytes) -> int | None:
        s = self.session
        if not s or hdr["sid"] != s["meta"]["session_id"] or did not in s["files"]:
            return hdr["seq"]  # stale chunk: ack so the client drops it
        dev = s["meta"]["devices"][s["members"][did]]
        if hdr["start"] == 0 and hdr.get("t0_server_ms") is not None:
            dev["first_sample_server_ms"] = hdr["t0_server_ms"]
        f = s["files"][did]
        f.seek(hdr["start"] * hdr["ch"] * 4)
        f.write(payload)
        return hdr["seq"]

    # ---------- face video chunks ----------
    def write_video(self, did: str, sid: str, seq: int, mime: str, data: bytes) -> str:
        """Append one MediaRecorder chunk. The iPad sends them one at a time, in order, and resends one
        whose answer it did not get, so a chunk we already have is confirmed again but not written twice.
        Returns "ok", "stale" (session or device no longer expects video: the iPad drops the chunk)
        or "gap" (a chunk is missing; should not happen)."""
        s = self.session
        if not s or sid != s["meta"]["session_id"] or did not in s["members"] or did in s["finished"]:
            return "stale"
        key = s["members"][did]
        v = s["meta"]["devices"][key].get("video")
        if v is None:
            return "stale"
        st = s["vfiles"].get(did)
        if st is None:
            if seq != 0:
                return "stale" if v["file"] else "gap"   # file closed already, or the first chunk is missing
            ext = ".webm" if "webm" in mime else ".mp4"
            v["file"], v["mime"] = f"{key}{ext}", mime
            st = s["vfiles"][did] = {"f": open(s["dir"] / v["file"], "wb"), "next": 0}
            self._save_meta()
        if seq < st["next"]:
            return "ok"
        if seq > st["next"]:
            return "gap"
        st["f"].write(data)
        st["next"] += 1
        return "ok"

    def _close_video(self, did: str) -> int:
        """Close the device's video file; returns how many chunks were written to it."""
        st = self.session["vfiles"].pop(did, None) if self.session else None
        if not st:
            return 0
        st["f"].close()
        return st["next"]


hub = Hub()

# ---------------- update check ----------------
# Asks GitHub (public API, nothing about you is sent) whether the repo's main branch is ahead of the
# commit this server is running. Only works for a git checkout (git clone), not a downloaded zip.
UPDATE = {"available": False, "behind": 0, "latest": "", "url": "", "checked": 0}


def git_head() -> str:
    try:
        r = subprocess.run(["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True, text=True, timeout=5)
        return r.stdout.strip() if r.returncode == 0 else ""
    except Exception:
        return ""


def _check_update_blocking(repo: str, branch: str) -> None:
    head = git_head()
    if not head:
        return
    req = urllib.request.Request(f"https://api.github.com/repos/{repo}/compare/{head}...{branch}",
                                 headers={"Accept": "application/vnd.github+json", "User-Agent": "recorder-update-check"})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            j = json.load(r)
    except Exception:
        return  # offline, rate-limited, or this commit isn't on GitHub (local-only work): stay quiet
    behind = j.get("ahead_by", 0) if j.get("status") in ("ahead", "diverged") else 0
    was = UPDATE["available"]
    UPDATE.update(available=behind > 0, behind=behind, checked=now_ms(),
                  latest=((j.get("commits") or [{}])[-1].get("commit", {}).get("message", "") or "").split("\n")[0],
                  url=f"https://github.com/{repo}")
    if behind > 0 and not was:
        print(f"\n  ⬆ Update available: {behind} new commit{'s' if behind != 1 else ''} on {UPDATE['url']}"
              f"\n    \"{UPDATE['latest']}\"\n    Update with:  git pull   then restart this server.\n")


async def update_checker(repo: str, branch: str) -> None:
    while True:
        await asyncio.to_thread(_check_update_blocking, repo, branch)
        await asyncio.sleep(6 * 3600)


def clean_label(s) -> str:
    """Device names are free text but end up in file names, so keep them filesystem-safe."""
    label = re.sub(r"[^A-Za-z0-9_-]+", "", str(s or ""))[:24]
    low = label.lower()
    # "Center", "LAV" and "AI" mean the special devices; "Ai" stays a person's name (roleLabel in static/participant.js)
    return low if low in ("center", "lav") or (label.startswith("AI") and is_ai(low)) else label


def participant_id(s) -> str:
    """The three-letter participant ID in capitals, or "" if it is missing or malformed."""
    s = str(s or "").strip()
    return s.upper() if re.fullmatch(r"[A-Za-z]{3}", s) else ""


def is_ai(label) -> bool:
    """'ai', 'ai2', 'ai-gemini', ... are AI-agent tracks, not people."""
    return bool(re.fullmatch(r"ai([-_0-9][A-Za-z0-9_-]*)?", str(label or "")))


def is_speaker(label) -> bool:
    return bool(label) and label not in ("center", "lav") and not is_ai(label)


def has_participant(d: dict) -> bool:
    """A device that records one person. tools/loopback.py never does, whatever its name."""
    return is_speaker(d.get("label")) and d.get("kind") != "loopback"


# ---------------- HTTP routes ----------------
@app.middleware("http")
async def no_cache(request, call_next):
    # Safari caches scripts aggressively; always revalidate so iPads pick up updates.
    resp = await call_next(request)
    resp.headers["Cache-Control"] = "no-store" if request.url.path.startswith("/schedule/") else "no-cache"
    return resp


@app.get("/take/{sid}/{name}")
async def take(sid: str, name: str):
    """Serve a finished take so the iPad can play back what the server actually saved (supports Range)."""
    if not re.fullmatch(r"[A-Za-z0-9_-]+", sid) or not re.fullmatch(r"[A-Za-z0-9_-]+\.wav", name):
        raise HTTPException(404)
    f = REC_DIR / sid / name
    if not f.is_file():
        raise HTTPException(404)
    return FileResponse(f, media_type="audio/wav")


@app.post("/video/{sid}/{did}/{seq}")
async def video_chunk(sid: str, did: str, seq: int, request: Request, mime: str = ""):
    """One face-video chunk from an iPad (raw MediaRecorder bytes in the body)."""
    data = await request.body()
    r = hub.write_video(did, sid, seq, mime, data)
    if r == "gap":
        raise HTTPException(409, "chunk out of order")
    return {"ok": True, "stale": r == "stale"}


@app.post("/api/mictest")
async def mictest_log(request: Request):
    """Lines from static/mictest.html, appended to recordings/mictest.log so a test on an iPad can be read here."""
    body = (await request.body())[:4000].decode("utf-8", "replace")
    REC_DIR.mkdir(parents=True, exist_ok=True)
    with open(REC_DIR / "mictest.log", "a", encoding="utf-8") as f:
        f.write(f"{datetime.now().isoformat(timespec='seconds')} {request.client.host if request.client else '?'} {body.strip()}\n")
    return {"ok": True}


@app.get("/")
def index():
    return FileResponse(STATIC / "index.html")


@app.get("/record")
def record_page():
    return FileResponse(STATIC / "record.html")


@app.get("/control")
def control_page():
    return FileResponse(STATIC / "control.html")


# ---------------- WebSocket ----------------
@app.websocket("/ws")
async def ws_endpoint(ws: WebSocket):
    await ws.accept()
    role, did = None, None
    try:
        while True:
            msg = await ws.receive()
            if msg["type"] == "websocket.disconnect":
                break
            if msg.get("bytes") is not None:
                if role == "device":
                    data = msg["bytes"]
                    (hlen,) = struct.unpack_from("<I", data, 0)
                    hdr = json.loads(data[4:4 + hlen])
                    if hdr.get("kind") == "ai_in":
                        hub.ai_input(did, hdr, data[4 + hlen:])
                        continue
                    seq = hub.write_chunk(did, hdr, data[4 + hlen:])
                    await ws.send_text(json.dumps({"type": "ack", "seq": seq}))
                continue
            m = json.loads(msg["text"])
            t = m.get("type")

            if t == "ping":
                await ws.send_text(json.dumps({"type": "pong", "t0": m["t0"], "ts": now_ms()}))
            elif t == "hello":
                role = m["role"]
                if role == "admin":
                    hub.admins.add(ws)
                    await ws.send_text(json.dumps(hub.state()))
                else:
                    did = m["id"]
                    old = hub.devices.get(did, {})
                    pending = old.pop("assign", None)   # set by the admin while this device was offline
                    m |= pending or {}
                    m["label"] = clean_label(m.get("label")) or "device"
                    await ws.send_text(json.dumps({"type": "rotate", "on": hub.rotate, "epoch": hub.rotate_epoch}))
                    hub.devices[did] = old | {k: v for k, v in m.items() if k not in ("type", "role", "id")} \
                        | {"ws": ws, "online": True}
                    if pending:
                        await ws.send_text(json.dumps({"type": "assign", **pending}))
                    s = hub.session
                    # Reconnect during a session: tell the device which session is live.
                    if s and did in s["members"] and did not in s["finished"]:
                        await ws.send_text(json.dumps({"type": "resume", "sid": s["meta"]["session_id"],
                                                       "state": s["state"]}))
            elif t == "status" and role == "device":
                if "label" in m:
                    m["label"] = clean_label(m["label"]) or "device"
                hub.devices.setdefault(did, {}).update({k: v for k, v in m.items() if k != "type"})
            elif t == "finished" and role == "device":
                await hub.device_finished(did, m.get("sid"), m["frames"], m.get("events", []),
                                          m.get("emotions"), m.get("ai_turns"), m.get("video"))
            elif t == "ai_turn" and role == "device":
                # live copy of when the AI iPad played each AI turn (frames of its own recording)
                s = hub.session
                if s and did in s["members"] and m.get("sid") == s["meta"]["session_id"]:
                    dev = s["meta"]["devices"][s["members"][did]]
                    if "ai_turns" in dev:
                        dev["ai_turns"].append({k: m.get(k) for k in ("turn", "start_frame", "end_frame")})
                        hub._save_meta()
            elif t == "emotion" and role == "device":
                # live copy, so labels survive if the iPad page dies before it reports "finished"
                s = hub.session
                if s and did in s["members"] and m.get("sid") == s["meta"]["session_id"]:
                    dev = s["meta"]["devices"][s["members"][did]]
                    dev.setdefault("emotions", []).append(
                        {k: m.get(k) for k in ("frame", "server_ms", "emotion")})
                    hub._save_meta()
            elif role == "admin":
                if t == "start":
                    err = await hub.start(m.get("name", ""), m.get("mode", "B"), m.get("notes", ""), m.get("ai"), m.get("selection"))
                    if err:
                        await ws.send_text(json.dumps({"type": "error", "text": err}))
                elif t == "stop":
                    await hub.stop()
                elif t == "force_close":
                    await hub.force_close()
                elif t in ("chirp", "marker") and hub.session:
                    # admin sends its own clock estimate of when the event happened
                    ev = {"server_ms": m.get("server_ms") or now_ms(), "label": m.get("label", "")}
                    key = "chirps" if t == "chirp" else "markers"
                    hub.session["meta"][key].append(ev)
                    hub._save_meta()
                elif t == "ai_interrupt" and hub.bridge:
                    await hub.bridge.interrupt()
                elif t == "ai_mute" and hub.bridge:
                    hub.bridge.set_muted(bool(m.get("on")))
                elif t == "ai_agents":
                    hub.ai_agents = ai_agents_public()   # re-read ai_agents.json + API keys
                elif t == "identify":
                    await hub.to_device(m["id"], {"type": "identify"})
                elif t == "remove":
                    d = hub.devices.get(m.get("id"))
                    s = hub.session
                    if not d:
                        pass
                    elif d.get("ws"):
                        await ws.send_text(json.dumps({"type": "error", "text": "Device is online; only offline devices can be removed."}))
                    elif s and m["id"] in s["members"] and m["id"] not in s["finished"]:
                        await ws.send_text(json.dumps({"type": "error", "text": "Device is part of the running session; finish or force-save first."}))
                    else:
                        del hub.devices[m["id"]]
                elif t == "view":
                    await hub.to_device(m["id"], {"type": "view", "participant": bool(m.get("participant"))})
                elif t == "lang":
                    await hub.to_device(m["id"], {"type": "lang", "lang": "en" if m.get("lang") == "en" else "ja"})
                elif t == "lang_all":
                    for vid, vd in list(hub.devices.items()):
                        if vd.get("ws") and is_speaker(vd.get("label")):
                            await hub.to_device(vid, {"type": "lang", "lang": "en" if m.get("lang") == "en" else "ja"})
                elif t == "disarm":
                    await hub.to_device(m["id"], {"type": "disarm"})
                elif t == "disarm_all":
                    for vid, vd in list(hub.devices.items()):
                        if vd.get("ws") and is_speaker(vd.get("label")):
                            await hub.to_device(vid, {"type": "disarm"})
                elif t == "rotate_all":
                    on = bool(m.get("on"))
                    if on and not hub.rotate:
                        hub.rotate_epoch += 1
                    hub.rotate = on
                    for vid, vd in list(hub.devices.items()):
                        if vd.get("ws"):
                            await hub.to_device(vid, {"type": "rotate", "on": on, "epoch": hub.rotate_epoch})
                elif t == "view_all":
                    for vid, vd in list(hub.devices.items()):
                        if vd.get("ws") and is_speaker(vd.get("label")):
                            await hub.to_device(vid, {"type": "view", "participant": bool(m.get("participant"))})
                elif t == "assign" and m.get("id") in hub.devices:
                    upd = {k: m[k] for k in ("label", "speaker") if k in m}
                    if "label" in upd:
                        upd["label"] = clean_label(upd["label"]) or "device"
                    d, s = hub.devices[m["id"]], hub.session
                    if s and s["state"] == "recording" and m["id"] in s["members"]:
                        # session.json keeps the name and ID from the start; the iPad ignores changes too
                        await ws.send_text(json.dumps({"type": "error", "text": "Device is recording; change its name or participant ID after the session."}))
                        continue
                    d.update(upd)
                    if d.get("ws"):
                        await hub.to_device(m["id"], {"type": "assign", **upd})
                    else:
                        d["assign"] = d.get("assign", {}) | upd   # delivered when it reconnects
    except WebSocketDisconnect:
        pass
    finally:
        hub.admins.discard(ws)
        if did and hub.devices.get(did, {}).get("ws") is ws:
            hub.devices[did]["ws"] = None
            hub.devices[did]["online"] = False


async def state_pusher():
    while True:
        await asyncio.sleep(0.25)
        if hub.admins:
            await hub.to_admins(hub.state())


@app.on_event("startup")
async def _startup():
    app.state.schedule = schedule.configure(REC_DIR)
    if app.state.schedule:
        # a crash between saving session.json and writing the take file must not lose the result
        await asyncio.to_thread(app.state.schedule.recover, REC_DIR)
        app.state.sync_task = asyncio.create_task(app.state.schedule.worker())
    asyncio.create_task(state_pusher())
    if not ARGS.no_update_check:
        asyncio.create_task(update_checker(ARGS.repo, ARGS.branch))


# ---------------- CA helper (plain HTTP) ----------------
ca_app = FastAPI()


def ca_root_pem() -> Path | None:
    if shutil.which("mkcert"):
        root = subprocess.run(["mkcert", "-CAROOT"], capture_output=True, text=True).stdout.strip()
        p = Path(root) / "rootCA.pem"
        if p.exists():
            return p
    return None


@ca_app.get("/")
def ca_index():
    return HTMLResponse(
        "<meta name=viewport content='width=device-width'>"
        "<h2>Step 1: install the certificate</h2>"
        "<p><a href='/rootCA.pem' style='font-size:1.4em'>Download rootCA.pem</a></p>"
        "<p>Then: Settings → General → VPN &amp; Device Management → install the profile.<br>"
        "Then: Settings → General → About → Certificate Trust Settings → enable full trust.</p>"
        "<h2>Step 2</h2><p><a href='/go' style='font-size:1.4em'>Open the recorder (HTTPS)</a></p>")


@ca_app.get("/rootCA.pem")
def ca_file():
    p = ca_root_pem()
    if not p:
        return HTMLResponse("mkcert not installed on the server", status_code=404)
    return FileResponse(p, media_type="application/x-x509-ca-cert", filename="rootCA.pem")


@ca_app.get("/go")
def ca_go():
    return RedirectResponse(f"https://{lan_ip()}:{ARGS.port}/")


def lan_ip() -> str:
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))
        return s.getsockname()[0]
    except Exception:
        return "127.0.0.1"
    finally:
        s.close()


async def main():
    global REC_DIR
    REC_DIR = ARGS.out
    REC_DIR.mkdir(parents=True, exist_ok=True)
    cert, key = CERT_DIR / "cert.pem", CERT_DIR / "key.pem"
    if not cert.exists():
        raise SystemExit("No certs/cert.pem — run ./make_cert.sh first.")
    ip = lan_ip()
    print(f"\n  Recorders : https://{ip}:{ARGS.port}/record")
    print(f"  Control   : https://{ip}:{ARGS.port}/control")
    print(f"  Cert setup: http://{ip}:{ARGS.http_port}/   (first time on each device)\n")
    servers = [
        uvicorn.Server(uvicorn.Config(app, host="0.0.0.0", port=ARGS.port, ssl_certfile=str(cert),
                                      ssl_keyfile=str(key), log_level="warning", ws_max_size=64 * 2**20)),
        uvicorn.Server(uvicorn.Config(ca_app, host="0.0.0.0", port=ARGS.http_port, log_level="warning")),
    ]
    await asyncio.gather(*(s.serve() for s in servers))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8443)
    ap.add_argument("--http-port", type=int, default=8080)
    ap.add_argument("--out", type=Path, default=REC_DIR, help="folder for recordings")
    ap.add_argument("--repo", default="naadimpra/ipad-multitalker-recorder", help="GitHub owner/name to check for updates")
    ap.add_argument("--branch", default="main")
    ap.add_argument("--no-update-check", action="store_true", help="never contact GitHub")
    ARGS = ap.parse_args()
    asyncio.run(main())
