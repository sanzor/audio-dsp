import { test, expect, type Locator, type Page } from "@playwright/test";
import { removeTrack, trackWithRegionGraph, trackWithRegionGraphs } from "../support/api";
import { connect, dragStoreItem, sourceHandle, targetHandle } from "../support/canvas";
import { editorCanvas, expectAudibleInEditor, finishSave, loaded, openRegion, selectRegion } from "../support/editor";
import { expectGraph, graphState, redoButton, undoButton, walkHistory } from "../support/history";
import { expectSustainedOutput } from "../support/levels";
import { holdResponse, moveNodeBy, nodePosition } from "../support/saves";
import { uniqueName } from "../support/session";

// Proves (KAN-58): undo / redo on the region graph canvas is one step per user
// action, survives a save and Clear Nodes, belongs to the open graph only,
// leaves typing and dialogs alone and reaches the running audio.

test.use({ viewport: { width: 1800, height: 1000 } });

let trackId: number | undefined;

test.afterEach(async ({ request }) => {
  if (trackId !== undefined) await removeTrack(request, trackId);
  trackId = undefined;
});

async function openGraph(page: Page) {
  const region = uniqueName("region");
  trackId = await trackWithRegionGraph(page.request, uniqueName("track"), region);
  await page.goto("/dashboard");
  const open = () => openRegion(page, `${region}-set`, region);
  await open();
  const editor = editorCanvas(page);
  await loaded(editor.canvas, 2);
  return { ...editor, open };
}

/**
 * The first opening of a node's details fetches its definition, and that answer
 * resets the fields: typing before it lands is lost. Gets it over with.
 */
async function loadDetails(page: Page, node: Locator) {
  const fetched = page.waitForResponse(/\/api\/transforms\/\d+$/);
  await node.dblclick();
  await (await fetched).finished();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Close" }).first().click();
  await expect(dialog).toHaveCount(0);
}

async function setParam(page: Page, node: Locator, value: string) {
  await node.dblclick();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#param-value-0").fill(value);
  await dialog.getByRole("button", { name: "Apply" }).click();
  await expect(dialog).toHaveCount(0);
}

async function expectParam(page: Page, node: Locator, value: string) {
  await node.dblclick();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("#param-value-0")).toHaveValue(value);
  await dialog.getByRole("button", { name: "Close" }).first().click();
  await expect(dialog).toHaveCount(0);
}

test("editor: every action is one step, back to the start and forward again", async ({ page }) => {
  test.setTimeout(120_000);
  const { canvas, input, output, effect, wires, area } = await openGraph(page);
  await expect(undoButton(page)).toBeDisabled();
  const states = [await graphState(canvas)];
  const step = async () => states.push(await graphState(canvas));

  await dragStoreItem(page, "Low-Pass Filter", canvas);
  await expect(effect.locator('[data-handleid^="in-"]')).toHaveCount(1);
  await loadDetails(page, effect);
  await step();
  await connect(page, sourceHandle(input), targetHandle(effect));
  await expect(wires).toHaveCount(1);
  await step();
  await connect(page, sourceHandle(effect), targetHandle(output));
  await expect(wires).toHaveCount(2);
  await step();
  await moveNodeBy(page, effect, 0, 90);
  await step();
  await setParam(page, effect, "0.5");
  await step();
  await effect.click({ position: { x: 100, y: 10 } });
  await page.keyboard.press("Delete");
  await expect(effect).toHaveCount(0);
  await expect(wires).toHaveCount(0);
  await step();

  // Steps 4 and 5 differ only in the param, which only the node details show.
  await walkHistory(page, canvas, states, async (i) => {
    if (i === 4) await expectParam(page, effect, "0.18");
    if (i === 5) await expectParam(page, effect, "0.5");
    if (i === 0) await expect(area).toHaveAttribute("data-unsaved", "false");
  });
});

test("editor: undo while a save runs stays undone, unsaved and in history", async ({ page }) => {
  test.setTimeout(120_000);
  const { canvas, input, effect, area, save, open } = await openGraph(page);
  const empty = await graphState(canvas);
  await dragStoreItem(page, "Low-Pass Filter", canvas);
  await expect(effect.locator('[data-handleid^="in-"]')).toHaveCount(1);
  const added = await graphState(canvas);
  await moveNodeBy(page, input, 0, -60);
  const moved = await graphState(canvas);

  const held = await holdResponse(page, /\/graphs\/save-state$/);
  await save.click();
  await held.applied;
  await page.keyboard.press("Control+z");
  await expectGraph(canvas, added);

  await finishSave(page, held.release);
  await expectGraph(canvas, added);
  await expect(area).toHaveAttribute("data-unsaved", "true");
  await redoButton(page).click();
  await expectGraph(canvas, moved);
  await expect(area).toHaveAttribute("data-unsaved", "false");
  await undoButton(page).click();
  await undoButton(page).click();
  await expectGraph(canvas, empty);
  await expect(area).toHaveAttribute("data-unsaved", "true");
  await redoButton(page).click();
  await expectGraph(canvas, added);

  const undone = await nodePosition(input);
  await save.click();
  await expect(area).toHaveAttribute("data-unsaved", "false");
  await page.reload();
  await open();
  await loaded(canvas, 3);
  expect((await nodePosition(input)).y).toBeCloseTo(undone.y, 3);
});

test("editor: undo after Clear Nodes brings back what was shown", async ({ page }) => {
  test.setTimeout(120_000);
  const { canvas, nodes, wires, input, output, effect, area, save, open } = await openGraph(page);
  const clear = async () => {
    await page.getByRole("button", { name: "Clear Nodes" }).click();
    await page.getByRole("button", { name: "Yes, Clear" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  };

  // A saved part and unsaved edits on top of it.
  await dragStoreItem(page, "Low-Pass Filter", canvas);
  await expect(effect.locator('[data-handleid^="in-"]')).toHaveCount(1);
  await loadDetails(page, effect);
  await connect(page, sourceHandle(input), targetHandle(effect));
  await save.click();
  await expect(area).toHaveAttribute("data-unsaved", "false");
  await connect(page, sourceHandle(effect), targetHandle(output));
  await expect(wires).toHaveCount(2);
  await moveNodeBy(page, input, 0, -60);
  await setParam(page, effect, "0.5");
  await expect(area).toHaveAttribute("data-unsaved", "true");
  const shown = await graphState(canvas);

  await clear();
  await expect(nodes).toHaveCount(2);
  await expect(wires).toHaveCount(0);
  await expect(area).toHaveAttribute("data-unsaved", "false");
  const cleared = await graphState(canvas);

  await page.keyboard.press("Control+z");
  await expectGraph(canvas, shown);
  await expectParam(page, effect, "0.5");
  await expect(area).toHaveAttribute("data-unsaved", "true");
  await redoButton(page).click();
  await expectGraph(canvas, cleared);
  await expect(area).toHaveAttribute("data-unsaved", "false");
  await undoButton(page).click();
  await expectGraph(canvas, shown);

  // A node added now gets its own id and leaves the restored ones alone.
  await dragStoreItem(page, "Low-Pass Filter", canvas);
  await expect(nodes).toHaveCount(4);
  const grown = await graphState(canvas);
  expect(new Set(grown.nodes.map((n) => n.id)).size).toBe(4);
  for (const node of shown.nodes) expect(grown.nodes).toContainEqual(node);
  expect(grown.wires).toEqual(shown.wires);
  // It was dropped on top of the first effect.
  await moveNodeBy(page, effect.last(), 0, 170);

  const inputAt = await nodePosition(input);
  await save.click();
  await expect(area).toHaveAttribute("data-unsaved", "false");
  await page.reload();
  await open();
  await loaded(canvas, 4);
  await expect(wires).toHaveCount(2);
  expect((await nodePosition(input)).y).toBeCloseTo(inputAt.y, 3);
  // The two effects: the first keeps its changed param, the new one the default.
  const [upper, lower] = (await nodePosition(effect.first())).y < (await nodePosition(effect.last())).y
    ? [effect.first(), effect.last()]
    : [effect.last(), effect.first()];
  await expectParam(page, upper, "0.5");
  await expectParam(page, lower, "0.18");
});

test("editor: keys leave fields and dialogs alone, another region starts a new history", async ({ page }) => {
  test.setTimeout(120_000);
  const name = uniqueName("track");
  const [a, b] = [`${name}-a`, `${name}-b`];
  trackId = await trackWithRegionGraphs(page.request, name, [a, b]);
  await page.goto("/dashboard");
  await openRegion(page, `${name}-set`, a);
  const { canvas, effect } = editorCanvas(page);
  await loaded(canvas, 2);
  const empty = await graphState(canvas);
  await dragStoreItem(page, "Low-Pass Filter", canvas);
  await expect(effect.locator('[data-handleid^="in-"]')).toHaveCount(1);
  const added = await graphState(canvas);
  const dialog = page.getByRole("dialog");

  await test.step("a text field", async () => {
    const search = page.getByPlaceholder("Search");
    await search.fill("e2e");
    await page.keyboard.press("Control+z");
    await expectGraph(canvas, added);
    await search.blur();
  });

  await test.step("the node details dialog, in its field and outside it", async () => {
    await effect.dblclick();
    await dialog.locator("#param-value-0").fill("0.5");
    await page.keyboard.press("Control+z");
    await expectGraph(canvas, added);
    await dialog.getByRole("heading").click();
    await page.keyboard.press("Control+z");
    await expectGraph(canvas, added);
    await dialog.getByRole("button", { name: "Close" }).first().click();
    await expect(dialog).toHaveCount(0);
  });

  await test.step("a confirmation dialog", async () => {
    await page.getByRole("button", { name: "Clear Nodes" }).click();
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Control+z");
    await expectGraph(canvas, added);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
  });

  // The history was there all along.
  await page.keyboard.press("Control+z");
  await expectGraph(canvas, empty);
  await page.keyboard.press("Control+Shift+Z");
  await expectGraph(canvas, added);

  for (const region of [b, a]) {
    await test.step(`selecting ${region === a ? "the first" : "another"} region clears history`, async () => {
      await selectRegion(page, region);
      await loaded(canvas, 2);
      await expect(effect).toHaveCount(0);
      await expect(undoButton(page)).toBeDisabled();
      await expect(redoButton(page)).toBeDisabled();
      const before = await graphState(canvas);
      await page.keyboard.press("Control+z");
      await page.keyboard.press("Control+y");
      await expectGraph(canvas, before);
    });
  }
});

test("editor: undoing a param change reaches the running graph", async ({ page }) => {
  test.setTimeout(120_000);
  const { canvas, nodes, input, output, wires } = await openGraph(page);
  const gain = nodes.filter({ hasText: /^Gain/ });
  await dragStoreItem(page, /^Gain$/, canvas);
  await expect(gain.locator('[data-handleid^="in-"]')).toHaveCount(1);
  await loadDetails(page, gain);
  await connect(page, sourceHandle(input), targetHandle(gain));
  await connect(page, sourceHandle(gain), targetHandle(output));
  await expect(wires).toHaveCount(2);
  await page.getByRole("button", { name: "Compile", exact: true }).click();
  await expect(page.getByText("Playable: yes")).toBeVisible({ timeout: 30_000 });
  // A worklet that connects late stays bypassed (not an undo matter): switching
  // effects off and on again tells it to process.
  const toolbarEffects = page.getByRole("button", { name: /^Effects (On|Off)$/ }).first();
  await toolbarEffects.click();
  await expect(toolbarEffects).toHaveText("Effects On");
  await toolbarEffects.click();
  await expect(toolbarEffects).toHaveText("Effects Off");
  await expectAudibleInEditor(page);

  await page.getByRole("button", { name: "Play waveform" }).click();
  await expectSustainedOutput(page, "editor-output-level", 0.01);
  const level = page.getByTestId("editor-output-level");
  const rms = async () => Number(await level.getAttribute("data-rms"));
  const silent = () => expect.poll(rms).toBeLessThan(0.001);

  await setParam(page, gain, "0");
  await silent();
  await page.keyboard.press("Control+z");
  await expectSustainedOutput(page, "editor-output-level", 0.01);
  await redoButton(page).click();
  await silent();
  await undoButton(page).click();
  await expectSustainedOutput(page, "editor-output-level", 0.01);
});
