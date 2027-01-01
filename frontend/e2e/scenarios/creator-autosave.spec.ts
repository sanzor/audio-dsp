import { test, expect as baseExpect, type Page } from "@playwright/test";
import {
  draftGraph,
  draftSource,
  publishedTransform,
  saveDraftGraph,
  savedChainComposite,
  savedPrimitiveDraft,
  seededTransformId,
} from "../support/api";
import { GAIN_SOURCE } from "../support/audio";
import { waitForStableViewport } from "../support/canvas";
import { publishOpenTransform, saveStatus, sidebarRow } from "../support/creator";
import { holdResponse, moveNodeBy, nodePosition, quietFor, wouldWarnOnClose } from "../support/saves";
import { uniqueName } from "../support/session";

// Proves (KAN-57, decision 0022): a composite draft stores itself and keeps
// edits through leaving and failed saves, Publish takes what is on screen
// without disabled nodes, deleting stops the saves, and primitive source is
// never autosaved but backed up in the browser.

// A save, and the definitions and binaries behind it, can take seconds on a busy machine.
const expect = baseExpect.configure({ timeout: 30_000 });

test.use({ viewport: { width: 1800, height: 1000 } });

const SAVE_DRAFT = /\/draft_transforms\/\d+\/save$/;

type Graph = {
  nodes: { node_id: number; position: { x: number; y: number }; disabled?: boolean }[];
  edges: { from_node_id: number; to_node_id: number }[];
};

/** Every draft save the page sends from now on. */
function watchDraftSaves(page: Page): string[] {
  const urls: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "PUT" && SAVE_DRAFT.test(r.url())) urls.push(r.url());
  });
  return urls;
}

/** A composite Input(1) -> Low-Pass(2) -> Output(3), opened in the Creator. */
async function openComposite(page: Page) {
  const name = uniqueName("auto");
  const lowPass = await seededTransformId(page.request, "Low-Pass Filter");
  const id = await savedChainComposite(page.request, name, [lowPass]);
  const canvas = page.locator(".composite-flow-canvas");
  const nodes = canvas.locator(".react-flow__node");
  const node = (nodeId: number) => canvas.locator(`.react-flow__node[data-id="${nodeId}"]`);
  const open = async (count = 3) => {
    await sidebarRow(page, name).click();
    await expect(nodes).toHaveCount(count, { timeout: 30_000 });
    await expect(canvas.locator('[data-handleid="in-In"]')).toHaveCount(count - 2, { timeout: 30_000 });
    await waitForStableViewport(canvas);
  };
  const stored = (): Promise<Graph> => draftGraph(page.request, id);
  return { name, id, lowPass, canvas, nodes, node, open, stored };
}

test("creator autosave: edits survive a reload without Save, and leaving at once for the Editor", async ({ page }) => {
  test.setTimeout(120_000);
  const sent = watchDraftSaves(page);
  const { canvas, node, open, stored } = await openComposite(page);
  await page.goto("/creator");
  await open();
  await canvas.click({ position: { x: 15, y: 15 } });
  await quietFor(page, 2500);
  expect(sent, "opening and clicking send nothing").toHaveLength(0);

  const first = await moveNodeBy(page, node(1), 0, 80);
  await expect(saveStatus(page)).toHaveText("Saved", { timeout: 30_000 });
  await page.reload();
  await open();
  expect((await nodePosition(node(1))).y).toBeCloseTo(first.y, 3);

  // Nothing reaches the server until released: what comes back is what the page kept.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let held = 0;
  await page.route(SAVE_DRAFT, async (route) => {
    held += 1;
    await gate;
    await route.continue();
  });
  const left = await moveNodeBy(page, node(1), 0, -160);
  await page.getByRole("link", { name: "DAW" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  await expect.poll(() => held).toBe(1);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("link", { name: "CREATOR" }).click();
  await expect(node(1)).toBeVisible({ timeout: 30_000 });
  expect((await nodePosition(node(1))).y).toBeCloseTo(left.y, 3);
  release();
  await expect.poll(async () => (await stored()).nodes[0].position.y).toBeCloseTo(left.y, 3);
  await expect.poll(() => wouldWarnOnClose(page)).toBe(false);
  await page.reload();
  await open();
  expect((await nodePosition(node(1))).y).toBeCloseTo(left.y, 3);
});

test("creator autosave: Save Draft sends at once, without waiting for the autosave timer", async ({ page }) => {
  test.setTimeout(120_000);
  const sent = watchDraftSaves(page);
  const { node, open } = await openComposite(page);
  await page.clock.install();
  await page.goto("/creator");
  await open();
  // No page timer fires from here on, so only the button can send.
  await page.clock.pauseAt(Date.now() + 60_000);
  await moveNodeBy(page, node(1), 0, 80);
  // The drag library swallows clicks until its 0 ms timer has run; 100 ms stays well short of autosave's 1 s.
  await page.clock.runFor(100);
  await expect(saveStatus(page)).toHaveText("Not saved");
  expect(sent).toHaveLength(0);
  await page.getByRole("button", { name: "Save Draft" }).click();
  await expect.poll(() => sent.length).toBe(1);
  await page.clock.resume();
  await expect(saveStatus(page)).toHaveText("Saved");
});

for (const fault of [500, "network"] as const) {
  test(`creator autosave: after a ${fault} failure the edit is kept, shown as not saved, and recovers`, async ({ page }) => {
    test.setTimeout(150_000);
    const { node, open, stored } = await openComposite(page);
    const other = uniqueName("other");
    await savedPrimitiveDraft(page.request, other);
    await page.goto("/creator");
    await open();
    expect(await wouldWarnOnClose(page)).toBe(false);

    // The draft save, not the Editor's graph save.
    let failing = true;
    await page.route(SAVE_DRAFT, (route) => {
      if (!failing) return route.continue();
      return fault === "network" ? route.abort("failed") : route.fulfill({ status: fault, body: "e2e fault" });
    });
    const before = (await stored()).nodes[0].position.y;
    const moved = await moveNodeBy(page, node(1), 0, 80);
    await expect(saveStatus(page)).toHaveText("Not saved");
    expect(await wouldWarnOnClose(page)).toBe(true);
    await sidebarRow(page, other).click();
    await expect(page.locator(".monaco-editor")).toBeVisible({ timeout: 30_000 });
    await open();
    expect(await nodePosition(node(1))).toEqual(moved);
    await expect(saveStatus(page)).toHaveText("Not saved");
    expect((await stored()).nodes[0].position.y).toBe(before);

    failing = false;
    await expect(saveStatus(page)).toHaveText("Saved", { timeout: 70_000 });
    expect((await stored()).nodes[0].position.y).toBeCloseTo(moved.y, 3);
    expect(await wouldWarnOnClose(page)).toBe(false);
  });
}

test("creator autosave: Publish takes the latest edit and leaves a disabled node out, the draft keeps it", async ({ page }) => {
  test.setTimeout(150_000);
  const { id, lowPass, canvas, node, open, stored } = await openComposite(page);
  // A second leaf (4) fed by Input, with nothing after it.
  await saveDraftGraph(page.request, id, {
    nodes: [
      { node_id: 1, node_kind: "input", name: "input_1", position: { x: 0, y: 150 } },
      { node_id: 2, node_kind: "primitive", transform_id: lowPass, position: { x: 220, y: 60 } },
      { node_id: 3, node_kind: "output", name: "output_1", position: { x: 440, y: 150 } },
      { node_id: 4, node_kind: "primitive", transform_id: lowPass, position: { x: 220, y: 260 } },
    ],
    edges: [
      { from_node_id: 1, from_port: "signal", to_node_id: 2, to_port: "In" },
      { from_node_id: 2, from_port: "Out", to_node_id: 3, to_port: "signal" },
      { from_node_id: 1, from_port: "signal", to_node_id: 4, to_port: "In" },
    ],
  });
  const wires = canvas.locator(".react-flow__edge");
  await page.goto("/creator");
  await open(4);

  // Publish while neither edit is stored yet.
  const held = await holdResponse(page, SAVE_DRAFT);
  const moved = await moveNodeBy(page, node(1), 0, 80);
  await node(4).getByTitle(/^(Safe to disable|Disabling)/).click();
  const publishing = publishOpenTransform(page);
  await held.applied;
  held.release();
  await publishing;

  const published = JSON.parse((await publishedTransform(page.request, id)).metadata_json).graph as Graph;
  expect(published.nodes.map((n) => n.node_id).sort()).toEqual([1, 2, 3]);
  expect(published.edges).toHaveLength(2);
  expect(published.nodes.find((n) => n.node_id === 1)!.position.y).toBeCloseTo(moved.y, 3);
  await expect(saveStatus(page)).toHaveText("Saved", { timeout: 30_000 });
  const draft = await stored();
  expect(draft.nodes.find((n) => n.node_id === 4)!.disabled).toBe(true);
  expect(draft.edges).toHaveLength(3);

  await page.reload();
  await open(4);
  await expect(node(4).getByTitle(/^Currently disabled/)).toBeVisible();
  await expect(wires).toHaveCount(3);
});

test("creator autosave: deleting a composite with unsaved edits sends no later save", async ({ page }) => {
  test.setTimeout(150_000);
  const sent = watchDraftSaves(page);
  const failedOne = await openComposite(page);
  const pendingOne = await openComposite(page);
  await page.goto("/creator");
  const remove = async (name: string) => {
    const deleted = page.waitForResponse((r) => r.request().method() === "DELETE" && /draft_transforms/.test(r.url()));
    await sidebarRow(page, name).locator("..").getByTitle(/^Delete draft/).click();
    expect((await deleted).ok()).toBe(true);
    await expect(sidebarRow(page, name)).toHaveCount(0);
  };

  await test.step("a failed save waiting for its retry", async () => {
    await failedOne.open();
    const failing = await failDraftSaves(page);
    await moveNodeBy(page, failedOne.node(1), 0, 80);
    await expect(saveStatus(page)).toHaveText("Not saved");
    await remove(failedOne.name);
    await failing.stop();
    const before = sent.length;
    // The retries would come 2 s and then 4 s later.
    await quietFor(page, 9000);
    expect(sent).toHaveLength(before);
    expect(await wouldWarnOnClose(page)).toBe(false);
  });

  await test.step("at once after an edit", async () => {
    await pendingOne.open();
    await moveNodeBy(page, pendingOne.node(1), 0, 80);
    await remove(pendingOne.name);
    const before = sent.length;
    await quietFor(page, 12_000); // past the 10 s upper limit of a pending save
    expect(sent).toHaveLength(before);
    expect(await wouldWarnOnClose(page)).toBe(false);
  });
});

async function failDraftSaves(page: Page) {
  const handler = (route: Parameters<Parameters<Page["route"]>[1]>[0]) => route.fulfill({ status: 500, body: "e2e fault" });
  await page.route(SAVE_DRAFT, handler);
  return { stop: () => page.unroute(SAVE_DRAFT, handler) };
}

test("creator autosave: primitive source is not saved by itself, and its backup can be restored", async ({ page }) => {
  test.setTimeout(150_000);
  const sent = watchDraftSaves(page);
  const name = uniqueName("source");
  const original = `// e2e source\n${GAIN_SOURCE.replace(/\r\n/g, "\n")}`;
  const id = await savedPrimitiveDraft(page.request, name, original);
  const code = page.locator(".monaco-editor .view-lines").first();
  const save = page.getByRole("button", { name: "Save Draft" });
  const banner = page.getByRole("region", { name: "Unsaved source backup" });
  const open = async () => {
    await sidebarRow(page, name).click();
    await expect(code).toContainText("fn", { timeout: 30_000 });
  };
  await page.goto("/creator");
  await open();
  await page.locator(".monaco-editor").first().click();
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("End");
  await page.keyboard.type("qaunsaved");
  await expect(code).toContainText("qaunsaved");
  await expect(save).toBeEnabled();
  expect(await wouldWarnOnClose(page)).toBe(true);
  await quietFor(page, 12_000);
  await page.getByRole("link", { name: "DAW" }).click();
  await page.getByRole("link", { name: "CREATOR" }).click();
  expect(sent).toHaveLength(0);
  expect(await draftSource(page.request, id)).toBe(original);

  const asked = page.waitForEvent("dialog");
  const reload = page.reload();
  const dialog = await asked;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.accept();
  await reload;

  await open();
  await expect(banner).toBeVisible();
  await expect(code).not.toContainText("qaunsaved");
  await expect(save).toBeDisabled();
  await banner.getByRole("button", { name: "Restore" }).click();
  await expect(code).toContainText("qaunsaved");
  await expect(banner).toHaveCount(0);
  await expect(save).toBeEnabled();
  expect(sent).toHaveLength(0);
});
