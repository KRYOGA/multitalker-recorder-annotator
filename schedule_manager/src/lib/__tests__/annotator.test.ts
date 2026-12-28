import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  allowedReturn,
  isValidState,
  launchClaims,
  safeNextPath,
  signLaunchToken,
} from "../annotator";

const user = vi.hoisted(() => ({ current: null as null | Record<string, unknown> }));
vi.mock("@/lib/auth-helpers", () => ({ getSessionUser: async () => user.current }));
import { GET } from "@/app/annotator/launch/route";

const SECRET = "s".repeat(32);
const CALLBACK = "https://annotate.lab.example/auth/callback";
const STATE = "abcdefghijklmnopqrstuvwxyz012345";

// The checks the annotator's tools/jwtlite.py makes.
function verify(token: string, secret: string) {
  const [head, body, mac] = token.split(".");
  expect(JSON.parse(Buffer.from(head, "base64url").toString())).toEqual({ alg: "HS256", typ: "JWT" });
  const want = createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url");
  expect(mac).toBe(want);
  return JSON.parse(Buffer.from(body, "base64url").toString());
}

function launch(query: string) {
  return GET(new NextRequest("https://schedule.lab.example/annotator/launch?" + query));
}
const query = `return=${encodeURIComponent(CALLBACK)}&state=${STATE}`;

afterEach(() => {
  vi.unstubAllEnvs();
  user.current = null;
});

describe("annotator sign-in hand-off", () => {
  it("signs a token the annotator accepts", () => {
    const claims = launchClaims(
      { id: "u1", role: "ANNOTATOR", name: "Aiko", email: "a@example.org" },
      new URL(CALLBACK),
      STATE,
      Date.UTC(2026, 11, 21),
    );
    const got = verify(signLaunchToken(claims, SECRET), SECRET);
    expect(got).toMatchObject({
      sub: "u1", role: "ANNOTATOR", name: "Aiko", email: "a@example.org",
      aud: "https://annotate.lab.example", nonce: STATE,
    });
    expect(got.exp - got.iat).toBe(60);
    expect(got.jti).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("only returns to an allowlisted callback", () => {
    const list = `${CALLBACK}, http://127.0.0.1:8765/auth/callback`;
    expect(allowedReturn(CALLBACK, list)?.href).toBe(CALLBACK);
    expect(allowedReturn("http://127.0.0.1:8765/auth/callback", list)).not.toBeNull();
    for (const bad of [
      "https://evil.example/auth/callback",
      CALLBACK + "?x=1",
      "https://annotate.lab.example/other",
      "javascript:alert(1)",
      "",
    ])
      expect(allowedReturn(bad, list)).toBeNull();
    expect(allowedReturn(CALLBACK, undefined)).toBeNull();
  });

  it("checks state and the after-login path", () => {
    expect(isValidState(STATE)).toBe(true);
    expect(isValidState("short")).toBe(false);
    expect(isValidState("a".repeat(20) + "<")).toBe(false);
    expect(safeNextPath("/annotator/launch?return=x")).toBe("/annotator/launch?return=x");
    const launchPath = "/annotator/launch?" + query;
    expect(safeNextPath(launchPath)).toBe(launchPath);
    for (const bad of [
      undefined,
      "",
      "https://evil.example",
      "//evil.example",
      "/\\evil",
      // Browsers drop these characters and would read "//evil.example".
      "/\t/evil.example",
      "/\n/evil.example",
      "/\r/evil.example",
      "\t//evil.example",
      "/.//evil.example",
      "/x/..//evil.example",
      "/%2e//evil.example",
      "///",
      ["/a", "/b"],
    ])
      expect(safeNextPath(bad)).toBe("/");
  });

  it("redirects with a token only for annotators and admins", async () => {
    vi.stubEnv("ANNOTATOR_RETURN_URLS", CALLBACK);
    vi.stubEnv("ANNOTATOR_AUTH_SECRET", SECRET);

    expect((await launch(`return=${encodeURIComponent("https://evil.example/")}&state=${STATE}`)).status).toBe(400);
    expect((await launch(`return=${encodeURIComponent(CALLBACK)}&state=x`)).status).toBe(400);

    const toLogin = await launch(query);
    expect(toLogin.status).toBe(307);
    const login = new URL(toLogin.headers.get("location")!);
    expect(login.pathname).toBe("/login");
    expect(login.searchParams.get("next")).toBe("/annotator/launch?" + query);

    user.current = { id: "p1", role: "PARTICIPANT" };
    expect((await launch(query)).status).toBe(403);

    for (const role of ["ANNOTATOR", "ADMIN"]) {
      user.current = { id: "u1", role, name: "Aiko", email: "a@example.org" };
      const res = await launch(query);
      expect(res.status).toBe(303);
      expect(res.headers.get("referrer-policy")).toBe("no-referrer");
      const to = new URL(res.headers.get("location")!);
      expect(to.origin + to.pathname).toBe(CALLBACK);
      expect(to.searchParams.get("state")).toBe(STATE);
      expect(verify(to.searchParams.get("token")!, SECRET)).toMatchObject({ sub: "u1", role, nonce: STATE });
    }
  });

  it("explains every refusal in Japanese", async () => {
    vi.stubEnv("ANNOTATOR_RETURN_URLS", CALLBACK);
    vi.stubEnv("ANNOTATOR_AUTH_SECRET", "");
    const refusal = async (q: string) => {
      const res = await launch(q);
      return [res.status, (await res.json()).error];
    };
    const japanese = expect.stringMatching(/[ぁ-ん].*。$/);

    expect(await refusal(`state=${STATE}`)).toEqual([400, japanese]);
    expect(await refusal(`return=${encodeURIComponent(CALLBACK)}&state=x`)).toEqual([400, japanese]);
    user.current = { id: "p1", role: "PARTICIPANT" };
    expect(await refusal(query)).toEqual([403, japanese]);
    user.current = { id: "u1", role: "ANNOTATOR" };
    expect(await refusal(query)).toEqual([503, japanese]);
  });

  it("refuses when the secret is missing, short or shared with a bearer token", async () => {
    vi.stubEnv("ANNOTATOR_RETURN_URLS", CALLBACK);
    user.current = { id: "u1", role: "ANNOTATOR" };
    for (const secret of ["", "short"]) {
      vi.stubEnv("ANNOTATOR_AUTH_SECRET", secret);
      expect((await launch(query)).status).toBe(503);
    }
    vi.stubEnv("ANNOTATOR_AUTH_SECRET", SECRET);
    vi.stubEnv("RECORDER_API_TOKEN", SECRET);
    expect((await launch(query)).status).toBe(503);
  });
});
