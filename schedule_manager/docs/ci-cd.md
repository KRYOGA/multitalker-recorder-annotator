# Recording CI/CD

[GitHub Actions](../../.github/workflows/ci.yml) controls the order of verification and deployment. **By default only CI runs.** Preview and Production must each be enabled explicitly. Branch protection on GitHub and cloud-side settings must be configured separately.

| Event | Behavior after verification succeeds |
| --- | --- |
| PR from `feature/*` or `fix/*` into `dev` | Shows verification results. No deployment |
| Push to `dev` | If `PREVIEW_CD=true`, updates the Preview DB and publishes Preview |
| PR from `dev` into `main` in the same repository | Verification only. The admin personally checks Preview and merges |
| Push to `main` | If `PRODUCTION_CD=true`, encrypted backup, DB update, production release, and tag creation |

Both apps are verified even when only the recording server changes. On push, deployment runs only if `schedule_manager/`, `.github/`, or `docs/api/` changed. The first push and manual runs are not restricted by the diff. For environments that enable the recorder integration, also set the [integration token](../../docs/schedule.md).

Verification uses Node.js 22, a disposable PostgreSQL 16, and an empty test schema. It runs `npm ci`, Prisma Client generation, migrations, a schema diff, the target-detection tests, lint, type checking, Vitest including DB integration tests, and a production build. Cloud secrets are never passed to PRs.

## Initial setup

<details>
<summary>1. Check CI on GitHub and protect main</summary>
<description>

1. Enable Actions in the target repository and confirm that `recording-check` succeeds on a push to `dev` that includes the workflow.
2. To allow only PRs from dev into main, set the repository variable `REQUIRE_DEV_PR` to `true`. Load [main.json](../../.github/rulesets/main.json) via "Import a ruleset" under Rulesets, check for overlap with existing rules, and enable it. It requires a PR, required checks against the latest base, and resolved review conversations, and forbids direct pushes, deletion, and force pushes. As this is solo development, the required number of approvals from others is 0. Auto-merge is not used.
3. If the histories of the two branches diverge, merge `main` into `dev` and re-verify. For the first time, create the PR from the dev → main comparison. Until the workflow is on `main`, manual runs from the default branch may not be available.

For private repositories, the availability of [Rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets) and [Environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments) depends on your plan. If the controls you need are unavailable, keep CD disabled. Do not publish materials containing real topics.

</description>
</details>

<details>
<summary>2. Separate Preview and Production targets</summary>
<description>

- Prepare separate Neon endpoints as described in the [production setup plan](deployment.md). Never copy real data into Preview. Set Node.js on Vercel to 22.x.
- Register `DATABASE_URL` (pooled connection), `AUTH_SECRET`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, and `ADMIN_EMAILS` for both Vercel Preview and Production. Use per-environment values that the CLI's [vercel pull](https://vercel.com/docs/cli/pull) can fetch. Give Preview a fixed URL, set it in the GitHub repository variable `SCHEDULE_PREVIEW_URL` (e.g. `https://preview.schedule.example.org`, bare HTTPS origin with no path or credentials), and register a Google callback URI for each environment. Each Preview deployment is aliased to `SCHEDULE_PREVIEW_URL` automatically.
- Avoid running alongside automatic Git deployments. To prevent a release on the initial import, create the Vercel project without connecting Git first. [vercel.json](../vercel.json) also disables [automatic Git deployments](https://vercel.com/docs/project-configuration/git-configuration). All releases go through the Actions [build and deploy](https://vercel.com/docs/cli/build) path.
- Create `preview` and `production` in GitHub Environments, allowing only `dev` and only `main` respectively. Register the following values in each Environment's Secrets. Do not share production credentials across the whole repository.

| Secret | Content |
| --- | --- |
| `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` | Owner ID and project ID of the deployment target |
| `VERCEL_TOKEN` | CLI token for the target environment. To isolate permissions, also separate the Vercel projects and token scopes |
| `DIRECT_URL` | Direct connection URL of the target Neon DB. Use the standard URL with `sslmode=verify-full` |
| `BACKUP_PUBLIC_KEY` | production only. A single ASCII-armored GPG public key usable for encryption. Never register the private key on GitHub |

Set `PREVIEW_DB_HOST` and `PRODUCTION_DB_HOST` as repository variables. Enter only the direct-connection hostname for each, e.g. `ep-preview.example.neon.tech`. The job stops before updating the DB if the hosts are the same, the branch is wrong, or the target DB name or pooled host does not match.

</description>
</details>

<details>
<summary>3. Enable Preview first, then Production</summary>
<description>

1. Set only the repository variable `PREVIEW_CD` to `true` and check Preview on the next push to `dev`. For a manual run, specify the target branch in "Recording CI" under Actions.
2. On Preview, check login, permissions, schedule registration, and re-recording. Also check what research members can see, key storage, and the Neon restore window.
3. Set `PRODUCTION_CD` to `true` and have the admin merge the PR. In Actions, confirm the build, backup, migration, and release of the same commit. A successful production commit is tagged `production-<first 12 chars of SHA>`. Creating the tag requires contents write permission for Actions.
4. Run the [smoke test](deployment.md#pre-release-checks) on the production URL. If something goes wrong, set the corresponding CD variable to `false` and check any runs in progress. Changing the variable alone does not stop running jobs.

</description>
</details>

## Production cutover and health checks

<details>
<summary>Set a fixed URL and check availability on release and on demand</summary>
<description>

1. Set the production fixed URL in the GitHub repository variable `SCHEDULE_PRODUCTION_URL`, e.g. `https://schedule.example.org`. Do not include a path or credentials. If the candidate URL is protected by Vercel, register [VERCEL_AUTOMATION_BYPASS_SECRET](https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/protection-bypass-automation) as a Secret in the production environment. It is used only for requests to the candidate URL.
2. In production, a candidate is created with [--prod --skip-domain](https://vercel.com/docs/cli/deploy) and checked in order: `/api/health` (DB and auth settings), `/api/auth/providers` (Google provider registration), then `/login`. If the candidate fails, the domain is not switched. Because the DB update completes first, make only changes compatible with the previous version.
3. On success, [vercel promote](https://vercel.com/docs/cli/promote) switches the domain, and the fixed URL is rechecked without bypassing protection. A failure after the switch stops tag creation. It is not rolled back automatically, so check DB compatibility and, if needed, roll back to the last good production deployment in Vercel.
4. To check manually, place [Schedule availability](../../.github/workflows/schedule-health.yml) on the default branch and choose **Actions → Schedule availability → Run workflow** on GitHub. It does not run on a schedule. On failure it retries after waiting 5 and 10 seconds, and the job fails after 3 failures.
5. To check only the DB and auth settings without GitHub Actions, open `/api/health` on the production URL. A healthy response is HTTP 200 with `{"status":"ok"}`. On HTTP 503 or a timeout, follow [troubleshooting](deployment.md#troubleshooting-500-errors).

</description>
</details>

## Backup and recovery

<details>
<summary>Restore testing before release and incident response</summary>
<description>

Right before a production deployment, `pg_dump` of the same major version as the DB is used (PostgreSQL 14–18). The encrypted `recording.dump.gpg` is kept as an Actions artifact for 14 days. If taking or storing the backup fails, the DB is not updated. Changes on days without a deployment are not protected by this method, so configure the Neon restore window separately.

To create the encryption key, run `gpg --full-generate-key` on an admin machine and choose a key capable of encryption. Register only the public key from `gpg --armor --export <key fingerprint>`; the recovery owner keeps the private key safe.

For a restore test, download and extract the artifact from the relevant run and prepare an empty verification DB of the same major version. In the command below, use the verification DB's direct connection URL for `RESTORE_DATABASE_URL`.

```bash
set -eo pipefail
gpg --decrypt recording.dump.gpg | pg_restore --exit-on-error --no-owner --no-acl --dbname="${RESTORE_DATABASE_URL:?}"
```

After restoring, compare the counts and latest timestamps of users, bookings, and recording results. Rolling back the app does not roll back the DB. If a release fails, first check which migrations were applied and choose a compatible existing deployment. To restore the DB, stop updates, verify the restore target, then switch. If only tag creation failed, confirm the release went out and rerun only the failed job.

</description>
</details>
