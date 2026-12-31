****# Recording scheduling and recording workflow

Seven speakers form seven fixed teams, and each team records 12 sessions. The goal is **to complete all 84 sessions and collect 28 hours of net audio**. This plan exceeds the minimum target of 26 hours.

This document describes the operation this study aims for; it is not a list of implemented features. See the [README](../README.md) for functional requirements and the [production setup plan](deployment.md) for how the app is published.

## 1. Overall flow

| Stage | Who | Action and result |
| --- | --- | --- |
| Planning | Admin | Sets the project's recording period and registers speakers, teams, and topics. |
| Availability input | Speakers and attending admins | Register the time slots they are available in the calendar. |
| Schedule proposal | System | Each time the recording plan is shown or refreshed, loads the latest availability, keeps confirmed bookings, and recalculates the unconfirmed sessions. |
| Confirmation | Admin | Reviews the proposed date/time, speakers, and attending admin, and approves the schedules that can go ahead. |
| Recording | 4 speakers and the attending admin | Meet at the confirmed time and record 20 minutes per session. |
| Result entry | Admin | Records the result of each session and an optional memo. Sessions that need re-recording are rescheduled. |

## 2. Recording plan and topics

Plans are managed per project. This study covers a single project; sharing availability or resolving conflicts across multiple projects is out of scope.

<details>
<summary>Fixed team composition and per-speaker load</summary>
<description>

The admin registers the following seven teams manually. Teams can record in any order, and each team can proceed up to 12 sessions without waiting for other teams.

| Team | Speakers (4) | Sessions per team | Total audio per team |
| :--- | :--- | :--- | :--- |
| **Team 1** | A, B, C, D | 12 | 4.0 hours (240 min) |
| **Team 2** | A, B, E, F | 12 | 4.0 hours (240 min) |
| **Team 3** | A, C, E, G | 12 | 4.0 hours (240 min) |
| **Team 4** | A, D, F, G | 12 | 4.0 hours (240 min) |
| **Team 5** | B, C, F, G | 12 | 4.0 hours (240 min) |
| **Team 6** | B, D, E, G | 12 | 4.0 hours (240 min) |
| **Team 7** | C, D, E, F | 12 | 4.0 hours (240 min) |

Each speaker belongs to four teams, and every pair of speakers shares two teams. Each speaker's target is 48 sessions, 48 topics, and 16 hours of net audio. Re-recordings increase the actual number of sessions attended.

</description>
</details>

Following the [pre-assignment table](topics.md), the admin registers a topic name and description in the app for each combination of team and session number. All 84 sessions get distinct topics, and the same assignment is kept through schedule changes and re-recordings.

Topic names and descriptions are visible to admins only. They are not included in participant-facing screens, APIs, or notifications. Facilitator explanations are handled by the organizers; the app does not assign a facilitator.

## 3. Availability and matching

Speakers and attending admins register their free time within the target period in Japan time (Asia/Tokyo). Start and end times are in 10-minute steps, and each slot must be at least 20 minutes long. Only slots between 09:00 and 22:00 on the same day can be registered; late-night hours (22:00 to 09:00 the next day) and slots that cross midnight are excluded from recording. Multiple slots can be registered, and there is no need to enter them again for each team.

<details>
<summary>Conditions for a recording candidate</summary>
<description>

- All four speakers of the fixed team, plus at least one admin other than those four, must be available at all times. Even if a speaker has admin rights, they cannot also serve as the attending admin for that session. Admins may take turns.
- Recordings start in 5-minute steps. A single session is enough for a meetup. Setup and cleanup are not included in scheduling.
- Simultaneous recordings are not allowed. Even when switching teams, keep a break of at least 5 minutes between sessions.
- Each speaker may record at most 6 sessions per day across all teams. Count the day's completed, confirmed, and proposed sessions without duplicates, including sessions that were held but failed.
- From each team's target of 12, exclude completed and confirmed sessions, and do not assign the same session to more than one slot.

For example, six consecutive recordings starting at 13:00 take 120 minutes of net recording plus 25 minutes for five breaks, ending at 15:25. Since availability is registered in 10-minute steps, a slot from 13:00 to 15:30 is required.

</description>
</details>

### Schedule priority

All teams are compared together. When the higher-priority criteria are equal, the next criterion is used.

1. Maximize the total number of sessions that can be recorded.
2. Minimize the number of speaker meetups. Attending on the same day with a gap in between is allowed; the number of meetups is the sum of each speaker's attendance days.
3. Finish the last recording as early as possible.
4. Shorten unnecessary waiting time between sessions.

## 4. Confirming, changing, and canceling schedules

**As a rule, an admin confirms a schedule at least 12 hours before the recording starts.** Automatic proposals exclude slots that start less than 12 hours ahead. If the deadline has passed at approval time, an admin who has checked directly with all participants may still confirm manually as an exception. Attendance, no-overlap, break, and daily-limit rules still apply.

Participants can edit their availability after confirmation. If a change means a confirmed slot is no longer covered, the app shows a warning and prompts them to contact an admin directly. Bookings are never canceled automatically; an admin either changes the booking or cancels it and returns it to rescheduling. Automatic Slack notifications are a future consideration.

## 5. Recording results and re-recording

For each session, an admin records either 「完了」 (Completed) or 「再収録」 (Re-record). Each session has an optional memo field for notes such as equipment problems or points to watch next time. A session is not marked complete just because its time has passed.

**Example:** If the same team records six times in one day and only the third fails, progress increases by 5. Since all four speakers have reached the daily limit, the third session is re-recorded on a later day with the same team and the same topic. One session is added when it succeeds.

## 6. Admin dashboard

<details>
<summary>Ten items for progress, schedule, and coordination status</summary>
<description>

| Item | Example / how it is counted |
| --- | --- |
| Overall progress | 42 of 84 completed (50%) |
| Total recording time | 42 completed × 20 min = 14 hours / 28 hours |
| Confirmed, not yet recorded | 12 sessions, including confirmed re-recordings |
| Unscheduled | 30 sessions, including candidates awaiting admin approval |
| Awaiting re-recording | 3 of the 30 unscheduled sessions; not added to the totals again |
| Recording time per speaker | Sessions completed by each speaker × 20 min. Target is 16 hours each |
| Progress per team | Completed sessions per team / 12 |
| Upcoming recordings | Confirmed date/time, team, attending admin |
| People without availability | List of people who have not registered free time in the target period |
| Matching candidates | Proposed schedules awaiting admin approval |

</description>
</details>
