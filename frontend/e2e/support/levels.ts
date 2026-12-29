import { expect, type Page } from "@playwright/test";

// Both surfaces expose the measured RMS of the worklet output on a hidden
// probe element (`data-rms`). "Audible" means it stays above `floor` for
// several consecutive readings, which also gives a trap time to show up.

async function rms(page: Page, testId: string) {
  return Number(await page.getByTestId(testId).getAttribute("data-rms"));
}

export async function expectSustainedOutput(page: Page, testId: "creator-output-level" | "editor-output-level", floor: number) {
  let streak = 0;
  await expect
    .poll(
      async () => {
        streak = (await rms(page, testId)) > floor ? streak + 1 : 0;
        return streak;
      },
      { message: `${testId} should stay above ${floor}`, intervals: [100], timeout: 15_000 },
    )
    .toBeGreaterThanOrEqual(5);
}

/** Collects console lines matching `pattern` from now on; check the array at the end. */
export function collectConsole(page: Page, pattern: RegExp): string[] {
  const lines: string[] = [];
  page.on("console", (m) => {
    if (pattern.test(m.text())) lines.push(m.text());
  });
  return lines;
}
