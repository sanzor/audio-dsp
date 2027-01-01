import type { Locator, Page, Route } from "@playwright/test";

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

// ── Autosave (Editor region graphs) ──────────────────────────────────────

export const SAVE_STATE = /\/graphs\/save-state$/;

export interface SentSave {
  url: string;
  graphId: number;
  state: string;
}

/** Every graph save the page sends from now on, in order. */
export function watchSaves(page: Page): SentSave[] {
  const saves: SentSave[] = [];
  page.on("request", (request) => {
    if (request.method() !== "PUT" || !SAVE_STATE.test(request.url())) return;
    const { graphId, state } = request.postDataJSON() as { graphId: number; state: string };
    saves.push({ url: request.url(), graphId, state });
  });
  return saves;
}

/**
 * Holds every graph save until it is released by its position (0 = first).
 * With `applyFirst`, the first one reaches the server at once and only its
 * response waits; all others wait before the server sees them, so that what
 * the server holds stays older than what the canvas shows.
 */
export async function holdSaves(page: Page, { applyFirst = false } = {}) {
  const releases: (() => void)[] = [];
  let seen = 0;
  // Not unrouted on stop: that would take over the requests still being held.
  let open = false;
  await page.route(SAVE_STATE, async (route) => {
    const apply = applyFirst && seen++ === 0;
    const response = apply ? await route.fetch() : undefined;
    if (!open) await new Promise<void>((release) => releases.push(release));
    if (response) await route.fulfill({ response });
    else await route.continue();
  });
  return {
    /** Saves held so far (an applied one counts once the server has answered). */
    count: () => releases.length,
    release: (index: number) => releases[index](),
    /** Releases what is held and lets later saves through. */
    stop() {
      open = true;
      releases.forEach((release) => release());
    },
  };
}

export type SaveFault = 500 | 403 | "network";

/** Makes every graph save fail until `stop()`. */
export async function failSaves(page: Page, fault: SaveFault) {
  const handler = async (route: Route) => {
    if (fault === "network") return route.abort("failed");
    // The API is cross-origin: without the header this would look like a network error.
    await route.fulfill({ status: fault, body: "e2e fault", headers: { "access-control-allow-origin": "*" } });
  };
  await page.route(SAVE_STATE, handler);
  return { stop: () => page.unroute(SAVE_STATE, handler) };
}

/**
 * Lets `ms` pass in the page. Only for showing that nothing happens: there is
 * no state to wait for, so pick a time past the timer that would have fired.
 */
export const quietFor = (page: Page, ms: number) =>
  page.evaluate((ms) => new Promise((done) => setTimeout(done, ms)), ms);

export const saveStatus = (page: Page) => page.getByRole("status", { name: "Save status" });

/** Whether closing the tab now would ask first. */
export const wouldWarnOnClose = (page: Page) =>
  page.evaluate(() => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
