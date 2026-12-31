# Processing Flows (Frontend to Backend)

These diagrams show, for each participant and admin operation, how processing flows from the screen to the database. For functional requirements see the [README](../README.md); for operations see [Recording scheduling and recording workflow](workflow.md).

Diagrams are written in Mermaid (rendered directly on GitHub). Each notation is used for a specific purpose:

| Notation | Purpose |
| --- | --- |
| Flowchart (`flowchart`) | Architecture overview and screen transitions (user journeys). Diamonds are authorization checks or input-error branches |
| Sequence diagram (`sequenceDiagram`) | Call order for one operation: browser → Route Handler → authorization → zod → `src/lib` → Prisma/PostgreSQL. `alt` / `opt` are error branches |
| State diagram (`stateDiagram-v2`) | Status changes of a Recording (session) |

File paths in the diagrams are relative to `schedule_manager/src/`, and all times are in Japan Standard Time (Asia/Tokyo).

## 1. Architecture Overview

```mermaid
flowchart LR
  subgraph Client["Browser (PC / smartphone)"]
    SC["Server Component pages<br>app/**/page.tsx"]
    CC["Client Components<br>components/*.tsx"]
  end
  subgraph Next["Next.js 15 App Router (Vercel)"]
    PG["Page rendering<br>requireAuth / requireAdmin"]
    RH["Route Handlers<br>app/api/**/route.ts"]
    AU["Auth.js v5<br>auth.ts"]
    LIB["Business logic<br>lib/plan.ts, lib/recorder.ts, etc."]
  end
  G["Google OAuth"]
  DB[("PostgreSQL (Neon)<br>Prisma")]
  REC["Recording server<br>(recording Mac)"]
  SMTP["SMTP (optional)"]

  SC -- "HTML" --> PG
  CC -- "fetch JSON" --> RH
  PG --> AU
  RH --> AU
  AU <-- "OAuth 2.0" --> G
  AU -- "User / Account" --> DB
  PG --> LIB
  RH --> LIB
  LIB --> DB
  REC -- "Bearer RECORDER_API_TOKEN" --> RH
  LIB -. "only when sending reminders" .-> SMTP
```

- There is no `src/middleware.ts`. Pages check on every request with `requireAuth()` / `requireAdmin()` (`lib/auth-helpers.ts`) inside the Server Component, and APIs with `requireApiAuth()` / `requireApiAdmin()` at the top of each Route Handler.
- Sessions are JWTs. The `session` callback re-reads the role from the DB every time, so permission changes take effect on the next request.
- Screens are updated uniformly: a Client Component calls an API, then re-renders the Server Component with `router.refresh()`.

## 2. Roles and Permissions

| Type | Check | Main targets | On failure |
| --- | --- | --- | --- |
| Not signed in | None | `/login`, `/api/auth/*`, `/api/health` | — |
| Participant (`PARTICIPANT`) | `requireAuth` / `requireApiAuth` | `/`, `/availability`, `/recordings/[id]`, `GET /api/recordings*`, `/api/availabilities*` (own slots only) | Pages redirect to `/login`; APIs return 401 |
| Annotator (`ANNOTATOR`) | Participant checks plus `getSessionUser` and `LAUNCH_ROLES` for launch | All participant operations plus `GET /annotator/launch` | For a valid launch request, signed-out users go to `/login` and signed-in participants receive 403 |
| Admin (`ADMIN`) | `requireAdmin` / `requireApiAdmin` | `/admin/*`, `/recordings/new`, `/recordings/[id]/edit`, `/api/admin/*`, creating / editing / deleting / confirming / cancelling / aborting Recordings, and `GET /annotator/launch` | Pages redirect to `/`; APIs return 403 |
| Recording server | `requireRecorder` (`lib/recorder.ts`). Constant-time comparison of `Authorization: Bearer <RECORDER_API_TOKEN>`. Token must be at least 32 characters | `/api/recorder/sessions`, `/api/recorder/sessions/[id]/result` | 401 |
| Scheduled job | `CRON_SECRET` (`Authorization: Bearer` or `x-cron-secret`), or an admin session | `/api/cron/reminders` | 401 |

- Both `ANNOTATOR` and `ADMIN` can launch the annotation tool via `GET /annotator/launch`. The handler validates the return URL and state before checking the session.
- Users are registered as `PARTICIPANT` on first sign-in. Emails listed in `ADMIN_EMAILS` are promoted to `ADMIN` by the `createUser` event and the `signIn` callback.
- Topic names and descriptions are read only by the admin page `/admin/plan` and the recording server API. Screens and APIs used by participants (dashboard, recording details, `/api/recordings*`, `/api/availabilities*`) never reference the `Topic` table.

## 3. Common: Sign-in

<details>
<summary>Sequence diagram: Google sign-in and session establishment</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant B as Browser (app/login/page.tsx)
  participant AU as Auth.js (/api/auth/[...nextauth])
  participant G as Google OAuth
  participant DB as PostgreSQL (Prisma)

  U->>B: Open /login
  opt Already signed in
    B-->>U: Redirect to /
  end
  U->>B: 「Google でログイン」 (Sign in with Google)
  B->>AU: signIn("google", redirectTo "/")
  AU->>G: Authorization request
  G-->>U: Consent screen
  U->>G: Consent
  G-->>AU: /api/auth/callback/google (authorization code)
  AU->>G: Fetch tokens and profile
  AU->>DB: Look up Account / User via PrismaAdapter
  alt First sign-in
    AU->>DB: Create User (role PARTICIPANT)
    opt Listed in ADMIN_EMAILS
      AU->>DB: Update role to ADMIN (createUser event)
    end
  else Pre-registered by an admin via email
    AU->>DB: Link Account to existing User (allowDangerousEmailAccountLinking)
  end
  AU->>DB: signIn callback: fill in name, image, emailVerified, and promote to ADMIN if in ADMIN_EMAILS
  AU-->>B: Issue JWT session cookie and go to /
  B->>AU: auth() on every subsequent request
  AU->>DB: session callback re-fetches id, role, name, email
  alt Cannot connect to DB
    AU-->>B: error=Configuration (HTTP 500)
  end
```

</description>
</details>

## 4. Participant Flows

### 4.1 Screen Transitions

<details>
<summary>Flowchart: participant user journey</summary>
<description>

```mermaid
flowchart TD
  S(["Open URL"]) --> A{"Signed in?<br>requireAuth"}
  A -- "No" --> L["/login<br>Sign in with Google"]
  L --> A
  A -- "Yes" --> D["/ Dashboard<br>DashboardClient<br>Recording list, counts, my schedule"]

  D --> AV["/availability<br>AvailabilityCalendar (week view)"]
  D --> RD["/recordings/[id] Recording details<br>Participants, candidate times, confirmed time"]
  D -. "Type URL directly" .-> ADM["/admin/* , /recordings/new"]
  ADM --> R{"ADMIN?<br>requireAdmin"}
  R -- "No" --> D

  AV --> OP{"Action"}
  OP -- "Drag / tap to create" --> C["POST /api/availabilities"]
  OP -- "Select slot and edit" --> E["PATCH /api/availabilities/[id]"]
  OP -- "Select slot and delete" --> X["DELETE /api/availabilities/[id]"]
  OP -- "Go to previous / next week" --> F["GET /api/availabilities?from&to"]

  C --> V{"zod validation<br>10-min ticks, 20+ min<br>same day 09:00-22:00"}
  E --> V
  V -- "Invalid" --> ERR["400 Show error message"]
  ERR --> AV
  V -- "Valid" --> M["Merge overlapping / adjacent slots and save"]
  X --> W
  M --> W{"No longer covers a confirmed<br>recording or supervision?"}
  W -- "Yes (checked for PATCH / DELETE only)" --> WARN["Show warning<br>Ask user to contact an admin directly<br>Booking is not cancelled"]
  W -- "No" --> RF["Re-fetch calendar"]
  WARN --> RF
  F --> RF
  RF --> AV
```

</description>
</details>

### 4.2 Registering Availability

Concurrent requests can each miss the other’s uncommitted availability and save overlapping slots ([#24](https://github.com/human-ai-lab/multitalker-recorder/issues/24)).

Availability is stored per user and reused across all teams the user belongs to. The calendar draws only the 09:00–22:00 rows, and the browser also checks that the end is after the start and that the slot is at least 20 minutes, but the authoritative check is zod on the server.

<details>
<summary>Sequence diagram: fetching and creating availability (POST /api/availabilities)</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  actor U as Participant
  participant B as Browser (AvailabilityCalendar)
  participant RH as Route Handler<br>/api/availabilities
  participant AH as requireApiAuth
  participant Z as availabilityPayloadSchema (lib/validation.ts)
  participant J as lib/jst.ts
  participant DB as PostgreSQL (Prisma)

  Note over B: On first load, the /availability Server Component fetches this week and passes it in
  U->>B: Move to another week
  B->>RH: GET ?from=YYYY-MM-DD&to=YYYY-MM-DD
  RH->>AH: Check session
  alt Not signed in
    RH-->>B: 401
  end
  RH->>DB: Own Availability and CONFIRMED recordings where the user is a speaker or supervisor
  RH-->>B: 200 availabilities, confirmedRecordings (no topics)

  U->>B: Specify times by drag / tap or in the modal
  B->>B: jstDateTimeToUtc converts JST date/time to a UTC ISO string
  B->>RH: POST startAt, endAt
  RH->>AH: Check session
  alt Not signed in
    RH-->>B: 401
  end
  RH->>Z: safeParse(body)
  Z->>J: isTenMinuteTick(start, end)
  Z->>J: isWithinAvailabilityHours(start, end)
  alt Invalid JSON, not on 10-min ticks, end not after start, under 20 min, or outside same-day 09:00-22:00
    RH-->>B: 400 message of the first issue
    B-->>U: Show error
  end
  RH->>DB: BEGIN
  RH->>DB: Find own slots that overlap or touch the new slot
  RH->>DB: Delete them and create one merged slot
  RH->>DB: COMMIT
  RH-->>B: 201 availability
  B->>RH: GET (re-fetch the displayed range)
```

</description>
</details>

### 4.3 Editing / Deleting Availability and Impact on Confirmed Slots

<details>
<summary>Sequence diagram: edit (PATCH) and delete (DELETE /api/availabilities/[id])</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  actor U as Participant
  participant B as Browser (AvailabilityCalendar modal)
  participant RH as Route Handler<br>/api/availabilities/[id]
  participant AH as requireApiAuth
  participant Z as availabilityPayloadSchema
  participant BK as lib/booking.ts
  participant DB as PostgreSQL (Prisma)

  U->>B: Select a slot, then 「保存」 (Save) or 「削除」 (Delete)
  B->>RH: PATCH startAt, endAt / DELETE
  RH->>AH: Check session
  alt Not signed in
    RH-->>B: 401
  end
  RH->>DB: Get Availability by id
  alt Does not exist, or not the user's own slot
    RH-->>B: 404
  end
  opt For PATCH
    RH->>Z: safeParse(body)
    alt Validation error
      RH-->>B: 400
    end
  end
  RH->>DB: Get all own slots before the change and confirmed recordings not yet ended (as speaker or supervisor)
  alt PATCH
    RH->>DB: In a transaction, merge with other overlapping slots and update
  else DELETE
    RH->>DB: Delete the slot
  end
  RH->>DB: Get all own slots after the change
  RH->>BK: findAvailabilityEditWarnings (confirmed recordings within the changed range that are no longer covered)
  RH-->>B: 200 availability or ok, warnings[]
  opt There are warnings
    B-->>U: 「確定枠をカバーできなくなりました。管理者に連絡してください」 (confirmed slot no longer covered, contact an admin)
  end
  Note over RH,DB: Bookings are never cancelled automatically. An admin reschedules or cancels them
```

</description>
</details>

### 4.4 Viewing the Recording List and Details

<details>
<summary>Sequence diagram: displaying the dashboard and recording details</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  actor U as Participant
  participant P as Server Component<br>app/page.tsx , app/recordings/[id]/page.tsx
  participant AH as requireAuth
  participant RS as lib/recording-service.ts
  participant PL as lib/plan.ts
  participant DB as PostgreSQL (Prisma)

  U->>P: Open /
  P->>AH: Check session
  alt Not signed in
    AH-->>U: Redirect to /login
  end
  P->>RS: getAllRecordingsSummary()
  RS->>DB: Recording, Team, participants
  P-->>U: DashboardClient (counts, list, recordings I take part in)

  U->>P: Open /recordings/[id]
  P->>AH: Check session
  P->>RS: getRecordingDetailWithCandidates(id)
  RS->>DB: Recording, Team, participants
  alt Not found
    P-->>U: 404
  end
  RS->>PL: loadContext(prisma, id)
  PL->>DB: Project, availability of all Users, other CONFIRMED, Attempt
  RS->>PL: options(ctx, rec, now + 12 hours)
  RS-->>P: Basic info, number of future free slots per participant, candidate times
  P-->>U: Details (no topic). BookingControls and confirm buttons hidden unless ADMIN
```

</description>
</details>

- Notifications to participants are not required for the initial release. Participants check the confirmed time in the app.

## 5. Admin Flows

### 5.1 Screen Transitions

<details>
<summary>Flowchart: admin user journey</summary>
<description>

```mermaid
flowchart TD
  S(["Sign in"]) --> R{"role = ADMIN?<br>requireAdmin"}
  R -- "No" --> PD["/ Participant dashboard"]
  R -- "Yes" --> D["/ Dashboard"]

  D --> U["/admin Permission management<br>AdminUsersTable"]
  D --> T["/admin/teams Team management<br>TeamManagementClient"]
  D --> N["/recordings/new Create sessions<br>RecordingForm"]
  D --> P["/admin/plan Recording plan<br>PlanPanel"]
  D --> BM["/admin/bookings Booking management<br>BookingManagementClient"]
  D --> CAL["/admin/calendar Calendar<br>AdminCalendar"]
  D --> NT["/admin/notifications Notifications<br>NotificationsClient"]
  D --> AV["/availability My availability"]

  U -- "Change role" --> U1["PATCH /api/admin/users/[id]/role"]
  T -- "Create / edit / delete" --> T1["POST /api/admin/teams<br>PATCH, DELETE /api/admin/teams/[id]"]
  N -- "Create 1-12 at once" --> N1["POST /api/recordings"]
  P -- "Target period / topics / results" --> P1["POST /api/admin/plan"]
  P -- "Confirm this time (proposal)" --> BK["POST /api/recordings/[id]/booking"]
  BM -- "Manual confirm / reschedule" --> BK
  BM -- "Cancel booking" --> BD["DELETE /api/recordings/[id]/booking"]
  BM -- "Abort / resume" --> ST["POST /api/recordings/[id]/status"]
  CAL --> C1["GET /api/admin/calendar"]
  NT -- "Run now" --> CR["POST /api/cron/reminders"]

  U1 --> CHK{"API-side<br>requireApiAdmin"}
  T1 --> CHK
  N1 --> CHK
  P1 --> CHK
  BK --> CHK
  BD --> CHK
  ST --> CHK
  C1 --> CHK
  CHK -- "Not signed in" --> E401["401"]
  CHK -- "Not ADMIN" --> E403["403"]
  CHK -- "OK" --> VAL{"zod validation"}
  VAL -- "Invalid" --> E400["400"]
  VAL -- "Valid" --> TX{"Constraint / conflict checks<br>(mostly Serializable transactions)"}
  TX -- "Violation / conflict" --> E409["409 Refresh and retry"]
  TX -- "OK" --> OK["200 / 201 → router.refresh()"]
```

</description>
</details>

The typical order of daily operations:

1. In `/admin`, promote the users who will supervise to admin.
2. In `/admin/plan`, save the recording target period (no proposals are shown until it is set).
3. In `/admin/teams`, register the fixed 7 teams (4 members each).
4. In `/recordings/new`, create sessions per team, then register a topic on each row in `/admin/plan`.
5. Once speakers and supervising admins have registered their availability, review the proposals in `/admin/plan` and confirm them.
6. After recording, record the result (completed / retake) in `/admin/plan`. Results can also be registered automatically by the recording server.

### 5.2 Permission Management

<details>
<summary>Sequence diagram: changing a user’s role (PATCH /api/admin/users/[id]/role)</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  actor A as Admin
  participant B as Browser (AdminUsersTable)
  participant RH as Route Handler<br>/api/admin/users/[id]/role
  participant AH as requireApiAdmin
  participant Z as updateUserRoleSchema
  participant DB as PostgreSQL (Prisma)

  A->>B: Select the target role
  B->>RH: PATCH role = ADMIN, ANNOTATOR or PARTICIPANT
  RH->>AH: Check session and role
  alt Not signed in
    RH-->>B: 401
  else Not ADMIN
    RH-->>B: 403
  end
  RH->>DB: Get target User
  alt Does not exist
    RH-->>B: 404
  end
  RH->>Z: safeParse(body)
  alt Invalid role
    RH-->>B: 400
  end
  alt Demoting oneself
    RH-->>B: 400
  else Demoting an initial admin from ADMIN_EMAILS
    RH-->>B: 400
  end
  RH->>DB: BEGIN (Serializable)
  opt Target role is ANNOTATOR or PARTICIPANT
    RH->>DB: Count CONFIRMED recordings with this supervisor and an end time after now
    break One or more assignments
      RH-->>B: 409 Reassign supervision before changing the role
    end
  end
  RH->>DB: Update role and commit
  alt Serialization failure (P2034)
    RH-->>B: 409 Reload and retry
  else Success
    RH-->>B: 200 user
  end
  Note over RH,DB: The check and the update run in the same transaction so that supervision confirmed concurrently is not missed
```

</description>
</details>

### 5.3 Team Registration

<details>
<summary>Sequence diagram: creating and editing teams (POST /api/admin/teams, PATCH /api/admin/teams/[id])</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  actor A as Admin
  participant B as Browser (TeamManagementClient)
  participant RH as Route Handler<br>/api/admin/teams
  participant AH as requireApiAdmin
  participant Z as teamPayloadSchema
  participant TS as lib/team-service.ts
  participant DB as PostgreSQL (Prisma)

  A->>B: Enter team name, color, existing members, invite emails (for people not yet signed in)
  B->>RH: POST (PATCH /[id] when editing)
  RH->>AH: Check session and role
  alt Not signed in / not ADMIN
    RH-->>B: 401 / 403
  end
  RH->>Z: safeParse(body)
  alt Validation error
    RH-->>B: 400
  end
  RH->>DB: BEGIN
  RH->>DB: Check for a team with the same name
  alt Same name exists
    RH-->>B: 409
  end
  RH->>TS: resolveTeamMemberIds (invite emails pre-create Users, linked automatically on first sign-in)
  RH->>TS: checkFixedTeam (advisory lock 742016)
  alt Not 4 members, over 7 teams, over 7 speakers, not exactly 2 speakers shared with each existing team, member of over 4 teams, or speaker change on a team with recordings
    RH-->>B: 409 TeamConstraintError message
  end
  RH->>DB: Create / update Team and TeamMember
  RH->>DB: COMMIT
  RH-->>B: 201 / 200
  Note over B,RH: DELETE /[id] only for teams with no recordings (otherwise 409)
```

</description>
</details>

### 5.4 Creating Sessions

<details>
<summary>Sequence diagram: bulk session creation (POST /api/recordings)</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  actor A as Admin
  participant B as Browser (RecordingForm)
  participant RH as Route Handler<br>/api/recordings
  participant AH as requireApiAdmin
  participant Z as recordingPayloadSchema
  participant PL as lib/plan.ts
  participant DB as PostgreSQL (Prisma)

  A->>B: Title, team, 4 speakers, count (1-12), location, notes
  B->>RH: POST durationMinutes 20, buffer 0, teamId, participantIds, sessionCount
  RH->>AH: Check session and role
  alt Not signed in / not ADMIN
    RH-->>B: 401 / 403
  end
  RH->>Z: safeParse(body)
  alt Not 4 speakers, not 20 min, target period end before start, etc.
    RH-->>B: 400
  end
  RH->>DB: Check team and participants exist
  alt Not found
    RH-->>B: 400
  end
  RH->>DB: BEGIN + pg_advisory_xact_lock(742016)
  RH->>DB: Team members, used sessionNumbers in the team, total count
  RH->>PL: nextSessionNumbers(used, count) (free numbers 1-12, smallest first)
  alt Members and speakers differ, not enough free numbers, or over 84 total
    RH-->>B: 409 Check fixed 4-member team, 12 per team, 84 total limits
  end
  loop For each number
    RH->>DB: Create Recording (status DRAFT, sessionNumber) and RecordingParticipant
  end
  RH->>DB: COMMIT
  RH-->>B: 201 id, ids, count
  B->>B: Go to /admin/bookings if multiple, /recordings/[id] if one
  Note over RH,DB: Numbers are stored at creation, and deleting a draft does not renumber the others
```

</description>
</details>

- Editing (`PATCH /api/recordings/[id]`) verifies the fixed team match in a Serializable transaction. For confirmed sessions only title, location and notes can change; changing the target period returns 409.
- Deleting (`DELETE /api/recordings/[id]`) is allowed only for unconfirmed sessions with no recording history. Otherwise 409.

### 5.5 Recording Plan and Proposals

On `/admin/plan`, the Server Component computes proposals on the server every time the page is opened. `PlanPanel` recomputes every 30 seconds while visible via `router.refresh()`, pausing while the tab is hidden, a request is in flight, a `details` element is open, or an input has focus. The 「日程案を更新」 (Refresh proposals) button also recomputes.

<details>
<summary>Sequence diagram: displaying the recording plan and computing proposals (/admin/plan)</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  actor A as Admin
  participant P as Server Component<br>app/admin/plan/page.tsx
  participant AH as requireAdmin
  participant PL as lib/plan.ts
  participant SC as lib/scheduling.ts
  participant DB as PostgreSQL (Prisma)
  participant UI as PlanPanel

  A->>P: Open /admin/plan (or every 30 s / 「日程案を更新」 (Refresh proposals))
  P->>AH: Check session and role
  alt Not ADMIN
    AH-->>A: Redirect to /
  end
  P->>PL: loadContext(prisma)
  PL->>DB: Project, all Users and availability, CONFIRMED recordings, Attempt
  PL-->>P: ctx (availability clipped to 09:00-22:00, ADMIN list, occupied intervals of confirmed and failed sessions, completed ones)
  P->>DB: Team, Recording (including topic and attempts)
  loop Group DRAFT sessions by (team, speakers, target period)
    P->>PL: options(ctx, rec, now + 12 hours)
    PL->>SC: extractCandidates (common free time of 4 speakers and non-speaker ADMINs, excluding 5 min around confirmed slots, 5-min ticks, 20 min)
    PL-->>P: Candidates (excluding days exceeding a speaker's 6-per-day limit)
    P->>PL: coverage(ctx, speakers, start, end) (greedily assigns supervising ADMINs, including hand-offs)
  end
  P->>PL: propose(groups, ctx.fixed)
  Note over PL: Beam search. Compared by: max total sessions → min total participation days → earliest last recording → shortest waiting
  PL-->>P: Proposal for each session
  P-->>UI: Metrics (completed, net time, confirmed-not-done, unconfirmed, retakes, results pending) and rows (topic, proposal, supervisors, history)
  opt Target period not set
    UI-->>A: 「録音対象期間を保存すると候補を提案します」 (save the target period to get proposals)
  end
```

</description>
</details>

<details>
<summary>Sequence diagram: saving the target period and topics (POST /api/admin/plan)</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  actor A as Admin
  participant UI as PlanPanel
  participant RH as Route Handler<br>/api/admin/plan
  participant AH as requireApiAdmin
  participant Z as planActionSchema
  participant DB as PostgreSQL (Prisma)

  A->>UI: Save the target period form or a row's topic field
  UI->>RH: POST action project (name, start, end) / action topic (id, title, description)
  RH->>AH: Check session and role
  alt Not signed in / not ADMIN
    RH-->>UI: 401 / 403
  end
  RH->>Z: safeParse(body)
  alt Validation error
    RH-->>UI: 400
  end
  RH->>DB: BEGIN (Serializable)
  alt action project
    alt End date before start date
      RH-->>UI: 409
    else A confirmed recording would fall outside the new period
      RH-->>UI: 409
    end
    RH->>DB: Upsert Project (id 1)
  else action topic
    alt A recording result (Attempt) already exists
      RH-->>UI: 409 Topic cannot change after recording
    end
    RH->>DB: Upsert Topic (recordingId is the primary key)
  end
  RH->>DB: COMMIT
  alt Serialization failure, duplicate topic name, etc. (P2034, P2002, P2003, P2025)
    RH-->>UI: 409
  end
  RH-->>UI: 200 ok
  UI->>UI: router.refresh()
```

</description>
</details>

### 5.6 Confirming and Rescheduling

There are three entry points for confirmation, all calling the same `POST /api/recordings/[id]/booking`.

| Entry point | Values sent | Purpose |
| --- | --- | --- |
| 「この日時で確定」 (Confirm this time) on `/admin/plan` (`PlanPanel`) | `startAt`, `proposalOnly: true` | Approve an automatic proposal. DRAFT only; not allowed under 12 hours |
| Candidate list on recording details (`CandidateList`) | `startAt`, `expectedStatus`, `expectedSequence` | Confirm or reschedule from candidates |
| Manual confirm on recording details (`BookingControls`), booking management modal (`BookingManagementClient`) | `startAt`, `expectedStatus`, `expectedSequence`, `directlyConfirmed` | Confirm or reschedule at any time. Under 12 hours, `directlyConfirmed: true` only if the admin affirms in a confirmation dialog that all participants were contacted directly |

`CandidateList`, `BookingControls`, and `BookingManagementClient` send `expectedStatus` and the `calendarSequence` shown on screen as `expectedSequence`, so changes from a stale screen do not overwrite newer changes. `PlanPanel` omits both and sends only `{ startAt, proposalOnly: true }` (without `calendarSequence`), relying on the server's `DRAFT`-status check (`rec.status === "DRAFT"`).

<details>
<summary>Sequence diagram: confirming and rescheduling a booking (POST /api/recordings/[id]/booking)</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  actor A as Admin
  participant UI as Browser (PlanPanel , CandidateList , BookingControls , BookingManagementClient)
  participant RH as Route Handler<br>/api/recordings/[id]/booking
  participant AH as requireApiAdmin
  participant Z as confirmBookingSchema
  participant PL as lib/plan.ts
  participant DB as PostgreSQL (Prisma)

  A->>UI: Pick a time and confirm
  opt Under 12 hours to start (manual confirm screens)
    UI-->>A: 「参加者全員に直接確認しましたか？」 (Did you confirm directly with all participants?)
    alt Cancel
      UI-->>A: Do not send
    end
  end
  alt PlanPanel (auto-proposal)
    UI->>RH: POST startAt, proposalOnly: true (no expectedStatus / expectedSequence)
  else CandidateList, BookingControls, BookingManagementClient
    UI->>RH: POST startAt, expectedStatus, expectedSequence[, directlyConfirmed]
  end
  RH->>AH: Check session and role
  alt Not signed in
    RH-->>UI: 401
  else Not ADMIN
    RH-->>UI: 403
  end
  RH->>Z: safeParse(body)
  alt Invalid date format or not on 5-min ticks
    RH-->>UI: 400
  end
  RH->>DB: BEGIN (Serializable)
  RH->>DB: Get Recording, participants, team members
  alt Does not exist or aborted (CANCELLED)
    RH-->>UI: 409
  else Does not match the fixed team's 4 speakers
    RH-->>UI: 409
  else proposalOnly but not DRAFT, expectedStatus mismatch, or expectedSequence mismatch
    RH-->>UI: 409 Changed by another admin, refresh the screen
  end
  RH->>PL: loadContext(tx, id) (recompute with confirmed slots excluding this session)
  PL->>DB: Project, availability, other CONFIRMED, Attempt
  alt Target period not set
    RH-->>UI: 409
  end
  alt Start in the past, or under 12 hours (with proposalOnly or without directlyConfirmed)
    RH-->>UI: 409 Confirm directly, then confirm manually
  end
  RH->>PL: options(ctx, rec, now, startAt) (evaluate only the single slot at the exact time)
  alt Not a valid candidate (outside period, speakers unavailable, overlapping recording, 5-min break, 6 per day, already completed)
    RH-->>UI: 409 Booking conditions not met
  end
  RH->>PL: coverage(ctx, speakers, start, end)
  alt Non-speaker ADMINs cannot supervise the whole time
    RH-->>UI: 409 Not enough supervising admins
  end
  RH->>DB: UPDATE status CONFIRMED, confirmedStartAt / EndAt, supervisorIds, buffer 0, calendarSequence + 1
  RH->>DB: COMMIT
  alt Serialization failure (P2034)
    RH-->>UI: 409 Conflict with another operation
  end
  RH-->>UI: 200 updated Recording
  UI->>UI: router.refresh()
```

</description>
</details>

### 5.7 Cancel, Abort, and Resume

Both `BookingControls` and `BookingManagementClient` send the displayed `calendarSequence` as `expectedSequence`. The API currently accepts requests without it and skips the revision check, so a stale request can cancel a newer booking ([#23](https://github.com/human-ai-lab/multitalker-recorder/issues/23)).

Abort and resume do not check the displayed status or revision. A stale screen can therefore clear a booking that another admin just confirmed or changed ([#22](https://github.com/human-ai-lab/multitalker-recorder/issues/22)).

<details>
<summary>Sequence diagram: cancelling a booking (DELETE booking) and abort / resume (POST status)</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  actor A as Admin
  participant UI as Browser (BookingControls , BookingManagementClient)
  participant RH as Route Handler
  participant AH as requireApiAdmin
  participant Z as cancelBookingSchema / recordingStatusSchema
  participant DB as PostgreSQL (Prisma)

  alt Cancel booking (back to rescheduling)
    A->>UI: 「予約をキャンセル」 (Cancel booking) → confirm
    UI->>RH: DELETE /api/recordings/[id]/booking { expectedSequence }
    RH->>AH: Check session and role
    break Not signed in / not ADMIN
      RH-->>UI: 401 / 403
    end
    RH->>Z: Validate cancellation body
    break Invalid body
      RH-->>UI: 400
    end
    RH->>DB: updateMany where CONFIRMED, no successful Attempt and sequence matches if supplied
    alt One row updated
      Note over DB: Set DRAFT, clear confirmed times and supervisors, increment calendarSequence
      RH-->>UI: 200 status DRAFT
    else No rows updated
      opt expectedSequence supplied
        RH->>DB: Read current calendarSequence
      end
      alt Current revision differs from expectedSequence
        RH-->>UI: 409 Booking changed, refresh the screen
      else No revision mismatch detected
        RH-->>UI: 409 No cancellable booking
      end
    end
  else Abort (excluded from rescheduling) / resume
    A->>UI: 「中止」 (Abort) or 「調整中に戻す」 (Back to scheduling) → confirm
    UI->>RH: POST /api/recordings/[id]/status (status CANCELLED or DRAFT)
    RH->>AH: Check session and role
    alt Not signed in / not ADMIN
      RH-->>UI: 401 / 403
    end
    RH->>Z: safeParse(body)
    alt Invalid status
      RH-->>UI: 400
    end
    RH->>DB: updateMany (no successful Attempt) → given status, clear confirmed time and supervisors, calendarSequence + 1
    alt 0 rows (completed)
      RH-->>UI: 409
    end
    RH-->>UI: 200
  end
  UI->>UI: router.refresh()
  Note over UI,DB: Sessions returned to DRAFT are included in proposals again the next time /admin/plan is shown
```

</description>
</details>

### 5.8 Registering Recording Results

Results are entered by an admin on `/admin/plan` or sent by the recording server via API. Both call `recordResult` in `lib/recorder.ts` inside a Serializable transaction.

<details>
<summary>Sequence diagram: registering results from the admin screen (POST /api/admin/plan action result)</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  actor A as Admin
  participant UI as PlanPanel (rows with pending results)
  participant RH as Route Handler<br>/api/admin/plan
  participant AH as requireApiAdmin
  participant Z as planActionSchema
  participant RC as lib/recorder.ts recordResult
  participant DB as PostgreSQL (Prisma)

  A->>UI: 「完了」 (Completed) or 「再収録」 (Retake) with a memo → confirm
  UI->>RH: POST action result, id, start (confirmed start time), success, memo
  RH->>AH: Check session and role
  alt Not signed in / not ADMIN
    RH-->>UI: 401 / 403
  end
  RH->>Z: safeParse(body)
  alt Validation error
    RH-->>UI: 400
  end
  RH->>DB: BEGIN (Serializable)
  RH->>RC: recordResult(tx, data)
  RC->>DB: Get Recording, participants, Topic
  alt Topic not registered
    RC-->>UI: 409
  else Not CONFIRMED, or start time differs from the screen
    RC-->>UI: 409 Booking has changed
  else Before the booking ends
    RC-->>UI: 409
  end
  RC->>DB: Create Attempt (speakers, time, success, memo)
  alt Completed
    RC->>DB: Recording stays CONFIRMED (progress +1)
  else Retake
    RC->>DB: Back to DRAFT, clear confirmed time and supervisors, calendarSequence + 1
  end
  RH->>DB: COMMIT
  RH-->>UI: 200
  Note over RC,DB: Failed sessions also remain as Attempts and count toward the daily limit and occupied intervals in loadContext
```

</description>
</details>

An identical retransmission returns the existing Attempt ID without changing the Recording, even for a previously failed attempt. Only a **new** result with `status: "retry"` records an unsuccessful attempt and returns the Recording to `DRAFT`.

<details>
<summary>Sequence diagram: recording server integration (/api/recorder/sessions)</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  participant R as Recording server
  participant RH as Route Handler<br>/api/recorder/sessions
  participant RQ as lib/recorder.ts requireRecorder
  participant Z as recorderDate , recorderResult
  participant RC as recordResult
  participant DB as PostgreSQL (Prisma)

  R->>RH: GET ?date=YYYY-MM-DD (Authorization Bearer RECORDER_API_TOKEN)
  RH->>RQ: Constant-time token comparison
  alt Not set, under 32 chars, or mismatch
    RH-->>R: 401
  end
  RH->>Z: recorderDate.safeParse
  alt Invalid date
    RH-->>R: 400
  end
  RH->>DB: Recordings on that JST day that are CONFIRMED, have no successful Attempt, have a topic, and have a team and number
  RH-->>R: 200 sessions (sessionId, team, sessionNumber, startTime, participants, topicId, version)
  Note over RH: version is a SHA-256 of id, calendarSequence, confirmed time, team, speakers, topic

  R->>RH: POST /[id]/result (recordingId, startTime, version, status, durationSeconds)
  RH->>RQ: Check token
  alt Mismatch
    RH-->>R: 401
  end
  RH->>Z: recorderResult.safeParse (strict)
  alt Invalid
    RH-->>R: 400
  end
  RH->>DB: BEGIN (Serializable)
  RH->>RC: recordResult(tx, data, source)
  RC->>DB: Look up Attempt by localRecordingId (request recordingId)
  alt Identical retransmission
    RC-->>RH: Return existing Attempt without writing
    RH-->>R: 200 existing Attempt id
  else Same recordingId with different content
    RH-->>R: 409
  else New recordingId
    RC->>DB: Read Recording, topic and participants
    alt Missing topic, unconfirmed booking or start time / version mismatch
      RH-->>R: 409 Check manually
    else Before the booking ends
      RH-->>R: 425 Resend after it ends
    else Valid new result
      RC->>DB: Create Attempt
      alt Unique constraint violation (P2002)
        RH-->>R: 409
      else Attempt created
        alt status = retry
          RC->>DB: Set DRAFT, clear confirmed times and supervisors, increment calendarSequence
        else status = completed
          RC->>DB: Update timestamp and keep CONFIRMED
        end
        RH->>DB: COMMIT
        RH-->>R: 200 new Attempt id
      end
    end
  end
```

</description>
</details>

### 5.9 Calendar and Notifications

Reminder delivery precedes log creation. Overlapping runs or a failure to log a sent message can cause duplicate reminders ([#25](https://github.com/human-ai-lab/multitalker-recorder/issues/25)).

<details>
<summary>Sequence diagram: admin calendar (GET /api/admin/calendar)</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  actor A as Admin
  participant UI as AdminCalendar
  participant RH as Route Handler<br>/api/admin/calendar
  participant AH as requireApiAdmin
  participant BK as lib/booking.ts
  participant DB as PostgreSQL (Prisma)

  A->>UI: Filter by period, user, team, Recording
  UI->>RH: GET ?from&to&userId&teamId&recordingId
  RH->>AH: Check session and role
  alt Not signed in / not ADMIN
    RH-->>UI: 401 / 403
  end
  RH->>DB: User, Team, Recording, CONFIRMED in the period
  RH->>DB: Availability of the filtered targets
  RH->>BK: computeGlobalOverlapPairs (overlaps between confirmed slots)
  RH-->>UI: 200 users, teams, availabilities, confirmedRecordings (with overlap info)
```

</description>
</details>

<details>
<summary>Sequence diagram: reminders (POST /api/cron/reminders)</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  participant C as Admin 「今すぐ実行」 (Run now) in NotificationsClient, or external scheduler
  participant RH as Route Handler<br>/api/cron/reminders
  participant NS as lib/notification-service.ts
  participant RM as lib/reminders.ts
  participant M as lib/mailer.ts , lib/ics.ts
  participant DB as PostgreSQL (Prisma)

  C->>RH: GET or POST (CRON_SECRET or admin session)
  alt Neither present
    RH-->>C: 401
  end
  RH->>NS: runDueReminders(now)
  NS->>DB: CONFIRMED starting within 24 hours and sent logs
  loop For each recording
    NS->>RM: getDueReminderTypes (unsent among 24 h before / 1 h before)
    NS->>M: generateRecordingIcs and sendMail (SKIPPED if SMTP not configured)
    NS->>DB: Create NotificationLog
  end
  RH-->>C: 200 checkedCount, sentCount, skippedCount, failedCount
```

</description>
</details>

- `vercel.json` has no Cron configuration. Because email delivery and reminders are not required for the initial release, sending happens only by manual run from `/admin/notifications` or by an external call with `CRON_SECRET`. Notification bodies contain title, time, location and notes, never the topic.

## 6. Session State Transitions

<details>
<summary>State diagram: Recording status</summary>
<description>

```mermaid
stateDiagram-v2
  state "Completed (CONFIRMED + successful Attempt)" as Completed
  [*] --> DRAFT : POST /api/recordings
  DRAFT --> CONFIRMED : POST booking (approve proposal / manual confirm)
  CONFIRMED --> CONFIRMED : POST booking (reschedule)
  CONFIRMED --> DRAFT : DELETE booking (cancel booking)
  CONFIRMED --> DRAFT : Result 「再収録」 (retake)
  CONFIRMED --> Completed : Result 「完了」 (completed)
  DRAFT --> CANCELLED : POST status CANCELLED (abort)
  CONFIRMED --> CANCELLED : POST status CANCELLED (abort)
  CANCELLED --> DRAFT : POST status DRAFT (resume)
  DRAFT --> [*] : DELETE /api/recordings/[id] (no recording history)
  CANCELLED --> [*] : DELETE /api/recordings/[id] (no recording history)
  Completed --> [*]
```

</description>
</details>

- "Completed" is not a separate status; it is a `CONFIRMED` session that has a successful `Attempt`. After completion, cancel, abort, reschedule and topic changes return 409.
- `calendarSequence` increments by 1 on every confirm, reschedule, cancel, abort and retake. It is used to match the recording server's `version` and the confirm API's `expectedSequence`.

## 7. Error Response Quick Reference

| Code | Meaning | Main sources | UI response |
| --- | --- | --- | --- |
| 400 | Invalid JSON or input (zod) | All APIs | Show message and re-enter |
| 401 | Not signed in; missing recording server or scheduled job credentials | `requireApiAuth`, `requireRecorder`, cron | Sign in again |
| 403 | Admin permission required | `requireApiAdmin` | — |
| 404 | Not found, or someone else's availability | `/api/availabilities/[id]`, `/api/recordings/[id]`, teams, users | Reload the list |
| 409 | Constraint violation, operation from a stale screen, concurrent update (P2034) | Confirm, cancel, abort, create, teams, demotion, plan, results | Refresh and retry |
| 425 | Result sent before the booking ends | `/api/recorder/sessions/[id]/result` | Recording server resends after it ends |
