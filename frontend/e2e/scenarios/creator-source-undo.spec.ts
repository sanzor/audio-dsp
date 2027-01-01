import { test, expect, type Page } from "@playwright/test";
import { draftSource, savedChainComposite, savedPrimitiveDraft, seededTransformId } from "../support/api";
import { GAIN_SOURCE } from "../support/audio";
import { sidebarRow } from "../support/creator";
import { holdResponse } from "../support/saves";
import { uniqueName } from "../support/session";

// Proves (KAN-59): undo in the Creator source editor never goes back past the
// loaded source, to an empty buffer or to another transform's source, and
// undoing an edit leaves nothing to save, whatever line endings the saved
// source uses. The model takes the source's majority ending (CRLF on this
// Windows browser when it was created empty).

test.use({ viewport: { width: 1800, height: 1000 } });

const lf = (text: string) => text.replace(/\r\n?/g, "\n");
const marked = (marker: string) => `// ${marker}\n${lf(GAIN_SOURCE)}`;

type Model = { getValue(): string; getEOL(): string };
type MonacoWindow = { monaco: { editor: { getEditors(): { getModel(): Model }[] } } };
// Empty while a draft loads: there is no editor then, and a poll must keep waiting.
const model = (page: Page) =>
  page.evaluate(() => {
    const m = (window as unknown as MonacoWindow).monaco.editor.getEditors()[0]?.getModel();
    return { value: m?.getValue() ?? "", eol: m?.getEOL() ?? "" };
  });
const shown = async (page: Page) => lf((await model(page)).value);

const editors = (page: Page) => page.locator(".monaco-editor");
const saveDraft = (page: Page) => page.getByRole("button", { name: "Save Draft" });

/** Types one character at the end of the first line, which is a comment. */
async function typeInFirstLine(page: Page, text: string) {
  // The whole editor: its overlays (sticky scroll) cover parts of the text.
  await editors(page).click();
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("End");
  await page.keyboard.type(text);
}

/** One typed character, then several undos: always back to `source` with nothing to save. */
async function typeAndUndo(page: Page, source: string) {
  await expect.poll(() => shown(page)).toBe(source);
  await expect(saveDraft(page)).toBeDisabled();
  await typeInFirstLine(page, "z");
  await expect.poll(() => shown(page)).toBe(source.replace("\n", "z\n"));
  await expect(saveDraft(page)).toBeEnabled();
  for (let i = 1; i <= 5; i++) {
    await test.step(`undo ${i}`, async () => {
      await page.keyboard.press("Control+z");
      await expect.poll(() => shown(page)).toBe(source);
      await expect(saveDraft(page)).toBeDisabled();
    });
  }
}

const cases = [
  { after: "primitive", endings: "LF", eol: "\n", stored: (s: string) => s },
  { after: "composite", endings: "CRLF", eol: "\r\n", stored: (s: string) => s.replace(/\n/g, "\r\n") },
  // One LF among CRLFs: the model evens them out, which is not an edit.
  { after: "primitive", endings: "mixed", eol: "\r\n", stored: (s: string) => s.replace(/\n/g, "\r\n").replace("\r\n", "\n") },
];

for (const { after, endings, eol, stored } of cases) {
  test(`creator: after a ${after}, undo keeps the next primitive's own ${endings} source`, async ({ page }) => {
    test.setTimeout(180_000);
    const aName = uniqueName("first");
    const bName = uniqueName("second");
    const source = marked("source-b");
    if (after === "primitive") {
      await savedPrimitiveDraft(page.request, aName, marked("source-a"));
    } else {
      await savedChainComposite(page.request, aName, [await seededTransformId(page.request, "Low-Pass Filter")]);
    }
    const b = await savedPrimitiveDraft(page.request, bName, stored(source));

    await page.goto("/creator");
    await sidebarRow(page, aName).click();
    if (after === "primitive") await expect.poll(() => editors(page).count()).toBe(1);
    else await expect(page.locator(".composite-flow-canvas .react-flow__node")).toHaveCount(3, { timeout: 30_000 });

    await sidebarRow(page, bName).click();
    await expect(editors(page)).toBeVisible({ timeout: 30_000 });
    await typeAndUndo(page, source);
    expect((await model(page)).eol).toBe(eol);
    expect(await draftSource(page.request, b)).toBe(stored(source));
  });
}

test("creator: undo after Save and after Discard stays in the transform's own source", async ({ page }) => {
  test.setTimeout(180_000);
  const aName = uniqueName("first");
  const bName = uniqueName("second");
  const original = marked("source-b");
  const saved = original.replace("\n", "s\n");
  await savedPrimitiveDraft(page.request, aName, marked("source-a"));
  const b = await savedPrimitiveDraft(page.request, bName, original);
  await page.goto("/creator");
  await sidebarRow(page, bName).click();
  await expect(editors(page)).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => shown(page)).toBe(original);

  await test.step("after a real Save", async () => {
    await typeInFirstLine(page, "s");
    await saveDraft(page).click();
    await expect(page.getByRole("button", { name: "Saving…" })).toHaveCount(0, { timeout: 90_000 });
    await expect(saveDraft(page)).toBeDisabled();
    expect(lf(await draftSource(page.request, b))).toBe(saved);

    await typeInFirstLine(page, "z");
    await expect(saveDraft(page)).toBeEnabled();
    await page.keyboard.press("Control+z");
    await expect.poll(() => shown(page)).toBe(saved);
    await expect(saveDraft(page)).toBeDisabled();
    // Further undos take back the edit made before the Save, and stop there.
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press("Control+z");
      await expect.poll(() => shown(page)).toBe(original);
    }
    await expect(saveDraft(page)).toBeEnabled();
    await page.keyboard.press("Control+y");
    await expect.poll(() => shown(page)).toBe(saved);
    await expect(saveDraft(page)).toBeDisabled();
  });

  await test.step("after Discard", async () => {
    await typeInFirstLine(page, "d");
    await sidebarRow(page, aName).click();
    const prompt = page.getByRole("dialog").filter({ hasText: "Unsaved Transform Source" });
    await prompt.getByRole("button", { name: "Discard" }).click();
    await expect.poll(() => shown(page)).toBe(marked("source-a"));
    await sidebarRow(page, bName).click();
    await typeAndUndo(page, saved);
  });

  expect(lf(await draftSource(page.request, b))).toBe(saved);
});

test("creator: no editor until the draft arrives, and undo stops at it", async ({ page }) => {
  test.setTimeout(180_000);
  const aName = uniqueName("first");
  const bName = uniqueName("second");
  const source = marked("source-b");
  await savedPrimitiveDraft(page.request, aName, marked("source-a"));
  const b = await savedPrimitiveDraft(page.request, bName, source);
  await page.goto("/creator");
  await sidebarRow(page, aName).click();
  await expect.poll(() => editors(page).count()).toBe(1);

  const held = await holdResponse(page, new RegExp(`/api/draft_transforms/${b}$`));
  await sidebarRow(page, bName).click();
  await held.applied;
  await expect(editors(page)).toHaveCount(0);
  await expect(saveDraft(page)).toBeDisabled();
  await page.keyboard.press("Control+z");
  held.release();

  await expect(editors(page)).toBeVisible({ timeout: 30_000 });
  await typeAndUndo(page, source);
  expect(lf(await draftSource(page.request, b))).toBe(source);
});
