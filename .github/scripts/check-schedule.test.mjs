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
  const replies = [Response.json({ status: "ok" }), Response.json({ google: { id: "google" } }),
    new Response("Recording Schedule Manager")];
  await check(base, undefined, async (url, options) => {
    assert.deepEqual(options.headers, {});
    assert.equal(options.redirect, "error");
    assert.ok(url.startsWith(base + "/"));
    return replies.shift();
  });
  assert.equal(replies.length, 0);
});
test("fail closed on outages, invalid providers and login redirects", async () => {
  for (const replies of [
    [new Response(null, { status: 503 })],
    [Response.json({ status: "ok" }), Response.json({})],
    [Response.json({ status: "ok" }), Response.json({ google: { id: "google" } }),
      new Response(null, { status: 302 })],
  ]) await assert.rejects(check(base, undefined, async () => replies.shift()));
});
