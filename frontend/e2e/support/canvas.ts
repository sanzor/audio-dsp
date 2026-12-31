import { expect, type Locator, type Page } from "@playwright/test";

// React Flow interactions shared by the Creator composite canvas and the
// Editor region-graph canvas. HTML5 drag-and-drop can't be done with the
// mouse in Playwright, so drops dispatch the DOM events with one DataTransfer.

async function dropOn(page: Page, item: Locator, target: Locator, clientX: number, clientY: number) {
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  await item.dispatchEvent("dragstart", { dataTransfer });
  await target.dispatchEvent("dragover", { dataTransfer, clientX, clientY });
  await target.dispatchEvent("drop", { dataTransfer, clientX, clientY });
  await item.dispatchEvent("dragend", { dataTransfer });
}

/** Drags a sidebar palette entry onto `canvas`, `dx`/`dy` from its top-left corner. */
export async function dragPaletteItem(page: Page, itemText: string | RegExp, canvas: Locator, dx: number, dy: number) {
  const item = page.locator("aside [draggable=true]", { hasText: itemText }).first();
  await expect(item).toBeVisible({ timeout: 30_000 });
  const box = (await canvas.boundingBox())!;
  await dropOn(page, item, canvas, box.x + dx, box.y + dy);
}

/** Drags an Editor STORE entry onto the region-graph canvas. */
export async function dragStoreItem(page: Page, name: string | RegExp, canvas: Locator) {
  const item = page.locator("button.store-btn", { hasText: name });
  await expect(item).toBeVisible({ timeout: 30_000 });
  const box = (await canvas.boundingBox())!;
  await dropOn(page, item, canvas.locator("xpath=.."), box.x + box.width / 2 - 100, box.y + 20);
}

/** Drags a wire from one handle to another. */
export async function connect(page: Page, from: Locator, to: Locator) {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await from.hover();
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 5 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 5 });
  await page.mouse.up();
}

/**
 * React Flow re-fits the view after nodes land. Waits until the viewport
 * transform stops changing, so later coordinates map onto a stable view.
 */
export async function waitForStableViewport(canvas: Locator) {
  const viewport = canvas.locator(".react-flow__viewport").first();
  let last = "";
  await expect
    .poll(
      async () => {
        const now = (await viewport.getAttribute("style")) ?? "";
        const stable = now === last;
        last = now;
        return stable;
      },
      { intervals: [200], timeout: 10_000 },
    )
    .toBe(true);
}

export const sourceHandle = (node: Locator) => node.locator(".react-flow__handle.source").first();
export const targetHandle = (node: Locator) => node.locator(".react-flow__handle.target").first();
