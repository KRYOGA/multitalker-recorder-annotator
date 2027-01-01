# Speaker review

After the recorder has reported a successful scheduled take, align it and generate a draft with multitalker-annotator's tools.asr_draft. Import once from a trusted machine with ffmpeg and Node.js. Run from schedule_manager with DATABASE_URL set to the intended database and the Prisma migration applied.

```sh
npm run db:generate
node scripts/import-reviews.mjs /path/to/recordings/SESSION
# For a pilot draft instead
node scripts/import-reviews.mjs /path/to/recordings/SESSION /path/to/PILOT/P1/draft.json
```

**Data handling** — Only import into a database approved for research audio and text, including its backups. The command copies mono MP3 excerpts, timing and ASR text into PostgreSQL. A speaker's microphone may contain overlapping voices. No full recording is served. Corrections stay in the scheduler and do not overwrite the annotator files.

The importer checks session.json against the successful attempt, device mapping and alignment fingerprint. It requires speech for each participant and refuses duplicate imports. It creates all reviews in one transaction. Each speaker opens /reviews, checks each segment and submits once. Confirming a segment stores the reviewed text and time separately from the original. Unconfirmed edits are not saved.

For the integration test, use a disposable local database with a schema named review_test_ followed by digits. Run npm run db:deploy and npm run test -- speaker-review with that DATABASE_URL and ffmpeg on PATH.
