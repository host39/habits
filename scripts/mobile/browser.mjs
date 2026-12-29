import { chromium } from "playwright-core";
import { checkDesktop } from "#mobile/desktop";
import { checkRegressions } from "#mobile/regressions";
import { checkRestore } from "#mobile/restore";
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
  await checkRestore(reopened, recorded);
  await context.close();
  const fresh = await browser.newPage(phone);
  await fresh.goto(address);
  await checkRegressions(fresh);
  console.log("Mobile best streak, keyboard focus and year planner corrections passed.");
  const desktop = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await checkDesktop(desktop, address);
  console.log("Desktop keyboard, rename, section order and error recovery passed.");
} finally {
  await browser.close();
}
