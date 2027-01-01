import { expect, type Locator, type Page } from "@playwright/test";
import { collectConsole, expectSustainedOutput } from "./levels";

// Creator surface (/creator) steps.

export const sidebarRow = (page: Page, name: string): Locator =>
  page.locator("aside button", { hasText: name }).first();

export async function createTransform(page: Page, name: string, kind: "primitive" | "composite") {
  await page.getByTitle("New Transform").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByPlaceholder("Transform name").fill(name);
  await dialog.getByRole("button", { name: kind === "primitive" ? /^Primitive/ : /^Composite$/ }).click();
  await dialog.getByRole("button", { name: "Submit" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(sidebarRow(page, name)).toBeVisible();
}

/** Replaces the open primitive's source and saves it (Save compiles on the backend). */
export async function saveSource(page: Page, source: string) {
  const monaco = page.locator(".monaco-editor").first();
  await expect(monaco).toBeVisible({ timeout: 30_000 });
  const save = page.getByRole("button", { name: "Save Draft" });
  // Typing Rust key-by-key trips Monaco auto-closing/auto-indent; insertText
  // delivers the whole source as one input event. Monaco mounts only once the
  // draft is loaded, so the first edit counts.
  await monaco.click();
  await page.keyboard.press("Control+A");
  await page.keyboard.insertText(source);
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByRole("button", { name: "Saving…" })).toHaveCount(0, { timeout: 90_000 });
  await expect(page.getByText(/^Failed:/)).toHaveCount(0);
  await expect(save).toBeDisabled(); // clean again => save succeeded
}

/** The open composite's Saving… / Saved / Not saved. */
export const saveStatus = (page: Page) => page.getByTestId("composite-save-status");

/** Saves the open composite graph now, unless autosave got there first. */
export async function saveGraph(page: Page) {
  const save = page.getByRole("button", { name: "Save Draft" });
  // Autosave can disable the button between the check and the click.
  if (await save.isEnabled()) await save.click({ timeout: 2_000 }).catch(() => {});
  await expect(saveStatus(page)).toHaveText("Saved", { timeout: 60_000 });
}

export async function publishOpenTransform(page: Page) {
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByText(/^Published ✓/)).toBeVisible({ timeout: 60_000 });
}

// Audio must come out and the engine must not have trapped: a trap leaves the
// dry input passing through (non-zero) but shows ENGINE: ERROR.
async function expectAudibleWithoutError(page: Page) {
  await expect(page.getByText("ENGINE: PLAYING")).toBeVisible({ timeout: 30_000 });
  await expectSustainedOutput(page, "creator-output-level", 0);
  await expect(page.getByText("ENGINE: ERROR")).toHaveCount(0);
  await expect(page.getByText("ENGINE: PLAYING")).toBeVisible();
}

/** "Try It" on the default test tone, then on a seeded signal source; no RUNTIME_ERROR either time. */
export async function tryIt(page: Page) {
  const runtimeErrors = collectConsole(page, /RUNTIME_ERROR/);
  const select = page.locator("footer select");

  await select.selectOption("tone");
  const preview = page.getByRole("button", { name: "Preview tone" });
  await expect(preview).toBeEnabled({ timeout: 30_000 });
  await preview.click();
  await expectAudibleWithoutError(page);
  await page.getByRole("button", { name: "Stop preview" }).click();
  await expect(page.getByText("ENGINE: IDLE")).toBeVisible();

  const sourceValue = await select
    .locator("option")
    .evaluateAll((opts) => (opts as HTMLOptionElement[]).map((o) => o.value).find((v) => v.startsWith("source:")));
  expect(sourceValue, "seed data should provide at least one signal source").toBeTruthy();
  await select.selectOption(sourceValue!);

  const play = page.getByRole("button", { name: "Play waveform" });
  await expect(play).toBeEnabled({ timeout: 30_000 });
  await play.click();
  await expectAudibleWithoutError(page);
  await page.getByRole("button", { name: "Stop waveform playback" }).click();
  await expect(page.getByText("ENGINE: IDLE")).toBeVisible();

  expect(runtimeErrors).toEqual([]);
}
