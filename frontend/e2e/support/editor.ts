import { expect, type Page } from "@playwright/test";
import { expectSustainedOutput } from "./levels";

// Editor surface (/dashboard) steps.

/** Selects a region from the sidebar. The first click on a set row selects and collapses it, so it is clicked twice. */
export async function openRegion(page: Page, regionSetName: string, regionName: string) {
  const setRow = page.getByText(regionSetName);
  await setRow.click();
  await setRow.click();
  await page.locator("span.truncate", { hasText: new RegExp(`^${regionName}$`) }).click();
}

/** Plays the track and requires signal out of a graph the worklet reports ready. A failed module silences its node; a trap or no graph plays dry. */
export async function expectAudibleInEditor(page: Page) {
  await expect(page.getByText("Playable: yes")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Play waveform" }).click();
  await expectSustainedOutput(page, "editor-output-level", 0.01);
  await expect(page.getByText("Playable: yes")).toBeVisible();
  await page.getByRole("button", { name: "Stop playback" }).click();
}
