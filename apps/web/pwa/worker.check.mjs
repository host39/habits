// What the service worker may touch. Run with `pnpm --filter <web package> test`.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import vm from "node:vm";
import { precache } from "#pwa";

const build = {
  version: "1",
  entries: ["/static/js/index.1.js"],
  files: ["/static/js/index.1.js"],
  publicFiles: ["/theme.js"],
  serverPaths: ["/api", "/health", "/auth"],
};

/** Whether the worker answers a request, or leaves it to the browser. */
function answers(url, { method = "GET", destination = "", headers = {} } = {}) {
  const listeners = {};
  const source = readFileSync(path.join(import.meta.dirname, "worker.js"), "utf8");
  vm.runInNewContext(source.replace('"__BUILD__"', JSON.stringify(build)), {
    URL,
    setTimeout: () => 0,
    fetch: async () => new Response(""),
    caches: { match: async () => new Response("") },
    self: {
      location: { origin: "https://app.example.com" },
      addEventListener: (name, listener) => {
        listeners[name] = listener;
      },
    },
  });
  let answered = false;
  listeners.fetch({
    request: { url, method, destination, headers: new Headers(headers) },
    respondWith: () => {
      answered = true;
    },
  });
  return answered;
}

const app = "https://app.example.com";

test("answers pages and the files of the build", () => {
  assert.equal(answers(`${app}/lists/1`, { destination: "document" }), true);
  assert.equal(answers(`${app}/static/js/index.1.js`), true);
  assert.equal(answers(`${app}/theme.js`), true);
  assert.equal(answers(`${app}/static/font/inter.1.woff2`, { destination: "font" }), true);
});

test("never touches the server's own paths, so no private answer is saved", () => {
  assert.equal(answers(`${app}/api/lists`), false);
  assert.equal(answers(`${app}/api/files/1`, { destination: "document" }), false);
  assert.equal(answers(`${app}/auth/enroll`, { destination: "document" }), false);
  assert.equal(answers(`${app}/health`), false);
});

test("leaves writes, other servers, partial requests and unknown files to the browser", () => {
  assert.equal(answers(`${app}/static/js/index.1.js`, { method: "POST" }), false);
  assert.equal(answers("https://other.example.com/static/a.js"), false);
  assert.equal(answers(`${app}/static/a.mp3`, { headers: { Range: "bytes=0-1" } }), false);
  assert.equal(answers(`${app}/photo.jpg`), false);
  assert.equal(answers(`${app}/editor.html`, { destination: "iframe" }), false);
});

test("the install budget includes the page and rules, excluding fonts, the vault, and encodings", () => {
  const assets = [
    { name: "static/index.js", size: 1_000_000 },
    { name: "static/index.js.br", size: 100 },
    { name: "static/font/inter.1.woff2", size: 100_000 },
    { name: "static/index.js.gz", size: 100 },
    { name: "static/rules.wasm", size: 999_000 },
    { name: "static/vault.wasm", size: 1_200_000, source: "pkg/rsauth_vault_wasm_bg.wasm" },
  ];
  assert.deepEqual(precache(assets, 1_000), {
    files: ["/static/index.js", "/static/rules.wasm"],
    total: 2_000_000,
  });
  assert.throws(() => precache(assets, 1_001), /2000001/);
});
