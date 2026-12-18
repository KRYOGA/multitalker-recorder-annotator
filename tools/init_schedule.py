"""Generate local-only credentials without overwriting existing settings."""
import os
import secrets
from pathlib import Path


def main():
    root = Path(__file__).resolve().parents[1]
    recorder = root / ".env.schedule.local"
    schedule = root / "schedule_manager/.env.development.local"
    if recorder.exists() or schedule.exists():
        raise SystemExit("Settings already exist. See docs/schedule.md to configure manually.")
    token = "RECORDER_API_TOKEN=" + secrets.token_hex(32) + "\n"
    os.umask(0o077)
    with schedule.open("x") as file:
        file.write(token)
    with recorder.open("x") as file:
        file.write("SCHEDULE_URL=http://127.0.0.1:3000\n")
        file.write(token)
        file.write("RECORDER_CONTROL_KEY=" + secrets.token_hex(16) + "\n")


if __name__ == "__main__":
    main()
