import { test, expect, type Locator, type Page } from "@playwright/test";
import { removeTrack, trackWithRegionGraphs } from "../support/api";
import { dragStoreItem, waitForStableViewport } from "../support/canvas";
import { openRegion } from "../support/editor";
import { holdResponse, moveNodeBy, nodePosition } from "../support/saves";
import { uniqueName } from "../support/session";

// Proves (KAN-57, first part): a finished save in the Editor never overwrites
// or hides newer edits, never touches another graph's canvas, and Clear Nodes
// still replaces a canvas with unsaved edits.

test.use({ viewport: { width: 1800, height: 1000 } });

const SAVE_STATE = /\/graphs\/save-state$/;

let trackId: number | undefined;

test.afterEach(async ({ request }) => {
  if (trackId !== undefined) await removeTrack(request, trackId);
  trackId = undefined;
});

function editor(page: Page) {
  const canvas = page.locator(".editor-flow-canvas");
  const nodes = canvas.locator(".react-flow__node");
  return {
    canvas,
    nodes,
    input: nodes.filter({ hasText: /^Input$/ }),
    output: nodes.filter({ hasText: /^Output$/ }),
    effect: nodes.filter({ hasText: "Low-Pass Filter" }),
    area: page.locator(".canvas-area"),
    save: page.getByRole("button", { name: "Save", exact: true }),
  };
}

async function twoRegionGraphs(page: Page) {
  const trackName = uniqueName("track");
  const a = `${trackName}-a`;
  const b = `${trackName}-b`;
  trackId = await trackWithRegionGraphs(page.request, trackName, [a, b]);
  await page.goto("/dashboard");
  await openRegion(page, `${trackName}-set`, a);
  return { a, b, set: `${trackName}-set` };
}

const selectRegion = (page: Page, name: string) =>
  page.locator("span.truncate", { hasText: new RegExp(`^${name}$`) }).click();

async function loaded(canvas: Locator, nodeCount: number) {
  await expect(canvas.locator(".react-flow__node")).toHaveCount(nodeCount, { timeout: 30_000 });
  await waitForStableViewport(canvas);
}

/** Lets a held save through and waits until the workspace refetch that follows it is on screen. */
async function finishSave(page: Page, release: () => void) {
  const refetch = page.waitForResponse((r) => r.request().method() === "GET" && /\/workspaces\/\d+\/tracks$/.test(r.url()));
  release();
  await (await refetch).finished();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

test("editor: edits made while a save runs stay, selected and unsaved, until saved again", async ({ page }) => {
  test.setTimeout(120_000);
  const { a, set } = await twoRegionGraphs(page);
  const { canvas, nodes, input, effect, area, save } = editor(page);
  await loaded(canvas, 2);
  await expect(area).toHaveAttribute("data-unsaved", "false");

  await moveNodeBy(page, input, 0, -60);
  await expect(area).toHaveAttribute("data-unsaved", "true");

  const held = await holdResponse(page, SAVE_STATE);
  await save.click();
  await held.applied;

  // Both kinds of edit while the save is in flight: add a node, move one.
  await dragStoreItem(page, "Low-Pass Filter", canvas);
  await expect(nodes).toHaveCount(3);
  const moved = await moveNodeBy(page, input, 0, 120);
  await expect(input).toHaveClass(/selected/);

  await finishSave(page, held.release);
  await expect(nodes).toHaveCount(3);
  expect(await nodePosition(input)).toEqual(moved);
  await expect(input).toHaveClass(/selected/);
  await expect(area).toHaveAttribute("data-unsaved", "true");
  await expect(save).toBeEnabled();

  const added = await nodePosition(effect);
  await save.click();
  await expect(area).toHaveAttribute("data-unsaved", "false");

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
  await dragStoreItem(page, "Low-Pass Filter", canvas);
  await expect(nodes).toHaveCount(3);

  const held = await holdResponse(page, SAVE_STATE);
  await save.click();
  await held.applied;

  await selectRegion(page, b);
  await loaded(canvas, 2);
  await expect(effect).toHaveCount(0);
  const edited = await moveNodeBy(page, output, 0, 80);
  await expect(area).toHaveAttribute("data-unsaved", "true");

  await finishSave(page, held.release);
  await expect(nodes).toHaveCount(2);
  await expect(effect).toHaveCount(0);
  expect(await nodePosition(output)).toEqual(edited);
  await expect(output).toHaveClass(/selected/);
  await expect(area).toHaveAttribute("data-unsaved", "true");
  // A compile status belongs to the graph that was saved.
  await expect(page.getByText("Checking saved graph...")).toHaveCount(0);

  await selectRegion(page, a);
  await loaded(canvas, 3);
  await expect(effect).toHaveCount(1);
  await expect(area).toHaveAttribute("data-unsaved", "false");
});

test("editor: Clear Nodes clears a canvas that has unsaved edits", async ({ page }) => {
  test.setTimeout(120_000);
  await twoRegionGraphs(page);
  const { canvas, nodes, input, effect, area } = editor(page);
  await loaded(canvas, 2);
  const savedInput = await nodePosition(input);

  const clear = async () => {
    await page.getByRole("button", { name: "Clear Nodes" }).click();
    await page.getByRole("button", { name: "Yes, Clear" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  };

  // The saved graph is already empty, so only the canvas has anything to clear.
  for (const round of [1, 2]) {
    await test.step(`round ${round}`, async () => {
      await dragStoreItem(page, "Low-Pass Filter", canvas);
      await expect(effect).toHaveCount(1);
      await moveNodeBy(page, input, 0, -60);
      await expect(area).toHaveAttribute("data-unsaved", "true");

      await clear();
      await expect(nodes).toHaveCount(2);
      await expect(area).toHaveAttribute("data-unsaved", "false");
      expect(await nodePosition(input)).toEqual(savedInput);
    });
  }
});
