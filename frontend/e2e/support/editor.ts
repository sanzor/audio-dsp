import { expect, type Locator, type Page } from "@playwright/test";
import { connect, dragStoreItem, sourceHandle, targetHandle, waitForStableViewport } from "./canvas";
import { expectSustainedOutput } from "./levels";

// Editor surface (/dashboard) steps.

/** Selects a region from the sidebar. The first click on a set row selects and collapses it, so it is clicked twice. */
export async function openRegion(page: Page, regionSetName: string, regionName: string) {
  const setRow = page.getByText(regionSetName);
  await setRow.click();
  await setRow.click();
  await page.locator("span.truncate", { hasText: new RegExp(`^${regionName}$`) }).click();
}

/** Plays the track and requires signal out of a graph the worklet reports ready. A failed module silences its node; a trap or no graph plays dry. */
export async function expectAudibleInEditor(page: Page) {
  await expect(page.getByText("Playable: yes")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Play waveform" }).click();
  await expectSustainedOutput(page, "editor-output-level", 0.01);
  await expect(page.getByText("Playable: yes")).toBeVisible();
  await page.getByRole("button", { name: "Stop playback" }).click();
}

/** The region-graph canvas and the nodes of a graph holding a Low-Pass Filter. */
export function editorCanvas(page: Page) {
  const canvas = page.locator(".editor-flow-canvas");
  const nodes = canvas.locator(".react-flow__node");
  return {
    canvas,
    nodes,
    wires: canvas.locator(".react-flow__edge"),
    input: nodes.filter({ hasText: /^Input$/ }),
    output: nodes.filter({ hasText: /^Output$/ }),
    effect: nodes.filter({ hasText: "Low-Pass Filter" }),
    area: page.locator(".canvas-area"),
    save: page.getByRole("button", { name: "Save", exact: true }),
  };
}

export const selectRegion = (page: Page, name: string) =>
  page.locator("span.truncate", { hasText: new RegExp(`^${name}$`) }).click();

export async function loaded(canvas: Locator, nodeCount: number) {
  await expect(canvas.locator(".react-flow__node")).toHaveCount(nodeCount, { timeout: 30_000 });
  await waitForStableViewport(canvas);
}

/** Lets a held save through and waits until the workspace refetch that follows it is on screen. */
export async function finishSave(page: Page, release: () => void) {
  const refetch = page.waitForResponse((r) => r.request().method() === "GET" && /\/workspaces\/\d+\/tracks$/.test(r.url()));
  release();
  await (await refetch).finished();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

/** Drops a Gain node and wires Input -> Gain -> Output in the open, empty graph. Returns the Gain node. */
export async function wireGain(page: Page) {
  const { canvas, nodes, input, output, wires } = editorCanvas(page);
  const gain = nodes.filter({ hasText: /^Gain/ });
  await dragStoreItem(page, /^Gain$/, canvas);
  await expect(gain.locator('[data-handleid^="in-"]')).toHaveCount(1);
  await connect(page, sourceHandle(input), targetHandle(gain));
  await connect(page, sourceHandle(gain), targetHandle(output));
  await expect(wires).toHaveCount(2);
  return gain;
}

/** Sets a node's first parameter through its details dialog. */
export async function setFirstParam(page: Page, node: Locator, value: string) {
  await node.dblclick();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#param-value-0").fill(value);
  await dialog.getByRole("button", { name: "Apply" }).click();
  await expect(dialog).toHaveCount(0);
}
