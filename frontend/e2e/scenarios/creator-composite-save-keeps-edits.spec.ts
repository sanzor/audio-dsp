import { test, expect } from "@playwright/test";
import { draftGraph, savedChainComposite, savedPrimitiveDraft, seededTransformId } from "../support/api";
import { waitForStableViewport } from "../support/canvas";
import { saveStatus, sidebarRow } from "../support/creator";
import { holdResponse, moveNodeBy, nodePosition } from "../support/saves";
import { uniqueName } from "../support/session";

// Proves (KAN-57): a composite saves itself; an edit made while a save runs is
// not marked saved and is sent next; leaving saves without a prompt; and a
// disabled node is stored and reopens disabled, with its wires.

test.use({ viewport: { width: 1800, height: 1000 } });

const SAVE_DRAFT = /\/draft_transforms\/\d+\/save$/;

test("creator: composite edits are saved without losing any", async ({ page }) => {
  test.setTimeout(180_000);
  const compositeName = uniqueName("chain");
  const otherName = uniqueName("other");
  const lowPass = await seededTransformId(page.request, "Low-Pass Filter");
  const id = await savedChainComposite(page.request, compositeName, [lowPass]);
  await savedPrimitiveDraft(page.request, otherName);

  const canvas = page.locator(".composite-flow-canvas");
  const nodes = canvas.locator(".react-flow__node");
  const leaf = nodes.filter({ hasText: "Low-Pass Filter" });
  const open = async () => {
    await sidebarRow(page, compositeName).click();
    await expect(nodes).toHaveCount(3, { timeout: 30_000 });
    await waitForStableViewport(canvas);
  };
  const storedLeaf = async () => (await draftGraph(page.request, id)).nodes[1];
  await page.goto("/creator");
  await open();
  await expect(saveStatus(page)).toHaveText("Saved");

  await test.step("an edit during a save is sent next", async () => {
    const held = await holdResponse(page, SAVE_DRAFT);
    await moveNodeBy(page, leaf, 0, 60);
    await held.applied;
    await expect(saveStatus(page)).toHaveText("Saving…");
    const last = await moveNodeBy(page, leaf, 0, 60);
    held.release();
    await expect(saveStatus(page)).toHaveText("Saved", { timeout: 30_000 });
    expect((await storedLeaf()).position.y).toBeCloseTo(last.y, 3);
    expect(await nodePosition(leaf)).toEqual(last);
  });

  await test.step("disabling and then leaving at once stores the disabled node", async () => {
    await leaf.getByTitle(/^(Safe to disable|Disabling)/).click();
    await sidebarRow(page, otherName).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect.poll(async () => (await storedLeaf()).disabled).toBe(true);
    expect((await draftGraph(page.request, id)).edges).toHaveLength(2);
  });

  await test.step("it reopens disabled, with its wires, after a reload", async () => {
    await page.reload();
    await open();
    await expect(leaf.getByTitle(/^Currently disabled/)).toBeVisible();
    await expect(canvas.locator(".react-flow__edge")).toHaveCount(2);
    await expect(saveStatus(page)).toHaveText("Saved");
  });
});
