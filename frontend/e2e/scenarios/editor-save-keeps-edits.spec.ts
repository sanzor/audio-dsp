import { test, expect, type Page } from "@playwright/test";
import { removeTrack, trackWithRegionGraphs } from "../support/api";
import { dragStoreItem } from "../support/canvas";
import { editorCanvas as editor, finishSave, loaded, openRegion, selectRegion } from "../support/editor";
import { failSaves, holdSaves, moveNodeBy, nodePosition, saveStatus, watchSaves } from "../support/saves";
import { uniqueName } from "../support/session";

// Proves (KAN-57): with autosave, a finished save in the Editor never
// overwrites or hides newer edits, never touches another graph's canvas, and
// Clear Nodes still replaces a canvas with unsaved edits.

test.use({ viewport: { width: 1800, height: 1000 } });

let trackId: number | undefined;

test.afterEach(async ({ request }) => {
  if (trackId !== undefined) await removeTrack(request, trackId);
  trackId = undefined;
});

async function twoRegionGraphs(page: Page) {
  const trackName = uniqueName("track");
  const a = `${trackName}-a`;
  const b = `${trackName}-b`;
  trackId = await trackWithRegionGraphs(page.request, trackName, [a, b]);
  await page.goto("/dashboard");
  await openRegion(page, `${trackName}-set`, a);
  return { a, b, set: `${trackName}-set` };
}

test("editor: edits made while a save runs stay, selected and unsaved, and are saved after it", async ({ page }) => {
  test.setTimeout(120_000);
  const { a, set } = await twoRegionGraphs(page);
  const { canvas, nodes, input, effect, area, save } = editor(page);
  await loaded(canvas, 2);
  await expect(area).toHaveAttribute("data-unsaved", "false");

  const sent = watchSaves(page);
  const held = await holdSaves(page, { applyFirst: true });
  await moveNodeBy(page, input, 0, -60);
  await expect(area).toHaveAttribute("data-unsaved", "true");
  await save.click();
  await expect.poll(held.count).toBe(1);

  // Both kinds of edit while the save is in flight: add a node, move one.
  await dragStoreItem(page, "Low-Pass Filter", canvas);
  await expect(nodes).toHaveCount(3);
  const moved = await moveNodeBy(page, input, 0, 120);
  await expect(input).toHaveClass(/selected/);
  expect(sent, "one request per graph at a time").toHaveLength(1);

  // The refetch after this save brings back content older than the canvas.
  await finishSave(page, () => held.release(0));
  await expect(nodes).toHaveCount(3);
  expect(await nodePosition(input)).toEqual(moved);
  await expect(input).toHaveClass(/selected/);
  await expect(area).toHaveAttribute("data-unsaved", "true");
  await expect(saveStatus(page)).toHaveText("Saving…");
  await expect(save).toBeEnabled();

  // The newer edits go by themselves.
  await expect.poll(held.count).toBe(2);
  const added = await nodePosition(effect);
  held.stop();
  await expect(area).toHaveAttribute("data-unsaved", "false");
  await expect(saveStatus(page)).toHaveText("Saved");
  expect(await nodePosition(input)).toEqual(moved);

  await page.reload();
  await openRegion(page, set, a);
  await loaded(canvas, 3);
  const reloadedInput = await nodePosition(input);
  const reloadedEffect = await nodePosition(effect);
  expect(reloadedInput.x).toBeCloseTo(moved.x, 3);
  expect(reloadedInput.y).toBeCloseTo(moved.y, 3);
  expect(reloadedEffect.x).toBeCloseTo(added.x, 3);
  expect(reloadedEffect.y).toBeCloseTo(added.y, 3);
  await expect(area).toHaveAttribute("data-unsaved", "false");
});

test("editor: a slow save of one graph leaves another graph's canvas alone", async ({ page }) => {
  test.setTimeout(120_000);
  const { a, b } = await twoRegionGraphs(page);
  const { canvas, nodes, output, effect, area, save } = editor(page);
  await loaded(canvas, 2);
  const held = await holdSaves(page, { applyFirst: true });
  await dragStoreItem(page, "Low-Pass Filter", canvas);
  await expect(nodes).toHaveCount(3);
  await save.click();
  await expect.poll(held.count).toBe(1);

  await selectRegion(page, b);
  await loaded(canvas, 2);
  await expect(effect).toHaveCount(0);
  const edited = await moveNodeBy(page, output, 0, 80);
  await expect(area).toHaveAttribute("data-unsaved", "true");
  await expect.poll(held.count).toBe(2);

  await finishSave(page, () => held.release(0));
  await expect(nodes).toHaveCount(2);
  await expect(effect).toHaveCount(0);
  expect(await nodePosition(output)).toEqual(edited);
  await expect(output).toHaveClass(/selected/);
  await expect(area).toHaveAttribute("data-unsaved", "true");
  await expect(saveStatus(page)).toHaveText("Saving…");
  // A compile status belongs to the graph that was saved.
  await expect(page.getByText("Compiling saved graph...")).toHaveCount(0);

  // Not just the second: the first graph may have queued a follow-up (the
  // node's default params arriving after the first send).
  held.stop();
  await expect(area).toHaveAttribute("data-unsaved", "false");
  expect(await nodePosition(output)).toEqual(edited);

  await selectRegion(page, a);
  await loaded(canvas, 3);
  await expect(effect).toHaveCount(1);
  await expect(area).toHaveAttribute("data-unsaved", "false");
});

test("editor: Clear Nodes clears a canvas that has unsaved edits", async ({ page }) => {
  test.setTimeout(120_000);
  const { a, set } = await twoRegionGraphs(page);
  const { canvas, nodes, input, effect, area } = editor(page);
  await loaded(canvas, 2);

  const clear = async () => {
    await page.getByRole("button", { name: "Clear Nodes" }).click();
    await page.getByRole("button", { name: "Yes, Clear" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  };

  // With every autosave failing, the server's graph stays empty and only the
  // canvas has anything to clear.
  let movedInput = await nodePosition(input);
  for (const round of [1, 2]) {
    await test.step(`round ${round}`, async () => {
      const fault = await failSaves(page, 500);
      await dragStoreItem(page, "Low-Pass Filter", canvas);
      await expect(effect).toHaveCount(1);
      movedInput = await moveNodeBy(page, input, 0, -60);
      await expect(saveStatus(page)).toContainText("Not saved");
      await expect(area).toHaveAttribute("data-unsaved", "true");

      await fault.stop();
      await clear();
      await expect(nodes).toHaveCount(2);
      await expect(area).toHaveAttribute("data-unsaved", "false");
      await expect(saveStatus(page)).toHaveText("Saved");
      // Input stays where it is now, saved or not.
      expect(await nodePosition(input)).toEqual(movedInput);
    });
  }

  await page.reload();
  await openRegion(page, set, a);
  await loaded(canvas, 2);
  expect((await nodePosition(input)).y).toBeCloseTo(movedInput.y, 3);
});
