// Loads the web app's modules in Node: `@web/*` as the bundler resolves it, the WebAssembly
// modules from disk, and RSAuth's TypeScript packages, which Node does not strip in node_modules.
import { readFile } from "node:fs/promises";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import { loadRules } from "@habits/wasm";

const source = new URL("../src/", import.meta.url);
const packages = new URL("../../../packages/wasm/pkg/", import.meta.url);

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("@web/"))
      return next(new URL(`${specifier.slice(5)}.ts`, source).href, context);
    if (specifier === "#pkg/rsauth_vault_wasm.js")
      return next(new URL("rsauth_vault_wasm.js", packages).href, context);
    return next(specifier, context);
  },
  load(url, context, next) {
    if (!url.includes("/node_modules/") || !url.endsWith(".ts")) return next(url, context);
    const { source: text } = next(url, { ...context, format: "module" });
    return {
      format: "module",
      shortCircuit: true,
      source: stripTypeScriptTypes(String(text), { mode: "transform" }),
    };
  },
});

export const module = (name) => readFile(new URL(`${name}_bg.wasm`, packages));

await loadRules(await module("habits_wasm"));
