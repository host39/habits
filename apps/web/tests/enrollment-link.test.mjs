import assert from "node:assert/strict";
import test from "node:test";
import {
  captureEnrollment,
  enrollmentPath,
  forgetEnrollment,
  forgetRestoredEnrollment,
  readEnrollment,
  subscribeEnrollment,
} from "../src/auth/enrollment-link.ts";

test("a hosted enrollment strips its fragment and keeps the proof in memory", () => {
  const replaced = [];
  const page = {
    location: { pathname: enrollmentPath, hash: "#sample-enrollment_123" },
    history: { replaceState: (...args) => replaced.push(args), state: null },
    isSecureContext: true,
  };
  let changes = 0;
  const unsubscribe = subscribeEnrollment(() => {
    changes += 1;
  });
  captureEnrollment(page);
  assert.deepEqual(replaced, [[null, "", enrollmentPath]]);
  assert.equal(readEnrollment(), "sample-enrollment_123");
  assert.equal(changes, 1);

  forgetRestoredEnrollment({ persisted: false });
  assert.equal(readEnrollment(), "sample-enrollment_123");
  forgetRestoredEnrollment({ persisted: true });
  assert.equal(readEnrollment(), undefined);
  assert.equal(changes, 2);
  unsubscribe();
});

test("an invalid enrollment is removed from the URL without becoming an active proof", () => {
  forgetEnrollment();
  for (const input of [
    { hash: "#not+a+proof", isSecureContext: true },
    { hash: "#sample-enrollment_123", isSecureContext: false },
  ]) {
    let path;
    captureEnrollment({
      location: { pathname: enrollmentPath, hash: input.hash },
      history: {
        replaceState: (_state, _title, url) => {
          path = url;
        },
        state: null,
      },
      isSecureContext: input.isSecureContext,
    });
    assert.equal(path, enrollmentPath);
    assert.equal(readEnrollment(), undefined);
  }
});
