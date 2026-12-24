# Running Recording independently of the development Mac

**Design for 24-hour operation.** The goal is that research team members can log in from a shared HTTPS URL and register and confirm schedules even when the developer's Mac is turned off. Functional requirements follow the [README](../README.md).

| Role | Used in production |
| --- | --- |
| Web UI and API | Next.js on Vercel |
| Persistence of schedules and users | PostgreSQL on Neon, connected via Prisma |
| Login | Auth.js with Google OAuth |
| Notifications | In the initial release, schedules are checked in the app. Slack integration is a future candidate |

Browsers access Vercel, and the server connects to Neon. The Mac, local Docker, and Cloudflare Tunnel are not part of the production traffic path. Using Vercel's fixed domain, no custom domain or Cloudflare setup is needed.

## Running on free tiers

- **Web** uses [Vercel Hobby](https://vercel.com/legal/terms) as long as the conditions for personal or non-commercial use are met. Use the fixed `*.vercel.app` URL; no custom domain purchase is needed.
- **DB** uses [Neon Free](https://neon.com/pricing) with [Scale to Zero](https://neon.com/docs/introduction/scale-to-zero) left enabled. It suspends automatically after 5 minutes of inactivity and starts on the next query. Do not add periodic requests to avoid the startup delay.
- **Health checks** run at production deploy time and when run manually. There is no scheduled monitoring, so no GitHub Actions minutes or DB wake-ups are consumed by it. Failures between checks are not reported automatically.
- **Usage**: check Neon compute and data transfer, Vercel usage, and [GitHub Actions minutes and storage](https://docs.github.com/en/billing/concepts/product-billing/github-actions). If Preview and production live in the same Neon project, their usage is combined. To avoid charges, do not enable paid overage.

The admin's recording plan screen recalculates every 30 seconds while it is displayed. When finished, close the tab or switch to another tab. Recording data continues to be stored on the recording Mac.

## Operating conditions and failure detection

- Production uses a fixed HTTPS URL, and the Google callback is also pinned to that host. Check the production domain's access settings so that users are not required to have a Vercel account.
- The [health check at release time and the manual health check](ci-cd.md#production-cutover-and-health-checks) verify the auth configuration and a DB read. They do not determine Google-side outages or whether individual users can log in or write.
- Production depends on a single DB. Outages caused by cloud failures or usage limits can happen. Zero-downtime guarantees and automatic failover to another region are not included.

## Deciding who can access the app

New Google accounts that are neither listed in `ADMIN_EMAILS` nor pre-registered by an admin are created with the `PENDING` role. Pending users are redirected to `/pending` and blocked from viewing Recordings, participant names, teams, topics, `/annotator/launch`, and protected APIs until an admin approves them from `/admin`.

Admins can pre-register users (email, optional name, and initial role) from `/admin` independently of the 7-speaker team limit. Once approved as `PARTICIPANT` or `ANNOTATOR`, users can view all Recordings and other participants' names (and `ANNOTATOR` can also sign in to the annotation tool). `ADMIN_EMAILS` designates initial admins (and cannot be demoted from the UI).

### Safe rollout order for the `PENDING` migrations

Flipping `"User"."role"`'s database default to `'PENDING'` before a `PENDING`-aware build serves all traffic can cause older instances to either fail to decode `PENDING` or treat unknown roles as `PARTICIPANT`. Roll out in two stages:

1. Apply `20261223000000_add_pending_role` (adds `'PENDING'` to the `UserRole` enum without changing the default) and deploy the `PENDING`-aware application build to all instances. The application adapter explicitly sets `role: PENDING` (or `ADMIN` for `ADMIN_EMAILS`) on new sign-ups, so unknown accounts are gated immediately.
2. After no older instances remain, apply `20261223000001_default_role_pending` (sets the column default to `'PENDING'`) and `20261224000000_unique_user_email_lower` (enforces case-insensitive email uniqueness). `/api/health` returns HTTP `503` until both the `'PENDING'` enum value and the `'PENDING'` column default are present.

<details>
<summary>1. Prepare the production database and environment variables</summary>
<description>

1. Create a production PostgreSQL database on Neon, in a region close to Vercel's execution region. Check the restore window, usage limits, and cost, and decide on an incident contact.
2. Set up a Next.js project on Vercel. GitHub Actions deploys `main` to production and `dev` to Preview. PRs from work branches run CI only. Prepare a separate DB and credentials for Preview testing. Locally, keep using Docker as before.
3. Register the following in Vercel's Production environment. Do not leave the values in the repository or logs.

| Environment variable | Value |
| --- | --- |
| `DATABASE_URL` | Pooled connection URL issued by Neon. Keep the SSL settings |
| `AUTH_SECRET` | A secret generated once for production only and stored safely. Do not change it on each redeploy |
| `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` | Credentials of the production Google OAuth client |
| `ADMIN_EMAILS` | Google email addresses of the initial admins. Comma-separated if more than one |

Applying migrations to a new DB does not move local data. To carry over existing data, pause updates, take a backup, test restoring it into a separate DB and reconciling record counts, and then switch over.

References: [Neon and Prisma](https://neon.com/docs/guides/prisma) and [Vercel environments](https://vercel.com/docs/deployments/environments).

</description>
</details>

<details>
<summary>2. Update the DB and deploy</summary>
<description>

1. In Google Cloud, add `https://<production-host>/api/auth/callback/google` to the authorized redirect URIs of the web application OAuth client. Make it match the production URL exactly, and check that the publishing settings allow the intended members to log in.
2. Configure branch protection and per-environment settings as described in [CI/CD and recovery](ci-cd.md).
3. Build a commit that passed CI with the Vercel CLI. In production, after storing the DB encrypted, apply migrations over a direct connection and then publish the same build.
4. Run the checks below on the production URL. For later DB changes, split adding and removing columns into separate releases so the app from before the switch keeps working.

References: [Google OAuth](https://developers.google.com/identity/protocols/oauth2/web-server) and [Prisma's guide to deploying on Vercel](https://www.prisma.io/docs/orm/prisma-client/deployment/serverless/deploy-to-vercel).

</description>
</details>

<details>
<summary>3. Do not set up email delivery in the initial release</summary>
<description>

Do not configure SMTP or scheduled reminder jobs. Participants check their latest bookings in the app. Email notifications, ICS attachments, and advance reminders are out of scope for the initial release.

No email is sent when a booking is confirmed, changed, canceled, or called off.

Slack notifications are not implemented. If they are introduced, the server should send a notification after a confirmation, change, cancellation, or call-off is saved. A failed send must not affect the booking, and only the notification should be retryable.

- To notify only the participants, link app users to Slack user IDs and send individual DMs with the [Slack Web API](https://docs.slack.dev/reference/methods/chat.postMessage/).
- If sharing with everyone in a fixed channel is acceptable, an [Incoming Webhook](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks) can be used. Limit posts to the type of change and a link to the app.
- If advance reminders become necessary, run them on a schedule in the cloud and reuse the [existing send-time logic](../src/lib/reminders.ts). Switching the delivery target to Slack requires implementation work.

</description>
</details>

## Pre-release checks

Prepare a test admin and a test participant, and check **with the development Mac turned off**, from a different device on a different network.

- [ ] Both can log in with Google from the production URL, and the participant has no admin rights.
- [ ] The participant can register free time, and the admin can review candidates and confirm a Recording.
- [ ] Date/times still match in Japan time after logging in again, and bookings remain after a redeploy.
- [ ] Bookings can be changed and canceled without SMTP configured, and the participant's screen shows the latest state.
- [ ] In the test environment, a DB failure can be detected, and a backup can be restored into a separate DB with bookings verified.

## Troubleshooting 500 errors

Record the time (JST) and the screen, then check the Vercel runtime logs, Neon status and connection limits, the production connection target, and the migration history. The login screen rendering alone does not prove the DB is healthy. After recovery, log in and verify that bookings can be read and written. Rolling the app back to an earlier deployment does not roll back the DB, so check schema compatibility first.
