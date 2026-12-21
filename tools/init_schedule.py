"""Generate local-only credentials without overwriting existing settings."""
import os
import secrets
from pathlib import Path


def existing_token(path):
    if path.is_file():
        for line in path.read_text().splitlines():
            name, _, value = line.partition("=")
            if name.strip() == "RECORDER_API_TOKEN" and value.strip():
                return value.strip().strip("\"'")
    return None


def main():
    root = Path(__file__).resolve().parents[1]
    recorder = root / ".env.schedule.local"
    schedule = root / "schedule_manager/.env.development.local"
    if recorder.exists() and schedule.exists():
        raise SystemExit("Settings already exist. See docs/schedule.md to configure manually.")
    # Each missing file is created on its own, so an interrupted setup can be completed. Both sides
    # must share the token, so reuse the one from a file that already exists.
    found = existing_token(recorder) or existing_token(schedule)
    if (recorder.exists() or schedule.exists()) and not found:
        raise SystemExit("RECORDER_API_TOKEN missing from the existing settings. See docs/schedule.md.")
    token = "RECORDER_API_TOKEN=" + (found or secrets.token_hex(32)) + "\n"
    os.umask(0o077)
    if not schedule.exists():
        with schedule.open("x") as file:
            file.write(token)
    if not recorder.exists():
        with recorder.open("x") as file:
            file.write("SCHEDULE_URL=http://127.0.0.1:3000\n")
            file.write(token)
            file.write("RECORDER_CONTROL_KEY=" + secrets.token_hex(16) + "\n")


if __name__ == "__main__":
    main()
