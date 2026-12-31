import { test, expect } from "@playwright/test";
import { savedChainComposite, savedPrimitiveDraft, seededTransformId } from "../support/api";
import { waitForStableViewport } from "../support/canvas";
import { sidebarRow } from "../support/creator";
import { holdResponse, moveNodeBy, nodePosition } from "../support/saves";
import { uniqueName } from "../support/session";

// Proves (KAN-57, first part): an edit made while a composite save runs is not
// marked as saved, so Save Draft stays enabled and switching transform still
// prompts, both for the toolbar's Save and for the prompt's own Save.

test.use({ viewport: { width: 1800, height: 1000 } });

const SAVE_DRAFT = /\/draft_transforms\/\d+\/save$/;

test("creator: composite edits made while a save runs are still unsaved", async ({ page }) => {
  test.setTimeout(180_000);
  const compositeName = uniqueName("chain");
  const otherName = uniqueName("other");
  const lowPass = await seededTransformId(page.request, "Low-Pass Filter");
  await savedChainComposite(page.request, compositeName, [lowPass]);
  await savedPrimitiveDraft(page.request, otherName);

  const canvas = page.locator(".composite-flow-canvas");
  const nodes = canvas.locator(".react-flow__node");
  const leaf = nodes.filter({ hasText: "Low-Pass Filter" });
  const input = nodes.filter({ hasText: /^\s*input/i });
  const save = page.getByRole("button", { name: "Save Draft" });
  const prompt = page.getByRole("dialog").filter({ hasText: "Unsaved Composite Graph" });
  const open = async () => {
    await page.goto("/creator");
    await sidebarRow(page, compositeName).click();
    await expect(nodes).toHaveCount(3, { timeout: 30_000 });
    await waitForStableViewport(canvas);
  };
  await open();
  await expect(save).toBeDisabled();

  let edited = await moveNodeBy(page, leaf, 0, 60);

  await test.step("toolbar Save: an edit during the save stays unsaved", async () => {
    const held = await holdResponse(page, SAVE_DRAFT);
    await save.click();
    await held.applied;
    await expect(page.getByRole("button", { name: "Saving…" })).toBeVisible();
    edited = await moveNodeBy(page, leaf, 0, 60);

    held.release();
    await expect(page.getByRole("button", { name: "Saving…" })).toHaveCount(0);
    await expect(save).toBeEnabled();
    expect(await nodePosition(leaf)).toEqual(edited);

    await sidebarRow(page, otherName).click();
    await expect(prompt).toBeVisible();
  });

  await test.step("prompt's Save: an edit during the save keeps the prompt", async () => {
    // Delete reaches the canvas behind the dialog, so select the leaf first.
    // (Any graph change drops the selection, so it has to be a fresh click.)
    await prompt.getByRole("button", { name: "Stay" }).click();
    await leaf.click({ position: { x: 20, y: 15 } });
    await expect(leaf).toHaveClass(/selected/);
    await sidebarRow(page, otherName).click();
    await expect(prompt).toBeVisible();
    const held = await holdResponse(page, SAVE_DRAFT);
    await prompt.getByRole("button", { name: "Save", exact: true }).click();
    await held.applied;
    await page.keyboard.press("Delete");
    await expect(leaf).toHaveCount(0);

    held.release();
    await expect(prompt.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
    await expect(prompt).toBeVisible();
    await prompt.getByRole("button", { name: "Stay" }).click();
    await expect(leaf).toHaveCount(0);
    await expect(save).toBeEnabled();
  });

  await test.step("saving again stores the last edit", async () => {
    const moved = await moveNodeBy(page, input, 0, 60);
    await save.click();
    await expect(save).toBeDisabled();

    await page.reload();
    await sidebarRow(page, compositeName).click();
    await expect(nodes).toHaveCount(2, { timeout: 30_000 }); // the leaf was deleted
    const reloaded = await nodePosition(input);
    expect(reloaded.x).toBeCloseTo(moved.x, 3);
    expect(reloaded.y).toBeCloseTo(moved.y, 3);
  });
});
