import assert from "node:assert/strict";
import test from "node:test";
import { rememberMailCode } from "../src/auth/mail-code.ts";

const address = "member@example.test";
const reply = (request) => ({ request, expiresInSecs: 60 });

test("a resend keeps the earlier request handle while the mail is valid", (t) => {
  let now = 1_000;
  t.mock.method(Date, "now", () => now);
  const first = rememberMailCode(address, reply("first"));
  now += 30_000;
  const resent = rememberMailCode(address, reply("resend"), first);
  assert.deepEqual(
    resent.requests.map(({ request }) => request),
    ["resend", "first"]
  );

  now += 30_000;
  const expired = rememberMailCode(address, reply("third"), resent);
  assert.deepEqual(
    expired.requests.map(({ request }) => request),
    ["third", "resend"]
  );
});

test("another email address uses only its own request handle", () => {
  const first = rememberMailCode(address, reply("first"));
  const other = rememberMailCode("other@example.test", reply("other"), first);
  assert.deepEqual(
    other.requests.map(({ request }) => request),
    ["other"]
  );
});
