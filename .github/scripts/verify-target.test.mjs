import assert from "node:assert/strict";
import test from "node:test";
import { verify } from "./verify-target.mjs";
const env = {
  TARGET: "preview",
  GITHUB_REF: "refs/heads/dev",
  PREVIEW_DB_HOST: "ep-dev.example.neon.tech",
  PRODUCTION_DB_HOST: "ep-prod.example.neon.tech",
  DIRECT_URL:
    "postgresql://ci:test@ep-dev.example.neon.tech/db?sslmode=verify-full",
};
const runtime = {
  DATABASE_URL: env.DIRECT_URL.replace("dev.", "dev-pooler."),
  AUTH_SECRET: "test",
  AUTH_GOOGLE_ID: "test",
  AUTH_GOOGLE_SECRET: "test",
  ADMIN_EMAILS: "user@example.test",
};
test("accept isolated preview and production pairs", () => {
  verify(env, runtime);
  verify(
    {
      ...env,
      TARGET: "production",
      GITHUB_REF: "refs/heads/main",
      DIRECT_URL: env.DIRECT_URL.replace("ep-dev", "ep-prod"),
    },
    {
      ...runtime,
      DATABASE_URL: runtime.DATABASE_URL.replace("ep-dev", "ep-prod"),
    },
  );
});
test("reject wrong branch, shared hosts, secrets and URL overrides", () => {
  for (const change of [
    { GITHUB_REF: "refs/heads/main" },
    { DIRECT_URL: env.DIRECT_URL.replace("ep-dev", "ep-prod") },
    { PRODUCTION_DB_HOST: env.PREVIEW_DB_HOST },
    { DIRECT_URL: env.DIRECT_URL.replace("sslmode=verify-full", "sslmode=require") },
    { DIRECT_URL: env.DIRECT_URL + "&host=elsewhere" },
    { DIRECT_URL: env.DIRECT_URL + "&sslmode=disable" },
  ]) {
    assert.throws(() => verify({ ...env, ...change }, runtime));
  }
  for (const change of [
    { AUTH_SECRET: "" },
    { DATABASE_URL: runtime.DATABASE_URL.replace("/db", "/other") },
    { DATABASE_URL: env.DIRECT_URL },
  ])
    assert.throws(() => verify(env, { ...runtime, ...change }));
});
