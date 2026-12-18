import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { pathToFileURL } from "node:url";

function connection(value) {
  // Do not echo invalid URLs in the Actions log.
  if (!URL.canParse(value))
    throw Error("Database connection string is missing or invalid.");
  const url = new URL(value);
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !url.hostname.endsWith(".neon.tech") ||
    !url.password ||
    url.pathname.length < 2 ||
    !["require", "verify-full"].includes(url.searchParams.get("sslmode")) ||
    [...url.searchParams.keys()].some(
      (k) =>
        ![
          "sslmode",
          "channel_binding",
          "connect_timeout",
          "pool_timeout",
          "connection_limit",
          "pgbouncer",
        ].includes(k),
    ) ||
    url.searchParams.getAll("sslmode").length !== 1
  ) {
    throw Error(
      "Use a standard Neon URL with TLS and no host or schema overrides.",
    );
  }
  return url;
}

export function verify(env, runtime) {
  const {
    PREVIEW_DB_HOST: preview,
    PRODUCTION_DB_HOST: production,
    TARGET: target,
  } = env;
  const expected = target === "production" ? production : preview;
  if (
    !preview ||
    !production ||
    preview === production ||
    !["production", "preview"].includes(target) ||
    env.GITHUB_REF !==
      (target === "production" ? "refs/heads/main" : "refs/heads/dev")
  ) {
    throw Error("Branch or database isolation check failed.");
  }
  const direct = connection(env.DIRECT_URL);
  const pooled = connection(runtime.DATABASE_URL);
  if (
    direct.hostname !== expected ||
    direct.hostname.includes("-pooler.") ||
    pooled.hostname !== expected.replace(".", "-pooler.") ||
    direct.pathname !== pooled.pathname
  ) {
    throw Error(
      "Migration and application must point to the same expected Neon database.",
    );
  }
  for (const key of [
    "AUTH_SECRET",
    "AUTH_GOOGLE_ID",
    "AUTH_GOOGLE_SECRET",
    "ADMIN_EMAILS",
  ]) {
    if (!runtime[key]?.trim()) throw Error("Missing Vercel variable: " + key);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = ".vercel/.env." + process.env.TARGET + ".local";
  verify(process.env, parseEnv(readFileSync(file, "utf8")));
}
