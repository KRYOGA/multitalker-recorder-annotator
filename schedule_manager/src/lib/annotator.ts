import { createHmac, randomUUID } from "node:crypto";
import { UserRole } from "@prisma/client";
import { sameSitePathSchema } from "./validation";

// Sign-in hand-off to the annotator (human-ai-lab/multitalker-annotator).
// Google credentials stay in this app: the annotator receives a short-lived
// HS256 token and checks it with tools/jwtlite.py.

export const LAUNCH_TOKEN_SECONDS = 60;
export const MIN_SECRET_LENGTH = 32;
export const LAUNCH_ROLES: UserRole[] = [UserRole.ANNOTATOR, UserRole.ADMIN];

// The annotator's random value for this sign-in; echoed back as the nonce.
const STATE_RE = /^[A-Za-z0-9._~-]{16,256}$/;

export function isValidState(state: string | null): state is string {
  return !!state && STATE_RE.test(state);
}

function exactUrl(value: string): URL | null {
  try {
    const u = new URL(value);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (u.username || u.password || u.search || u.hash) return null;
    return u;
  } catch {
    return null;
  }
}

/**
 * The return address must match one of ANNOTATOR_RETURN_URLS exactly
 * (comma-separated callback URLs), so the launch can never be an open redirect.
 */
export function allowedReturn(
  value: string | null,
  allowlist: string | undefined,
): URL | null {
  const target = value ? exactUrl(value) : null;
  if (!target) return null;
  const allowed = (allowlist ?? "")
    .split(",")
    .map((s) => exactUrl(s.trim()))
    .filter((u): u is URL => !!u);
  return allowed.some((u) => u.href === target.href) ? target : null;
}

/** A path on this site to return to after signing in, never another site. */
export function safeNextPath(next: unknown): string {
  const parsed = sameSitePathSchema.safeParse(next);
  return parsed.success ? parsed.data : "/";
}

const b64url = (data: string | Buffer) =>
  Buffer.from(data).toString("base64url");

export function signLaunchToken(claims: Record<string, unknown>, secret: string) {
  const head = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify(claims));
  const mac = createHmac("sha256", secret).update(`${head}.${body}`).digest();
  return `${head}.${body}.${b64url(mac)}`;
}

export function launchClaims(
  user: { id: string; role: UserRole; name?: string | null; email?: string | null },
  returnUrl: URL,
  state: string,
  nowMs = Date.now(),
) {
  const iat = Math.floor(nowMs / 1000);
  return {
    sub: user.id,
    email: user.email ?? "",
    name: user.name ?? "",
    role: user.role,
    // The annotator's own public address, so a token for one deployment
    // cannot be used on another.
    aud: returnUrl.origin,
    iat,
    exp: iat + LAUNCH_TOKEN_SECONDS,
    jti: randomUUID(),
    nonce: state,
  };
}
