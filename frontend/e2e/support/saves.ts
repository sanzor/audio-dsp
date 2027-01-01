import type { Locator, Page } from "@playwright/test";

// Holding a save's response lets a spec act "while a save runs" without
// relying on timing.

/**
 * Holds the response to the next request matching `url`. The request reaches
 * the server at once; the page hears nothing until `release()`.
 * `applied` resolves once the server has answered.
 */
export async function holdResponse(page: Page, url: RegExp) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let answered!: () => void;
  const applied = new Promise<void>((resolve) => (answered = resolve));
  await page.route(
    url,
    async (route) => {
      const response = await route.fetch();
      answered();
      await gate;
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  return { applied, release };
}

/**
 * Holds the response to every request matching `url` until `release()`.
 * `applied` resolves once the server has answered the first of them.
 */
export async function holdResponses(page: Page, url: RegExp) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let answered!: () => void;
  const applied = new Promise<void>((resolve) => (answered = resolve));
  await page.route(url, async (route) => {
    const response = await route.fetch();
    answered();
    await gate;
    await route.fulfill({ response });
  });
  return { applied, release };
}

/** A React Flow node's position in graph coordinates (independent of pan and zoom). */
export async function nodePosition(node: Locator): Promise<{ x: number; y: number }> {
  const style = (await node.getAttribute("style")) ?? "";
  const match = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(style);
  if (!match) throw new Error(`no translate in node style: ${style}`);
  return { x: Number(match[1]), y: Number(match[2]) };
}

/** Drags a node by `dx`/`dy` screen pixels and returns where it ended up. */
export async function moveNodeBy(page: Page, node: Locator, dx: number, dy: number) {
  const before = await nodePosition(node);
  const box = (await node.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  await page.mouse.up();
  const after = await nodePosition(node);
  if (after.x === before.x && after.y === before.y) throw new Error("the node did not move");
  return after;
}
