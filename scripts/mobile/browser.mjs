import { chromium } from "playwright-core";
import { checkRegressions } from "#mobile/regressions";
import { recordHabit, verifyHabit } from "#mobile/scenario";

const executablePath = process.env.CHROME_EXECUTABLE;
const browser = await chromium.launch(executablePath ? { executablePath } : { channel: "chrome" });
try {
  const phone = {
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  };
  const context = await browser.newContext(phone);
  const address = "http://127.0.0.1:4100/";
  const page = await context.newPage();
  await page.goto(address);
  const recorded = await recordHabit(page);
  await page.close();
  const reopened = await context.newPage();
  await reopened.goto(address);
  await verifyHabit(reopened, recorded);
  console.log(
    "The browser retained today's completion, history, success and streaks after reopening."
  );
  await context.close();
  const fresh = await browser.newPage(phone);
  await fresh.goto(address);
  await checkRegressions(fresh);
  console.log("Mobile best streak, keyboard focus and year planner corrections passed.");
} finally {
  await browser.close();
}
