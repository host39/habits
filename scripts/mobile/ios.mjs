// The simulator host passes this whole function to WKWebView.callAsyncJavaScript.
export async function checkIOS(phase) {
  if (phase !== "record" && phase !== "verify") throw new Error("Unknown iOS check phase");
  const name = "Exercise iOS Simulator";
  const deadline = performance.now() + 15000;
  const due = 'section[aria-label="Due Today"]';

  function visible(selector, label) {
    return [...document.querySelectorAll(selector)].find((element) => {
      const text = element.getAttribute("aria-label") ?? element.textContent.trim();
      return (
        (!label || text === label) &&
        !element.matches(":disabled") &&
        element.getClientRects().length &&
        getComputedStyle(element).visibility === "visible"
      );
    });
  }

  async function wait(selector, label) {
    const step = `${phase} waiting for ${label ?? selector}`;
    while (performance.now() < deadline) {
      if (visible(".error-banner")) throw new Error(`App error during ${step}`);
      const element = visible(selector, label);
      if (element) return element;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`Timed out during ${step}`);
  }

  async function press(label, scope = "") {
    const button = await wait(`${scope} button`, label);
    button.click();
  }

  async function home() {
    await press("Today", "nav");
    await wait(due);
  }

  async function record(day) {
    if (!visible(`${due} h3`, "No Habits Yet")) {
      throw new Error("Expected a fresh profile without active habits");
    }
    await press("Settings", "nav");
    await press("View", 'section[aria-label="Data And Export"]');
    const archived = 'section[aria-label="Archived Habits"]';
    await wait(archived);
    if (!visible(`${archived} .empty`, "No Archived Habits")) {
      throw new Error("Expected a fresh profile without archived habits");
    }
    await home();
    await press("New Habit");
    const input = await wait("dialog[open] .habit-name-field input");
    // Use the native setter so React observes the change on the input event.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, name);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await press("Daily", "dialog");
    await press("More Options", "dialog");
    const start = await wait('dialog input[type="date"]');
    if (start.value !== day) throw new Error("Expected the start date to be today");
    await press("Create Habit", "dialog");
    await press(`Mark Done ${name}`, due);
  }

  await home();
  const now = new Date();
  const day = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  if (phase === "record") await record(day);

  await wait(`${due} button[aria-pressed="true"]`, `Done, Undo ${name}`);
  const habit = await wait(`${due} button strong`, name);
  habit.closest("button").click();
  await wait("h1", name);
  await wait(".chips span", "Daily");
  const daysLeft = 7 - ((now.getDay() + 6) % 7);
  for (const [label, expected] of [
    ["This Week", `1 Of ${daysLeft}`],
    ["Current Streak", "1 Day"],
    ["Best Streak", "1 Day"],
    ["Total", "1"],
  ]) {
    const stat = await wait('[aria-label="Habit Statistics"] .stat span', label);
    if (stat.nextElementSibling?.textContent.trim() !== expected) {
      throw new Error(`Expected ${label} to be ${expected}`);
    }
  }

  const completed = await wait(
    `fieldset[aria-label^="Activity By Day"] button[data-date="${day}"][aria-label$=", 1 Completion, 1 Of 1 Scheduled Done"]`
  );
  completed.click();
  await wait("button", `Undo Last For ${name}`);
  await wait(".history span", "100% Success");
  const totals = await wait("summary", "Completion Totals");
  totals.click();
  const week = await wait("details[open] .pair strong", "Week");
  if (week.nextElementSibling?.textContent !== "1 Completion · 100%") {
    throw new Error("Expected one completion and 100% success this week");
  }
  return "passed";
}
