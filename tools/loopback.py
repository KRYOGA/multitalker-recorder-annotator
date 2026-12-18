"""Record an AI agent running on this laptop (ChatGPT / Gemini / any web page or app) as the device "ai".

    .venv/bin/python -m tools.loopback --check     # once: tests your audio setup and tells you what is wrong
    .venv/bin/python -m tools.loopback             # every session: leave it running

It joins the running server like a recorder iPad and starts and stops with every session. It records the
agent's sound digitally (no room noise) plus the laptop's microphone, which hears the sync chirp.

Setup (macOS, once): README -> "AI agent in the conversation" -> Laptop. If you run this on another
computer than the server, add:  --server wss://<server-ip>:8443/ws
"""
from __future__ import annotations

import argparse
import asyncio
import json
import math
import ssl
import struct
import time
import uuid
from pathlib import Path

import numpy as np

STATE_FILE = Path(__file__).with_name(".loopback_id")


def perf_ms() -> float:
    """This computer's own monotonic clock. Never compared with the server's clock directly."""
    return time.perf_counter() * 1000.0


class Clock:
    """Offset between the server's clock and this computer's, so this can run on any machine on the
    network. Same idea as static/clock.js: ping the server and keep the lowest-round-trip sample."""

    def __init__(self) -> None:
        self.samples: list[tuple[float, float]] = []   # (rtt, offset)
        self.offset: float | None = None                # server_ms - perf_ms
        self.rtt: float | None = None

    def reset(self) -> None:
        self.samples.clear()
        self.offset = self.rtt = None

    def on_pong(self, m: dict) -> None:
        t1 = perf_ms()
        rtt = t1 - m["t0"]
        self.samples = (self.samples + [(rtt, m["ts"] - (m["t0"] + t1) / 2)])[-30:]
        self.rtt, self.offset = min(self.samples)

    def to_server(self, perf: float) -> float | None:
        return None if self.offset is None else perf + self.offset


SETUP_HELP = """
No audio device found for the AI. One-time setup on a Mac (about 5 minutes):
  1. Install BlackHole 2ch:  brew install blackhole-2ch   (then restart the Mac)
  2. Open "Audio MIDI Setup" (Spotlight). Click + at the bottom left:
       - "Create Multi-Output Device": tick your speakers and BlackHole 2ch.
         Then select it as the Mac's sound output (menu bar volume icon).
       - "Create Aggregate Device": tick BlackHole 2ch and your MacBook microphone
         (tick "Drift Correction" next to the microphone). Name it "AI Capture".
  3. Run this again.
"""


def find_device() -> str:
    """The Aggregate Device with BlackHole + microphone, found by name."""
    import sounddevice as sd
    cands = [d["name"] for d in sd.query_devices()
             if d["max_input_channels"] >= 3 and "aggregate" in d["name"].lower() or
             d["max_input_channels"] >= 3 and "ai capture" in d["name"].lower()]
    cands = list(dict.fromkeys(cands))
    if len(cands) == 1:
        return cands[0]
    if not cands:
        raise SystemExit(SETUP_HELP)
    raise SystemExit("Several aggregate devices found. Pick one with --device:\n  " + "\n  ".join(repr(c) for c in cands))


def check(args) -> None:
    """Listen for 4 seconds and say whether the AI channel and the microphone are working."""
    import sounddevice as sd
    info = sd.query_devices(args.device, "input")
    ai_ch, mic_ch = chans(args.ai_ch), chans(args.mic_ch) if args.mic_ch else []
    need = max(ai_ch + mic_ch) + 1
    if need > info["max_input_channels"]:
        raise SystemExit(f"{info['name']!r} has only {info['max_input_channels']} input channels. "
                         "It should contain BlackHole 2ch (channels 1-2) and the microphone (channel 3).")
    acc = {"ai": [], "mic": []}

    def cb(indata, frames, t, status):
        acc["ai"].append(float(np.mean(indata[:, ai_ch] ** 2)))
        if mic_ch:
            acc["mic"].append(float(np.mean(indata[:, mic_ch] ** 2)))

    print(f"Using {info['name']!r}. Now PLAY something in the AI's browser tab (or any video) for 4 seconds…")
    with sd.InputStream(device=args.device, channels=need, samplerate=int(info["default_samplerate"]),
                        dtype="float32", callback=cb):
        time.sleep(4)
    db = lambda v: 10 * math.log10(max(v, default=0) + 1e-12)
    ok = True
    ai = db(acc["ai"])
    if ai > -60:
        print(f"  ✓ AI sound:   {ai:.0f} dB — heard")
    else:
        ok = False
        print(f"  ✗ AI sound:   silent. Is the Multi-Output Device (speakers + BlackHole) selected as the Mac's "
              "sound output, and is something playing?")
    if mic_ch:
        m = db(acc["mic"])
        if m > -80:
            print(f"  ✓ Microphone: {m:.0f} dB — heard")
        else:
            ok = False
            print("  ✗ Microphone: silent. Is the microphone in the Aggregate Device, as input 3? "
                  "Does Terminal have microphone permission (System Settings → Privacy → Microphone)?")
    print("\nAll good. Start it for real with:  .venv/bin/python -m tools.loopback" if ok
          else "\nFix the ✗ above and run --check again.")


def list_devices() -> None:
    import sounddevice as sd
    for i, d in enumerate(sd.query_devices()):
        if d["max_input_channels"] > 0:
            print(f"  [{i}] {d['name']!r}  inputs={d['max_input_channels']}  rate={d['default_samplerate']:.0f}")


def chans(s: str) -> list[int]:
    return [int(x) - 1 for x in s.split(",") if x.strip()]


class Loopback:
    def __init__(self, args) -> None:
        import sounddevice as sd
        self.sd = sd
        self.args = args
        info = sd.query_devices(args.device, "input")
        self.dev_name = info["name"]
        self.rate = int(args.rate or info["default_samplerate"])
        self.ai_ch = chans(args.ai_ch)
        self.mic_ch = chans(args.mic_ch) if args.mic_ch else []
        need = max(self.ai_ch + self.mic_ch) + 1
        if need > info["max_input_channels"]:
            raise SystemExit(f"{self.dev_name!r} has {info['max_input_channels']} input channels; "
                             f"you asked for channel {need}. Run with --list.")
        self.in_ch = need
        self.ch = 2 if self.mic_ch else 1
        self.id = STATE_FILE.read_text().strip() if STATE_FILE.exists() else f"loopback-{uuid.uuid4().hex[:8]}"
        STATE_FILE.write_text(self.id)
        self.loop: asyncio.AbstractEventLoop | None = None
        self.blocks: asyncio.Queue = asyncio.Queue()
        self.ws = None
        self.rec: dict | None = None
        self.queue: dict[int, bytes] = {}
        self.seq = 0
        self.level = [-120.0, -120.0]   # ai, mic (dBFS rms over the last status period)
        self.peak = -120.0
        self.problem = ""
        self.clock = Clock()

    # ---------- audio (sounddevice thread -> asyncio) ----------
    def _callback(self, indata, frames, time_info, status) -> None:
        if status:
            self.problem = str(status)
        ai = indata[:, self.ai_ch].mean(axis=1)
        cols = [ai] + ([indata[:, self.mic_ch].mean(axis=1)] if self.mic_ch else [])
        block = np.stack(cols, axis=1).astype(np.float32)
        t_first = perf_ms() - frames / self.rate * 1000 - (self.stream.latency or 0) * 1000
        self.loop.call_soon_threadsafe(self.blocks.put_nowait, (block, t_first))

    # ---------- websocket ----------
    def describe(self) -> dict:
        return {"label": self.args.label, "speaker": "", "armed": True, "sample_rate": self.rate,
                "channels": self.ch, "mic": self.dev_name, "ua": "tools/loopback.py", "kind": "loopback",
                "channel_names": ["ai", "mic"] if self.mic_ch else ["ai"],
                "chirp_channel": 1 if self.mic_ch else None, "build": ""}

    async def send(self, obj) -> None:
        if self.ws is None:
            return
        try:
            await self.ws.send(obj if isinstance(obj, bytes) else json.dumps(obj))
        except Exception:
            pass

    async def run(self) -> None:
        self.loop = asyncio.get_running_loop()
        self.stream = self.sd.InputStream(device=self.args.device, channels=self.in_ch, samplerate=self.rate,
                                          dtype="float32", blocksize=2048, callback=self._callback)
        self.stream.start()
        print(f"Capturing {self.dev_name!r} at {self.rate} Hz: AI = input {self.args.ai_ch}"
              + (f", mic = input {self.args.mic_ch}" if self.mic_ch else " (no mic: alignment uses timestamps only)"))
        await asyncio.gather(self._audio(), self._connection(), self._status())

    async def _connection(self) -> None:
        from websockets.asyncio.client import connect
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE   # our own server on this laptop, mkcert certificate
        tls = {"ssl": ctx} if self.args.server.startswith("wss:") else {}
        warned = False
        while True:
            try:
                async with connect(self.args.server, max_size=None, **tls) as ws:
                    warned = False
                    self.ws = ws
                    self.clock.reset()   # a reconnect may mean a restarted server with a different clock
                    await self.send({"type": "hello", "role": "device", "id": self.id, **self.describe()})
                    for i in range(5):
                        self.loop.call_later(i * 0.15, lambda: asyncio.ensure_future(self._ping()))
                    print(f"Connected to {self.args.server} as '{self.args.label}'")
                    for buf in list(self.queue.values()):
                        await self.send(buf)
                    await self._check_finished()
                    async for raw in ws:
                        if isinstance(raw, str):
                            await self._handle(json.loads(raw))
            except Exception as e:  # noqa: BLE001
                if self.ws is not None:
                    print(f"Disconnected ({type(e).__name__}); retrying…")
                elif not warned:
                    print(f"Cannot reach {self.args.server} ({type(e).__name__}: {e}). Is server.py running? Retrying…")
                    warned = True
            self.ws = None
            await asyncio.sleep(1)

    async def _ping(self) -> None:
        await self.send({"type": "ping", "t0": perf_ms()})

    async def _handle(self, m: dict) -> None:
        t = m.get("type")
        if t == "pong":
            self.clock.on_pong(m)
        elif t == "ack":
            self.queue.pop(m.get("seq"), None)
            await self._check_finished()
        elif t == "start":
            self.rec = {"sid": m["sid"], "sent": 0, "pend": [], "pend_frames": 0, "t0": None,
                        "stopped": False, "finished": False}
            print(f"● Recording session {m['sid']}"
                  + ("" if self.clock.offset is not None else "  (clock not synced yet — timestamps will be missing)"))
        elif t == "stop" and self.rec and self.rec["sid"] == m.get("sid"):
            await self._stop()
        elif t == "resume" and self.rec and self.rec["sid"] == m.get("sid"):
            if m.get("state") == "stopping" and not self.rec["stopped"]:
                await self._stop()
        elif t == "assign" and m.get("label"):
            self.args.label = m["label"]
        elif t == "saved":
            print(f"✓ Saved {m.get('file')} ({m.get('frames', 0) / self.rate:.1f} s)")

    async def _stop(self) -> None:
        self.rec["stopped"] = True
        await self._flush()
        await self._check_finished()

    async def _check_finished(self) -> None:
        r = self.rec
        if not r or not r["stopped"] or r["finished"] or self.queue or self.ws is None:
            return
        await self.send({"type": "finished", "sid": r["sid"], "frames": r["sent"], "events": []})
        r["finished"] = True

    async def _audio(self) -> None:
        acc_ai, acc_mic, n = 0.0, 0.0, 0
        while True:
            block, t_first = await self.blocks.get()
            acc_ai += float(np.mean(block[:, 0] ** 2))
            if self.ch > 1:
                acc_mic += float(np.mean(block[:, 1] ** 2))
            self.peak = max(self.peak, 20 * math.log10(float(np.abs(block).max()) + 1e-12))
            n += 1
            if n >= 5:
                self.level = [10 * math.log10(acc_ai / n + 1e-12), 10 * math.log10(acc_mic / n + 1e-12)]
                acc_ai, acc_mic, n = 0.0, 0.0, 0
            r = self.rec
            if r and not r["stopped"]:
                if r["sent"] == 0 and r["pend_frames"] == 0:
                    r["t0"] = t_first
                r["pend"].append(block)
                r["pend_frames"] += len(block)
                if r["pend_frames"] >= self.rate:
                    await self._flush()

    async def _flush(self) -> None:
        r = self.rec
        if not r or not r["pend_frames"]:
            return
        pcm = np.concatenate(r["pend"]).astype("<f4")
        hdr = {"sid": r["sid"], "seq": self.seq, "start": r["sent"], "frames": len(pcm), "ch": self.ch}
        if r["sent"] == 0:
            hdr["t0_server_ms"] = self.clock.to_server(r["t0"])
        hb = json.dumps(hdr).encode()
        buf = struct.pack("<I", len(hb)) + hb + pcm.tobytes()
        self.queue[self.seq] = buf
        self.seq += 1
        r["sent"] += len(pcm)
        r["pend"], r["pend_frames"] = [], 0
        await self.send(buf)

    async def _status(self) -> None:
        n = 0
        while True:
            await asyncio.sleep(0.25)
            n += 1
            if n % 8 == 0:
                await self._ping()
            r = self.rec
            recording = bool(r and not r["stopped"])
            backlog = sum(len(b) for b in self.queue.values()) / (4 * self.ch * self.rate)
            # The meter shows the mic (it must hear the chirp); "AI speaking" shows the loopback channel.
            lvl = self.level[1] if self.ch > 1 else self.level[0]
            await self.send({"type": "status", **self.describe(), "ctx": "running", "hidden": False,
                             "level_db": lvl, "peak_db": self.peak, "rtt_ms": self.clock.rtt, "offset_ms": self.clock.offset,
                             "backlog_s": backlog, "quiet": False, "recording": recording,
                             "sid": r["sid"] if r else None, "problem": self.problem,
                             "ai_speaking": recording and self.level[0] > -50})
            self.peak = -120.0


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--check", action="store_true", help="test the audio setup (4 s) and explain what is wrong")
    ap.add_argument("--list", action="store_true", help="list audio inputs and exit")
    ap.add_argument("--device", help="input device name or index (default: the Aggregate Device, found by name)")
    ap.add_argument("--ai-ch", default="1,2", help="1-based input channels carrying the AI's sound (mixed to mono)")
    ap.add_argument("--mic-ch", default="3", help="1-based input channel of the microphone that hears the chirp")
    ap.add_argument("--no-mic", action="store_true", help="no microphone channel (alignment then uses timestamps only)")
    ap.add_argument("--rate", type=int, default=0, help="sample rate (default: the device's)")
    ap.add_argument("--label", default="ai", help="device name (default: ai)")
    ap.add_argument("--server", default="wss://127.0.0.1:8443/ws",
                    help="wss://<server-ip>:8443/ws. Works from any computer on the same Wi-Fi; its clock is "
                         "synced to the server's automatically")
    args = ap.parse_args()
    if args.list:
        list_devices()
        return
    if args.no_mic:
        args.mic_ch = ""
    if args.device is None:
        args.device = find_device()
    elif args.device.isdigit():
        args.device = int(args.device)
    if args.check:
        check(args)
        return
    try:
        asyncio.run(Loopback(args).run())
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()
