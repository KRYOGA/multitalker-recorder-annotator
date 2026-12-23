import assert from "node:assert/strict";
import test from "node:test";
import { check, origin } from "./check-schedule.mjs";

const base = "https://app.example.org";
test("validate public and protected candidate origins", () => {
  assert.equal(origin(base + "/"), base);
  assert.equal(origin("https://app-test.vercel.app", true), "https://app-test.vercel.app");
  for (const value of [base, "https://x.vercel.app.example.org", "https://a@b.vercel.app",
    "http://a.vercel.app", "https://a.vercel.app/path"]) {
    assert.throws(() => origin(value, true));
  }
});
test("public checks send no secret and do not follow redirects", async () => {
  const expectedUrls = [
    base + "/api/health",
    base + "/api/auth/providers",
    base + "/login",
  ];
  const replies = [Response.json({ status: "ok" }), Response.json({ google: { id: "google" } }),
    new Response("Recording Schedule Manager")];
  await check(base, undefined, async (url, options) => {
    assert.deepEqual(options.headers, {});
    assert.equal(options.redirect, "error");
    assert.equal(url, expectedUrls.shift());
    return replies.shift();
  });
  assert.equal(expectedUrls.length, 0);
  assert.equal(replies.length, 0);
});
test("fail closed on outages, invalid providers and login redirects", async () => {
  for (const { replies, expectedUrls, expectedError } of [
    {
      replies: [new Response(null, { status: 503 })],
      expectedUrls: [base + "/api/health"],
      expectedError: { message: "/api/health HTTP 503" },
    },
    {
      replies: [Response.json({ status: "ok" }), Response.json({})],
      expectedUrls: [base + "/api/health", base + "/api/auth/providers"],
      expectedError: { message: "Unexpected response from /api/auth/providers" },
    },
    {
      replies: [
        Response.json({ status: "ok" }),
        Response.json({ google: { id: "google" } }),
        new Response(null, { status: 302 }),
      ],
      expectedUrls: [base + "/api/health", base + "/api/auth/providers", base + "/login"],
      expectedError: { message: "/login HTTP 302" },
    },
  ]) {
    await assert.rejects(
      check(base, undefined, async (url) => {
        assert.equal(url, expectedUrls.shift());
        return replies.shift();
      }),
      expectedError,
    );
    assert.equal(expectedUrls.length, 0);
    assert.equal(replies.length, 0);
  }
});
