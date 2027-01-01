import { test, expect, type Locator, type Page } from "@playwright/test";
import { removeTrack, trackWithRegionGraph } from "../support/api";
import { dragStoreItem } from "../support/canvas";
import { editorCanvas, loaded, openRegion } from "../support/editor";
import { holdResponses, moveNodeBy } from "../support/saves";
import { uniqueName } from "../support/session";

// Proves (KAN-61): a transform definition arriving while the node details are
// open does not overwrite what was typed, and each opening starts from the
// node's own values.

test.use({ viewport: { width: 1800, height: 1000 } });

// A node's definition comes by id, or in a batch for the graph on screen.
const DEFINITION = /\/api\/transforms\/(\d+|resolve)$/;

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
  return { ...editor, open, gain: editor.nodes.filter({ hasText: /^Gain/ }) };
}

const dialog = (page: Page) => page.getByRole("dialog");
const field = (page: Page) => dialog(page).locator("#param-value-0");
// The port list comes from the definition, so it shows when that has arrived.
const inputs = (page: Page) => dialog(page).getByText("Inputs (1)");

async function close(page: Page, button: "Apply" | "Close") {
  await dialog(page).getByRole("button", { name: button }).first().click();
  await expect(dialog(page)).toHaveCount(0);
}

async function expectValue(page: Page, node: Locator, value: string) {
  await node.dblclick();
  await expect(field(page)).toHaveValue(value);
  await close(page, "Close");
}

test("editor: a late definition leaves typing alone, each node opens with its own value", async ({ page }) => {
  test.setTimeout(120_000);
  const { canvas, area, save, open, gain } = await openGraph(page);
  await dragStoreItem(page, /^Gain$/, canvas);
  await expect(gain.locator('[data-handleid^="in-"]')).toHaveCount(1);
  await moveNodeBy(page, gain.first(), -150, 60);
  await dragStoreItem(page, /^Gain$/, canvas);
  await expect(gain).toHaveCount(2);
  await save.click();
  await expect(area).toHaveAttribute("data-unsaved", "false");

  // A saved node has its params before its definition is known. Its label comes
  // from the definition too, so it is told apart from Input and Output instead.
  const effects = canvas.locator(".react-flow__node").filter({ hasNotText: /^(Input|Output)$/ });
  const held = await holdResponses(page, DEFINITION);
  await page.reload();
  await open();
  await loaded(canvas, 4);
  await effects.first().dblclick();
  await held.applied;
  await expect(field(page)).toHaveValue("1");
  await field(page).fill("0.5");
  await expect(inputs(page)).toHaveCount(0);

  held.release();
  await expect(inputs(page)).toBeVisible();
  await expect(field(page)).toHaveValue("0.5");
  await close(page, "Apply");
  await expectValue(page, effects.first(), "0.5");

  // Typed but not applied is forgotten, and does not follow to another node.
  await effects.first().dblclick();
  await field(page).fill("0.25");
  await close(page, "Close");
  await expectValue(page, effects.last(), "1");
  await expectValue(page, effects.first(), "0.5");
});

test("editor: a node dropped before its definition arrives gets its fields with it", async ({ page }) => {
  test.setTimeout(120_000);
  const { canvas, gain } = await openGraph(page);
  const held = await holdResponses(page, DEFINITION);
  await dragStoreItem(page, /^Gain$/, canvas);
  await expect(gain).toHaveCount(1);
  await gain.dblclick();
  await held.applied;
  // Nothing is known about the params yet, so there is nothing to type into.
  await expect(dialog(page).getByRole("button", { name: "Apply" })).toBeVisible();
  await expect(dialog(page).locator("input")).toHaveCount(0);

  held.release();
  await expect(field(page)).toHaveValue("1");
  await field(page).fill("0.5");
  await close(page, "Apply");
  await expectValue(page, gain, "0.5");
});
