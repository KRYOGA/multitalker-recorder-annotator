# Integrating the Scheduler App with the Recording Server

The web app that manages recording schedules and the recording server that stores audio in the recording room live in the same repository. Each app also works on its own.

| Directory | Runtime | Role |
| --- | --- | --- |
| [Repository root](../README.md) | Recording Mac, Python 3.13, FastAPI | Device control, recording, annotation |
| [schedule_manager/](../schedule_manager/README.md) | Node.js 22, Next.js, PostgreSQL 16 | Schedules, bookings, result review by admins |
| [docs/api/](api/openapi.yaml) | OpenAPI 3.0 | Server-to-server API specification |

The Mac queries the scheduler server for schedules and sends results back. Audio, video, and transcripts stay on the Mac. The Mac needs no inbound connections from the internet.

## Running both locally

For recording only, run `python server.py` at the root as before. Run the following from the repository root only when using the integration. In an existing environment, do not overwrite config files.

```sh
# First time only. If config already exists, see Manual configuration
python3 tools/init_schedule.py   # If only one file exists, creates the other with the same token
cd schedule_manager
cp -n .env.example .env
npm ci
docker compose up -d --wait
npm run db:generate
```

Check that DATABASE_URL in `schedule_manager/.env` points to the local DB.
Set AUTH_SECRET, the Google OAuth client ID and secret, and ADMIN_EMAILS.
The local Google callback URI is `http://localhost:3000/api/auth/callback/google`.
If recording data already exists, back up the DB before applying migrations.

```sh
# Run in schedule_manager/
npm run db:deploy
npm run dev
```

In an existing recording environment, just additionally run `.venv/bin/python -m pip install -r requirements-schedule.txt` and restart the recording server. For a new setup, follow [Mac and iPad certificate setup](../README.md#setup-laptop) in another terminal.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt -r requirements-schedule.txt
./make_cert.sh
.venv/bin/python server.py
```

## Recording workflow

1. An admin of the scheduler app finalizes teams, topics, and bookings. Schedules without a topic, unconfirmed, or already completed are not fetched.
2. On the Mac, open **Schedule & results** in `/control`. The admin enters RECORDER_CONTROL_KEY from `.env.schedule.local`, picks a date (JST), and presses **Load**. Load before recording in case you go offline.
3. Select a schedule and confirm the mapping between waiting speaker devices and participants. Defaults follow device label and speaker ID order, and each field can be changed. The center mic, lav, and AI are excluded from speaker assignment. If the waiting speaker devices change after confirmation, recording does not start and you are asked to reconfirm the assignment. Normal manual recording is also available. The three-letter participant ID that manual recording requires is not needed here: scheduled sessions store the scheduler's speaker IDs.
4. After recording starts, elapsed and scheduled time are shown. Stop recording manually. Output goes to `recordings/<datetime>_<session-name>/`. The schedule and per-device speaker IDs are saved in session.json. Topic text is never fetched.
5. After saving, the admin checks the recording and selects **Complete** or **Re-record**. Incomplete recordings (forced save, no audio, an iPad reloaded during recording, or a missing or incomplete face video) can only be marked for re-recording; the reason and the device are shown under the take. Every device whose **Face video** switch was on at the start must have a complete video, even if its camera failed to open. For an audio-only recording, switch **Face video** off before starting. The server checks the files again when you press **Complete**, so keep the session folder in the recording directory until then. A take with face video recorded before this check existed can only be marked for re-recording, because its files cannot show that the video is whole. Re-recording returns the booking for the same topic to unconfirmed. After submission, the local recording ID and duration in seconds appear in the recording plan on the admin screen.

Per-date caches and the outgoing queue are stored per endpoint in `.schedule/` under the recording directory. They contain names and IDs, so do not share them. When offline, check the fetch time and use the cache. Manual recording works even before the first fetch. Unreadable cache or queue files are renamed to `*.bad`, excluded, and logged. If the recording server stops right after saving, review is restored from session.json on the next start.

| Status | Action |
| --- | --- |
| review | Check the recording and select a result |
| pending | Retried automatically every 60 seconds before the booking ends or during network failures. Resumes after restart. On 401, check the shared token |
| sent | Registered. All unsent items are shown, plus the 3 most recent sent ones. See the admin screen for older history |
| conflict | Auto-retry stopped, e.g. because the booking changed or another result was registered. An admin reconciles the recording plan with the local recordings |

## Manual configuration and production

- For the Mac's `.env.schedule.local`, see the [example](../.env.schedule.example). Leaving SCHEDULE_URL empty disables the integration. Existing environment variables take precedence over the file.
- Generate RECORDER_API_TOKEN with `openssl rand -hex 32` and set the same value on the Mac and in the Next.js server environment. Never expose it to the browser. The local init script creates `schedule_manager/.env.development.local` for Next.js development.
- Generate RECORDER_CONTROL_KEY separately with `openssl rand -hex 16` and set it on the Mac only. It is used for schedule integration operations. Regular manual recording and device control are not protected by this key, so use them only within a trusted recording LAN.
- Use separate keys for production and change SCHEDULE_URL to an HTTPS origin. Sync queued results before switching. Restart each server after changing settings.
- [CI/CD](../schedule_manager/docs/ci-cd.md) runs the Vercel CLI in `schedule_manager/`. The Vercel project root is `.` relative to the CLI's working directory. Use separate DBs and keys for preview and production.

## Tests

```sh
.venv/bin/python -m unittest discover -s tests
(cd schedule_manager && npm run lint && npm run typecheck && npm test && npm run build)
node --test .github/scripts/verify-target.test.mjs
```

DB integration tests run only when, as in CI, you specify an empty, migrated, dedicated schema on localhost such as `recording_test_1`.
