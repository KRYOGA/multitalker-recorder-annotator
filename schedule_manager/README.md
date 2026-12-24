# Recording scheduling web app

[Setup and recording server integration](../docs/schedule.md) · [API specification](../docs/api/openapi.yaml)

The app proposes recording schedules from the research team's free time, and an admin confirms them. After recording, results are logged per session, and the study's progress is tracked, including re-recordings.

On the 「録音計画」 (Recording plan) screen (`/admin/plan`), the admin saves the target period and registers four speakers per team under team management. The admin then creates each team's sessions and registers a topic and description from each row of the recording plan. **No schedule proposals are shown until the target period is set.**

[Workflow and team composition](docs/workflow.md) · [Topic sheet](docs/topics.md) · [Design for 24-hour operation](docs/deployment.md) · [CI/CD and recovery](docs/ci-cd.md)

## Running 24/7 on free tiers

Vercel Hobby and Neon Free are used within the scope of personal or non-commercial use. The DB suspends automatically when idle and resumes on the next access, so pages may take a while to load after resuming. Health checks run only at production deploy time and when run manually. Using up a free tier may make the app unavailable, so check the [usage guidelines](docs/deployment.md#running-on-free-tiers).

Participants open Vercel's fixed HTTPS URL and log in with Google. Schedule data is stored in Neon. Once published, schedules can be managed even when the development Mac, Docker, and the recording server are stopped. The recording itself still requires the recording Mac.

**Running locally does not publish the app.** Follow the [production setup](docs/deployment.md) and the [release and health-check procedure](docs/ci-cd.md), and confirm login from a different network before sharing the URL.

## Running locally

If the [initial setup](../docs/schedule.md) is done, start Docker Desktop and run the following from the repository root.

```sh
cd schedule_manager
docker compose up -d --wait
npm run dev
```

**`npm run dev` alone does not start PostgreSQL.** `--wait` waits until the DB accepts connections; then start Next.js and open the [login page](http://localhost:3000/login).

<details>
<summary>If <code>error=Configuration</code> (HTTP 500) appears after Google login</summary>
<description>

This error can appear when the DB is unreachable during authentication. In another terminal, move to `schedule_manager/` and check the state of `db` with `docker compose ps -a`.

- If it is stopped, run `docker compose up -d --wait` and log in again from the login page.
- After pulling code updates, check for unapplied migrations with `npx prisma migrate status`. If any are pending, confirm that `DATABASE_URL` in `.env` points to the intended local DB, back up existing data, and apply them with `npm run db:deploy`.
- If the problem persists, check `[auth][error]` and `[auth][cause]` in the dev server log. When sharing logs, remove callback URLs containing auth codes and any secrets.

</description>
</details>

## Recording plan for this study

The admin sets the project's start and end dates and registers speakers and fixed teams manually. This study covers a single project; sharing schedules or resolving conflicts across projects is out of scope.

| Item | Requirement |
| --- | --- |
| Speakers and teams | 7 speakers (A–G) in 7 fixed teams of 4. Each speaker belongs to 4 teams |
| Recording target | 12 sessions per team, 84 sessions in total. Any order |
| Net recording time | 20 minutes per session, 28 hours in total (minimum target 26 hours); 48 sessions and 16 hours per speaker |
| Attendance | At least one admin, separate from the 4 speakers, must attend at all times. Admins may take turns |
| Availability | Fixed to Japan time (Asia/Tokyo). Start and end in 10-minute steps, at least 20 minutes per slot. Only slots between 09:00 and 22:00 on the same day can be registered; late-night slots and slots crossing midnight are excluded |
| Recording schedule | Starts in 5-minute steps. A single session is enough for a meetup |
| Speaker load | At most 6 sessions per person per day across all teams, including failed sessions |
| Equipment and breaks | No simultaneous recordings. Keep a break of at least 5 minutes between recordings, even when switching teams |

## Users and authentication

- There are four roles: 「承認待ち」 (`PENDING`), 「参加者」 (`PARTICIPANT`), 「アノテーター」 (`ANNOTATOR`), and 「管理者」 (`ADMIN`). In this app, an annotator has the same permissions as a participant and can additionally sign in to the annotation tool (`human-ai-lab/multitalker-annotator`).
- Users sign in with a Google account (Gmail) via Auth.js / Google OAuth.
- Unknown Google accounts may sign in, but they are created as `PENDING` and redirected to `/pending`. Until an admin approves them, they cannot access Recordings, participant names, teams, topics, `/annotator/launch`, or protected APIs.
- Admins can pre-register users (email, optional name, and role) from `/admin` independently of the 7-speaker team limit, or add members to teams in advance. Emails are normalized to lowercase so Google accounts link automatically on first sign-in regardless of email casing.
- Initial admins are configured via `ADMIN_EMAILS`. Existing admins can approve `PENDING` users or change roles between `PENDING`, `PARTICIPANT`, `ANNOTATOR`, and `ADMIN` from `/admin`.
- Admins can also join Recordings as participants and register their availability.
- Because the app is intended for use within the research team, approved participants and annotators (non-admins) can view all Recordings, other participants' names, and candidate times. Only admins can create, edit, confirm, change, cancel, or call off a Recording, grant or revoke access, or use the admin screens.

Admin-only operations and data access are also checked on the server side. An admin who joins a session as a speaker cannot also be its attending admin.

## Sign-in for the annotation tool

The annotation tool (human-ai-lab/multitalker-annotator) uses this app's Google login. Google credentials never leave this app.

1. The annotation tool sends the user to `GET /annotator/launch?return=<annotator>/auth/callback&state=<random>`.
2. If the user is not logged in, they go through the login screen and come back. Only when the role is annotator or admin, the user is redirected to `return` with `?token=…&state=…` appended.
3. The token is an HS256 JWT valid for 60 seconds. It contains `sub` (user ID), `email`, `name`, `role`, `aud` (the annotation tool's public URL), `nonce` (the received `state`) and `jti` (a unique ID per token).

`return` is accepted only when it exactly matches an entry of the ANNOTATOR_RETURN_URLS environment variable. The signing key ANNOTATOR_AUTH_SECRET must be a dedicated value of at least 32 characters, shared with the annotation tool. Without this configuration, the endpoint returns 503.

## Scheduling flow

1. The admin creates the recording plan and assigns a topic to each session.
2. Speakers and attending admins register their free time.
3. On every schedule update, the system recalculates the unconfirmed sessions of all teams together. Confirmed bookings are not moved.
4. The admin checks the date/time, attending admin, room, and equipment, and as a rule confirms the schedule **at least 12 hours before the start**.
5. The admin records the recording results and reschedules sessions that need re-recording.

<details>
<summary>Managing the recording plan and topics</summary>
<description>

Admins can create and edit teams, and create multiple sessions at once with the four members of the selected team as participants. They specify a title and team, and optionally register a location and memo.

For each combination of team and session number, the admin registers a topic name and description decided in advance. All 84 sessions use distinct topics, and the assignment is kept through schedule changes and re-recordings. Topics are visible to admins only and are not included in participant-facing screens, APIs, or notifications. The app does not handle facilitator assignment.

</description>
</details>

<details>
<summary>Entering availability and optimizing schedule proposals</summary>
<description>

Availability is registered per user and reused across all teams the user belongs to. In a weekly calendar view, users specify dates and times and can register, change, and delete multiple slots. Mouse dragging on PC, touch on smartphones, and time input are supported. Recurring entries are not needed.

Within the recording period, the system extracts slots where all team members are available and the attendance conditions are met. Slots starting less than 12 hours ahead are excluded from automatic proposals. Overlaps, breaks, and daily limits are checked against confirmed bookings and proposals together, and no team exceeds its remaining target.

Setup and cleanup time are not included. Six consecutive sessions take at least 145 minutes: 120 minutes of recording and five breaks. Attending at separate times on the same day is allowed.

The admin screen recalculates with the latest schedules when it is shown and when 「日程案を更新」 (Refresh proposals) is clicked. While displayed, it refreshes every 30 seconds; auto-refresh pauses while editing or while the tab is hidden. The server re-validates the conditions on confirmation as well.

To keep processing time down, the schedule search narrows the candidates it compares along the way (beam search). Optimality over all combinations is not guaranteed. When several proposals exist, they are compared in the following order; the next criterion is used only when the higher ones are equal.

1. Maximize the total number of sessions that can be recorded.
2. Minimize the number of speaker meetups: the sum of each speaker's attendance days, where multiple attendances on the same day count as one day.
3. Finish the last recording as early as possible.
4. Minimize extra waiting time between sessions.

</description>
</details>

<details>
<summary>Deadline exceptions, changes, cancellations, and calling off</summary>
<description>

When less than 12 hours remain before the start, an admin who has checked directly with all participants can confirm manually. Whether confirming from a candidate, confirming manually, or changing the schedule, the attendance, no-overlap, break, and daily-limit rules apply. Simultaneous recordings are not allowed even when the participants differ.

Participants can edit their availability after confirmation. If a change means a confirmed slot is no longer covered, a warning is shown prompting them to contact an admin directly. Changing availability alone never cancels a booking. When an admin cancels a booking, it returns to rescheduling; when the recording itself is called off, it is removed from rescheduling.

</description>
</details>

## Recording results and progress

The admin records each session's result as 「完了」 (Completed) or 「再収録」 (Re-record), with an optional memo. Only completed sessions count toward the target and net recording time. Failed sessions count toward that day's attendance limit and are rescheduled with the same team, session number, and topic. A re-recording counts as one session when it succeeds.

| Screen | Users | Main features |
| --- | --- | --- |
| Dashboard | Everyone | Recording list, progress, own confirmed schedule |
| Availability | Everyone | Register, change, and delete free time; warnings about impact on confirmed slots |
| Recording details | Everyone | Basic info, participants, candidate times, confirmed time |
| Admin calendar | Admins | Everyone's availability, attending admins, schedule proposals |
| Booking and project management | Admins | Team composition; create, edit, confirm, change, cancel, and call off recordings; permission management |
| Topic and result management | Admins | Pre-assignment, recording results, memos, re-recording management |

The admin dashboard shows overall progress, total recording time, confirmed-but-not-recorded count, Unscheduled count, awaiting-re-recording count, recording time per speaker, progress per team, upcoming recordings, people without availability, and schedule proposals awaiting approval. Awaiting re-recording is a subset of Unscheduled.

## Notifications and operating environment

In the initial release, users check the latest schedule in the app. Email delivery, ICS attachments, and scheduled reminders are not required. Automatic Slack notifications are a future consideration.

- The app uses Next.js (App Router), TypeScript, Tailwind CSS, and Auth.js (Google OAuth).
- Data is stored in PostgreSQL via Prisma. Tests use Vitest.
- In production, the app must remain available even when the developer's Mac is off. See the [design for 24-hour operation](docs/deployment.md) for the Vercel and Neon setup.

[Google Auth console](https://console.cloud.google.com/auth/audience?project=schedule-manager-517413)
