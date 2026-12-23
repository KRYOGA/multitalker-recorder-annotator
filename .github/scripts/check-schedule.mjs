import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";

export function origin(value, candidate = false) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash || url.port ||
      (candidate && !url.hostname.endsWith(".vercel.app"))) {
    throw Error("Expected a bare HTTPS origin");
  }
  return url.origin;
}

export async function check(base, bypass, request = fetch) {
  const headers = bypass ? { "x-vercel-protection-bypass": bypass } : {};
  for (const path of ["/api/health", "/api/auth/providers", "/login"]) {
    const response = await request(base + path, {
      headers, signal: AbortSignal.timeout(15000), redirect: "error", cache: "no-store",
    });
    if (response.status !== 200) throw Error(path + " HTTP " + response.status);
    if (path === "/login") {
      if (!(await response.text()).includes("Recording Schedule Manager"))
        throw Error("Login page missing");
    } else {
      const data = await response.json();
      if (path === "/api/health" ? data.status !== "ok" : data.google?.id !== "google")
        throw Error("Unexpected response from " + path);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const candidate = process.argv[2] === "--candidate";
  const base = origin(process.env.SCHEDULE_URL, candidate);
  if (process.argv[2] !== "--validate") {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await check(base, candidate ? process.env.VERCEL_AUTOMATION_BYPASS_SECRET : undefined);
        console.log("Schedule database, Google provider and login page ready.");
        break;
      } catch (error) {
        // Never print response bodies, credentials or provider error details.
        console.error("Schedule check failed (attempt %d): %s", attempt,
          error.message.startsWith("/api/") || error.message.startsWith("/login HTTP")
            ? error.message : "unavailable or invalid response");
        if (attempt === 3) process.exitCode = 1;
        else await wait(attempt * 5000);
      }
    }
  }
}
