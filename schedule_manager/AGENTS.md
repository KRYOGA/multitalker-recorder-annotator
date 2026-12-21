# AGENTS.md

A web app for scheduling "Recording" sessions within the research team. See `README.md` for detailed requirements (it is the source of truth).

## Tech stack

- Next.js 15 (App Router) / TypeScript (strict)
- Prisma + PostgreSQL (`prisma/schema.prisma`)
- Auth: Auth.js v5 (Google OAuth) (`src/auth.ts`)
- Styling: Tailwind CSS v4
- Tests: Vitest (`src/**/*.test.ts`)

## Main commands

```bash
docker compose up -d        # Start PostgreSQL
npm run db:migrate          # Apply migrations (development)
npm run dev                 # Dev server
npm run lint
npm run test
npm run build               # After changes, also check types and the build
```

## Directories

- `src/app/` … Pages (App Router) and Route Handlers under `api/`
- `src/components/` … UI components
- `src/lib/` … Business logic (schedule extraction `scheduling.ts`, booking `booking.ts`, ICS generation `ics.ts`, etc.)
- `src/lib/__tests__/` … Unit tests
- `prisma/` … Schema, migrations, and seed

## Implementation rules

- The time zone is **fixed to JST (Asia/Tokyo)**. Use the functions in `src/lib/jst.ts` for date/time calculations; do not handle offsets yourself.
- This study is a single project. Seven fixed teams (4 members each) are registered manually from 7 speakers, and the goal is to complete 12 sessions per team in any order, 84 in total. See `docs/workflow.md` for details.
- Availability is **in 10-minute steps, at least 20 minutes per slot, and only between 09:00 and 22:00 on the same day** (checked by `isWithinAvailabilityHours` in `src/lib/jst.ts`). Recordings **start in 5-minute steps and last 20 minutes**. Setup and cleanup buffers are not included in calculations.
- At least one admin, separate from the 4 speakers, attends at all times. Admins may take turns. Simultaneous recordings are prohibited across all teams, and a break of at least 5 minutes is required between recordings.
- Each speaker may record at most 6 sessions per day across all teams, including failed sessions. Re-recordings are scheduled with the same team, session number, and topic, and add one session to progress only when they succeed.
- Keep confirmed bookings and recalculate unconfirmed sessions when schedules change. Priority order: maximize total sessions, minimize the number of speaker meetups (total attendance days), finish earliest, and minimize waiting time.
- Do not auto-propose slots that start less than 12 hours ahead. Only an admin who has checked directly with all participants may make an exception to the deadline. Whether approving a candidate, confirming manually, or changing the date/time, the API re-validates all constraints.
- Topic names/descriptions and result management are admin-only. Do not include topics in participant-facing screens, APIs, or notifications. Do not make email delivery or reminder setup mandatory for the initial release. Automatic Slack notifications are out of scope.
- Admin-only operations (creating, editing, confirming, changing, canceling, and calling off Recordings; granting permissions; admin screens) **must always be permission-checked in the API routes**. Do not rely on hiding UI alone.
- Validate input with `src/lib/validation.ts` (zod).
- When the DB schema changes, create a migration in `prisma/migrations/` and include it in the commit.
- When writing long sections in `.md` files, make them collapsible toggles using `<details>`/`<summary>` with `<description></description>`, as used in this repo.
- Write documentation (README, AGENTS.md, files under `docs/`) in English, except `docs/discussion.md`, which stays Japanese. UI text (screens, error messages, notifications) stays Japanese.

## Secrets

- `.env` is not tracked by Git. Do not include API keys, `AUTH_SECRET`, SMTP passwords, etc. in code, commits, or logs.
- Add new environment variables to `.env.example` (with dummy values).

## Git workflow

- Branches
  - `main`: Stable. Do not commit directly.
  - `dev`: Integration branch and the base for work.
  - Branch `feature/<topic>` (or `fix/<topic>` for fixes) from `dev`, and merge back into `dev` when done.
- Commit messages follow the existing history in the form `type: 日本語の要約` (a Japanese summary), e.g. `fix: 要件定義`.
  - type: `feat` / `fix` / `docs` / `refactor` / `test` / `chore`
- Each commit contains only one logical change.
- Force pushes to shared branches (`main` / `dev`) are prohibited.
- Do not `git add` `.env`, `node_modules/`, `.next/`, etc. (check that they are excluded by `.gitignore` before staging).
- Commit and push only when the user asks.

## How to work

- After changes, run at least `npm run lint` and `npm run test` and report the results. If they could not be run, explain why.
- Do not hand-edit generated files (`.next/`, `node_modules/`, `next-env.d.ts`).
- If you find an implementation that contradicts the existing requirements (README.md), report it instead of changing the spec on your own.
