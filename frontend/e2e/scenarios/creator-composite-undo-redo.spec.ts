import { test, expect, type Locator, type Page } from "@playwright/test";
import { savedChainComposite, savedPrimitiveDraft, seededTransformId } from "../support/api";
import { connect, dragPaletteItem, sourceHandle, targetHandle, waitForStableViewport } from "../support/canvas";
import { saveGraph, saveStatus, sidebarRow } from "../support/creator";
import { expectGraph, graphState, redoButton, undoButton, walkHistory } from "../support/history";
import { holdResponse, moveNodeBy, nodePosition } from "../support/saves";
import { uniqueName } from "../support/session";

// Proves (KAN-58): undo / redo on the composite canvas is one step per user
// action, survives a save, and leaves fields, dialogs and the code editor alone.

test.use({ viewport: { width: 1800, height: 1000 } });

const SAVE_DRAFT = /\/draft_transforms\/\d+\/save$/;

async function openComposite(page: Page) {
  const name = uniqueName("chain");
  const lowPass = await seededTransformId(page.request, "Low-Pass Filter");
  await savedChainComposite(page.request, name, [lowPass]);
  const canvas = page.locator(".composite-flow-canvas");
  const nodes = canvas.locator(".react-flow__node");
  await page.goto("/creator");
  await sidebarRow(page, name).click();
  await expect(nodes).toHaveCount(3, { timeout: 30_000 });
  await expect(nodes.locator('[data-handleid="in-In"]')).toHaveCount(1, { timeout: 30_000 });
  await waitForStableViewport(canvas);
  return {
    name,
    canvas,
    nodes,
    wires: canvas.locator(".react-flow__edge"),
    node: (id: number) => canvas.locator(`.react-flow__node[data-id="${id}"]`),
  };
}

/** Selects without opening the inspector on a second node or hitting a button. */
const clickTitle = (node: Locator, modifiers?: ["Control"]) => node.click({ position: { x: 20, y: 12 }, modifiers });

test("creator: every composite action is one step, back to the start and forward again", async ({ page }) => {
  test.setTimeout(180_000);
  const { name, canvas, nodes, wires, node } = await openComposite(page);
  const [input, leaf, added] = [node(1), node(2), node(4)];
  await expect(undoButton(page)).toBeDisabled();
  const states = [await graphState(canvas)];
  const step = async () => states.push(await graphState(canvas));

  await test.step("drag, then Delete on the still selected node", async () => {
    await moveNodeBy(page, leaf, 0, -80);
    await expect(leaf).toHaveClass(/selected/);
    await step();
    await page.keyboard.press("Delete");
    await expect(nodes).toHaveCount(2);
    await expect(wires).toHaveCount(0);
    await page.keyboard.press("Control+z");
    await expectGraph(canvas, states[1]);
  });

  await dragPaletteItem(page, "Low-Pass Filter", canvas, 450, 420);
  await expect(added.locator('[data-handleid="in-In"]')).toHaveCount(1);
  await step();
  await connect(page, sourceHandle(input), targetHandle(added));
  await expect(wires).toHaveCount(3);
  await step();
  await added.getByTitle(/^(Safe to disable|Disabling)/).click();
  await expect(added.getByTitle(/^Currently disabled/)).toBeVisible();
  await step();
  await input.getByTitle("Double-click to rename").dblclick();
  await input.locator("input").fill("e2e_in");
  await input.locator("input").press("Enter");
  await expect(input).toContainText("e2e_in");
  await step();

  await test.step("a held arrow key", async () => {
    await clickTitle(leaf);
    await expect(leaf).toHaveClass(/selected/);
    const from = await nodePosition(leaf);
    for (let i = 0; i < 6; i++) await page.keyboard.down("ArrowRight"); // repeats while down
    await page.keyboard.up("ArrowRight");
    expect((await nodePosition(leaf)).x).toBeGreaterThan(from.x + 1);
    await step();
  });

  await clickTitle(added, ["Control"]);
  await expect(leaf).toHaveClass(/selected/);
  await expect(added).toHaveClass(/selected/);
  await page.keyboard.press("Delete");
  await expect(nodes).toHaveCount(2);
  await expect(wires).toHaveCount(0);
  await step();

  await walkHistory(page, canvas, states);

  await test.step("undo while a save runs", async () => {
    await saveGraph(page);
    const held = await holdResponse(page, SAVE_DRAFT);
    await undoButton(page).click();
    await held.applied; // the autosave of that undo
    // Newer than what is being saved.
    await page.keyboard.press("Control+z");
    await expectGraph(canvas, states.at(-3)!);
    held.release();
    await expect(saveStatus(page)).toHaveText("Saved", { timeout: 30_000 });
    await expectGraph(canvas, states.at(-3)!);
    await redoButton(page).click();
    await expectGraph(canvas, states.at(-2)!);
    await page.keyboard.press("Control+z");
    await expectGraph(canvas, states.at(-3)!);
    await expect(saveStatus(page)).toHaveText("Saved", { timeout: 30_000 });

    // And it is what was stored.
    await page.reload();
    await sidebarRow(page, name).click();
    await expect(nodes.locator('[data-handleid="in-In"]').first()).toBeVisible({ timeout: 30_000 });
    await expectGraph(canvas, states.at(-3)!);
  });
});

test("creator: undo keys leave fields, dialogs and the code editor alone", async ({ page }) => {
  test.setTimeout(180_000);
  const primitive = uniqueName("gain");
  await savedPrimitiveDraft(page.request, primitive);
  const { name, canvas, node } = await openComposite(page);
  await moveNodeBy(page, node(2), 0, 80);
  const moved = await graphState(canvas);
  const unchanged = async () => {
    await page.keyboard.press("Control+z");
    await expectGraph(canvas, moved);
  };

  await test.step("a text field", async () => {
    const field = page.locator("label:text-is('Name') + input");
    await expect(field).toHaveValue(name);
    await field.click();
    await field.press("End");
    await page.keyboard.type("x");
    await unchanged();
    await expect(field).toHaveValue(name);
    await field.blur();
  });

  await test.step("the node inspector's read-only code editor", async () => {
    await clickTitle(node(2));
    await page.locator(".monaco-editor .view-lines").click();
    await unchanged();
    await page.getByTitle("Close", { exact: true }).click();
  });

  await test.step("a dialog", async () => {
    await page.getByRole("button", { name: "Sources" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await unchanged();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });

  await test.step("the primitive's code editor undoes text only", async () => {
    await saveGraph(page);
    await sidebarRow(page, primitive).click();
    const code = page.locator(".monaco-editor .view-lines").first();
    await expect(code).toContainText("fn ", { timeout: 30_000 });
    await code.click();
    await page.keyboard.press("Control+Home");
    await page.keyboard.type("e2emark");
    await expect(code).toContainText("e2emark");
    await page.keyboard.press("Control+z");
    await expect(code).not.toContainText("e2emark");

    await sidebarRow(page, name).click();
    // The source can still count as changed here (line endings), which is not
    // about undo: leave it through the prompt if it shows.
    const discard = page.getByRole("button", { name: "Discard" });
    await expect(discard.or(page.locator(".composite-flow-canvas"))).toBeVisible();
    if (await discard.isVisible()) await discard.click();
    // Reopened from what was saved: the history belonged to the earlier opening.
    await expectGraph(canvas, moved);
    await expect(undoButton(page)).toBeDisabled();
    await expect(redoButton(page)).toBeDisabled();
  });
});
