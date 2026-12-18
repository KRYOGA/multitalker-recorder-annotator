"""Put each iPad's face video on the aligned timeline. tools.align runs this when a session has video.

    python -m tools.video recordings/<session> [--render]     (after python -m tools.align)

For every device with a video (session.json devices.<key>.video), the video's own sound (the iPad's mic,
recorded with the picture) is searched for the start and end chirp, as tools.align does for the WAVs. That
gives, per video,

    aligned_time = offset_s + rate * video_time          (seconds; video_time = the video's own timestamps)

written to aligned/video.json. Without an end chirp, the device's audio drift is used; without any chirp, the
position the iPad logged when the video started (start_frame, accurate to tens of milliseconds).

--render also writes aligned/<key>.mp4: H.264, constant frame rate, starting at aligned t=0 and as long as the
aligned WAVs, with aligned/<key>.wav as its sound, so any player shows it in sync. Before the video starts, its
first frame is repeated. Needs ffmpeg (brew install ffmpeg).
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import tempfile
from pathlib import Path

from tools.common import load_session

SR = 16000   # the chirp sweeps 1-6 kHz, so 16 kHz is enough to find it; 1 h of mono is ~115 MB


def _probe(path: Path) -> dict:
    r = subprocess.run(["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)],
                       capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError(r.stderr.strip() or "ffprobe failed")
    return json.loads(r.stdout)


def _extract_audio(path: Path, out: Path) -> None:
    r = subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(path), "-vn", "-ac", "1", "-ar", str(SR),
                        "-c:a", "pcm_s16le", str(out)], capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError(r.stderr.strip() or "ffmpeg failed")


def _h264_encoder() -> list[str]:
    enc = subprocess.run(["ffmpeg", "-v", "error", "-hide_banner", "-encoders"], capture_output=True, text=True).stdout
    if "libx264" in enc:
        return ["-c:v", "libx264", "-preset", "veryfast", "-crf", "23"]
    if "h264_videotoolbox" in enc:          # macOS hardware encoder
        return ["-c:v", "h264_videotoolbox", "-b:v", "3M"]
    return ["-c:v", "mpeg4", "-q:v", "4"]


def align_videos(sdir: Path, meta: dict, alignment: dict, render: bool = False,
                 warnings: list[str] | None = None, tol: float = 3.0, search: float = 30.0,
                 min_conf: float = 0.08) -> dict:
    """Write aligned/video.json (and with render, aligned/<key>.mp4). Returns the per-device mapping."""
    from tools.align import find_chirp   # here, not at the top: tools.align imports this module
    warnings = warnings if warnings is not None else []
    vids = {k: d["video"] for k, d in meta["devices"].items() if (d.get("video") or {}).get("file")}
    if not vids:
        return {}
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        warnings.append("face video found but ffmpeg is not installed (brew install ffmpeg): videos not aligned")
        return {}
    out_dir = sdir / "aligned"
    sr_out = alignment["sample_rate"]
    ref = alignment["reference"]
    det, plan = alignment["detections"], alignment["plan"]
    length_s = alignment["length_s"]
    ref_start = alignment["start_chirp_at_s"]           # start chirp on the aligned timeline
    rd = det[ref]
    ref_end = ref_start + (rd["end"] - rd["start"]) / rd["sr"] if rd.get("end") is not None and rd.get("start") is not None else None
    t_lo = alignment.get("origin_samples")
    if t_lo is None:                                    # alignment.json from before origin_samples was written
        t_lo = rd["start"] / rd["sr"] * sr_out - ref_start * sr_out

    result = {}
    print("\nFace video:")
    for key, v in sorted(vids.items()):
        src = sdir / v["file"]
        if not src.exists():
            warnings.append(f"{key}: video {v['file']} listed in session.json but missing")
            continue
        if v.get("incomplete") or not v.get("complete", True):
            warnings.append(f"{key}: video upload did not finish (session force-saved?); the end may be missing")
        try:
            info = _probe(src)
        except RuntimeError as e:
            warnings.append(f"{key}: cannot read {v['file']} ({e})")
            continue
        streams = info.get("streams", [])
        a_st = next((s for s in streams if s.get("codec_type") == "audio"), None)
        v_st = next((s for s in streams if s.get("codec_type") == "video"), None)
        if v_st is None:
            warnings.append(f"{key}: {v['file']} has no picture")
            continue
        dur = float(info.get("format", {}).get("duration") or 0)
        d, p = det.get(key), plan.get(key)
        dev_sr = meta["devices"][key].get("sample_rate") or sr_out
        # ref seconds per second of this iPad's clock (its audio drift), used when the video has no end chirp
        dev_rate = dev_sr / p["rate"] if p else 1.0
        sf_ = v.get("start_frame")
        found = {}
        if alignment.get("clock_only"):
            pass   # no chirp defines the timeline: chirps found in the video would not match it
        elif a_st is not None:
            a0 = float(a_st.get("start_time") or 0)     # video time of the extracted audio's first sample
            with tempfile.TemporaryDirectory() as td:
                wav = Path(td) / "a.wav"
                try:
                    _extract_audio(src, wav)
                except RuntimeError as e:
                    warnings.append(f"{key}: cannot extract the video's sound ({e})")
                    wav = None
                for which in ("start", "end") if wav else ():
                    pos_dev = d.get(which) if d else None
                    if pos_dev is not None and sf_ is not None:   # expected: where the WAV had it, minus where video began
                        exp = (pos_dev - sf_) / d["sr"] - a0
                        win = (exp - tol, exp + tol)
                    else:
                        win = (0, min(search, dur / 2)) if which == "start" else (max(dur / 2, dur - search), dur)
                    pos, conf = find_chirp(wav, SR, *win)
                    if pos is not None and conf >= min_conf:
                        found[which] = (a0 + pos / SR, conf)
                    else:
                        found[which] = (None, conf)
        else:
            warnings.append(f"{key}: the video has no sound, so its chirps cannot be found")
        vs, ve = (found.get(w, (None, 0.0))[0] for w in ("start", "end"))
        if vs is not None and ve is not None and ref_end is not None and ve > vs:
            rate = (ref_end - ref_start) / (ve - vs)
            method = "start + end chirp"
            if abs(rate - 1) > 1e-3:                    # more than 1000 ppm: a wrong detection, not clock drift
                warnings.append(f"{key}: video chirps imply {(rate - 1) * 1e6:+.0f} ppm drift; ignored, used the audio drift")
                rate, method = dev_rate, "start chirp + audio drift"
            offset = ref_start - rate * vs
        elif vs is not None:
            rate, method = dev_rate, "start chirp + audio drift"
            offset = ref_start - rate * vs
        elif sf_ is not None and p:
            rate, method = dev_rate, "logged start (±tens of ms)"
            offset = (p["out0"] + sf_ / p["rate"] * sr_out - t_lo) / sr_out
            warnings.append(f"{key}: no chirp in the video's sound; placed by its logged start (accuracy ~tens of ms)")
        else:
            warnings.append(f"{key}: video cannot be placed (no chirp, no logged start, or no aligned audio)")
            continue
        entry = {"source": v["file"], "offset_s": round(offset, 4), "rate": round(rate, 8), "method": method,
                 "start_conf": round(found.get("start", (None, 0.0))[1], 3),
                 "end_conf": round(found.get("end", (None, 0.0))[1], 3),
                 "duration_s": round(dur, 3), "width": v_st.get("width"), "height": v_st.get("height")}
        print(f"  {key:8s} starts at {offset:+8.3f} s  drift {(rate - 1) * 1e6:+7.1f} ppm  [{method}]")
        if render:
            try:
                entry["aligned"] = _render(src, out_dir, key, offset, rate, length_s, v.get("frame_rate"))
            except RuntimeError as e:
                warnings.append(f"{key}: rendering the aligned video failed ({e})")
        result[key] = entry

    (out_dir / "video.json").write_text(json.dumps(
        {"note": "aligned_time = offset_s + rate * video_time (seconds)", "length_s": length_s, "videos": result},
        indent=2))
    print(f"Video mapping -> {out_dir / 'video.json'}")
    return result


def _render(src: Path, out_dir: Path, key: str, offset: float, rate: float, length_s: float,
            fps: float | None) -> str:
    """aligned/<key>.mp4: frame times mapped onto the aligned timeline, constant fps from aligned t=0."""
    fps = int(round(fps)) if fps and 5 <= fps <= 120 else 30
    out = out_dir / f"{key}.mp4"
    wav = out_dir / f"{key}.wav"
    # setpts moves every frame to its aligned time; fps with start_time=0 then drops frames before t=0 and
    # repeats the first frame up to where the video begins. -t cuts at the end of the aligned WAVs.
    vf = f"setpts=({offset:.6f}+{rate:.9f}*T)/TB,fps=fps={fps}:start_time=0,format=yuv420p"
    cmd = ["ffmpeg", "-v", "error", "-y", "-i", str(src)]
    if wav.exists():
        cmd += ["-i", str(wav), "-map", "0:v:0", "-map", "1:a:0", "-c:a", "aac", "-b:a", "128k"]
    else:
        cmd += ["-map", "0:v:0", "-an"]
    cmd += ["-vf", vf, *_h264_encoder(), "-t", f"{length_s:.3f}", "-movflags", "+faststart", str(out)]
    print(f"  {key:8s} rendering {out.name} ...")
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError(r.stderr.strip()[-300:] or "ffmpeg failed")
    return out.name


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("session", type=Path)
    ap.add_argument("--render", action="store_true", help="also write aligned/<device>.mp4 (re-encoded, in sync)")
    args = ap.parse_args()
    aj = args.session / "aligned" / "alignment.json"
    if not aj.exists():
        raise SystemExit(f"No {aj}: run python -m tools.align {args.session} first.")
    warnings: list[str] = []
    res = align_videos(args.session, load_session(args.session), json.loads(aj.read_text()), args.render, warnings)
    if not res and not warnings:
        print("No face video in this session.")
    for w in warnings:
        print("  !", w)


if __name__ == "__main__":
    main()
