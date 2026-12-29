// Typed entry point to the habit rules (`packages/domain`) compiled to WebAssembly. Call
// `loadRules` once before anything else; every function after that is synchronous.

import init, {
  type InitInput,
  matchesName,
  recurrence,
  Tracker,
  validCompletion,
  validHabit,
} from "#pkg/habits_wasm.js";

export { matchesName, recurrence, Tracker, validCompletion, validHabit };

/** Takes the module's bytes outside a browser. */
export async function loadRules(source?: InitInput): Promise<void> {
  await init(source === undefined ? undefined : { module_or_path: source });
}
