import { test, expect as baseExpect, type Page } from "@playwright/test";
import { removeTrack, trackWithRegionGraphs } from "../support/api";
import { dragStoreItem } from "../support/canvas";
import { editorCanvas, loaded, openRegion } from "../support/editor";
import { undoButton } from "../support/history";
import { failSaves, holdSaves, moveNodeBy, nodePosition, quietFor, saveStatus } from "../support/saves";
import { signedInSession, uniqueName } from "../support/session";

// Proves (KAN-57, decision 0022): a copy waits for the edits that are not
// stored yet and has them (KAN-62: a copied region or region set brings its
// graphs), and Clear Nodes takes account of them.

// A save, and the definitions and binaries behind it, can take seconds on a busy machine.
const expect = baseExpect.configure({ timeout: 30_000 });

test.use({ viewport: { width: 1800, height: 1000 } });

let trackId: number | undefined;

test.afterEach(async ({ request }) => {
  if (trackId !== undefined) await removeTrack(request, trackId);
  trackId = undefined;
});

/** A new region `a` with an empty graph, and `b` without one. Opens `a`. */
async function openGraph(page: Page) {
  const name = uniqueName("track");
  const [region, bare] = [`${name}-a`, `${name}-b`];
  const set = `${name}-set`;
  trackId = await trackWithRegionGraphs(page.request, name, [region, bare]);
  const { workspaceUrl, headers } = signedInSession();
  const graph = await storedGraph(page, set, bare);
  expect((await page.request.delete(`${workspaceUrl}/graphs/remove?graph_id=${graph!.graph_id}`, { headers })).ok()).toBe(true);
  await page.goto("/dashboard");
  const open = () => openRegion(page, set, region);
  await open();
  const editor = editorCanvas(page);
  await loaded(editor.canvas, 2);
  return { ...editor, name, region, bare, set, open };
}

interface StoredNode { transformId?: number | null; transform_id?: number | null; position: { x: number; y: number } }
interface Repr { nodes: StoredNode[] }
interface StoredGraph { graph_id: number; repr?: Repr; graph_state?: Repr; nodes?: StoredNode[] }
interface StoredSet { name: string; regions: { name: string; graph?: StoredGraph }[] }

/** The graph the server holds for a region, found by the set's and region's names. */
async function storedGraph(page: Page, setName: string, regionName: string): Promise<StoredGraph | undefined> {
  const { workspaceUrl, headers } = signedInSession();
  const tracks = (await (await page.request.get(`${workspaceUrl}/tracks`, { headers })).json()) as { region_sets: StoredSet[] }[];
  const sets = tracks.flatMap((track) => track.region_sets);
  return sets.find((s) => s.name === setName)?.regions.find((r) => r.name === regionName)?.graph ?? undefined;
}

async function storedNodes(page: Page, setName: string, regionName: string): Promise<StoredNode[] | undefined> {
  const graph = await storedGraph(page, setName, regionName);
  return (graph?.repr ?? graph?.graph_state ?? graph)?.nodes;
}

const row = (page: Page, text: string) => page.locator("span.truncate", { hasText: new RegExp(`^${text}$`) });

const menu = async (page: Page, rowText: string, item: string) => {
  await row(page, rowText).click({ button: "right" });
  // The context menu comes before the toolbar, which has buttons of the same names.
  await page.getByRole("button", { name: item, exact: true }).first().click();
};

/** Opens the paste dialog for a region (into its set) or a region set (into its track), named `copyName`. */
async function startPaste(page: Page, what: "region" | "set", names: { name: string; region: string; set: string }, copyName: string) {
  if (what === "region") {
    await menu(page, names.region, "Copy Region");
    await menu(page, names.set, "Paste Region");
  } else {
    await menu(page, names.set, "Copy");
    await menu(page, names.name, "Paste Region Set");
  }
  const dialog = page.getByRole("dialog");
  await dialog.locator("input").fill(copyName);
  return dialog;
}

const copyRequests = (page: Page) => {
  const urls: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && /copy/.test(r.url())) urls.push(r.url());
  });
  return urls;
};

const hasNodeAt = (nodes: StoredNode[] | undefined, at: { x: number; y: number }) =>
  !!nodes?.some((n) => Math.abs(n.position.x - at.x) < 0.01 && Math.abs(n.position.y - at.y) < 0.01);

test("autosave: a copy right after an edit waits until the edit is stored", async ({ page }) => {
  test.setTimeout(120_000);
  const copies = copyRequests(page);
  const names = await openGraph(page);
  const { canvas, input, effect, region, bare, set } = names;

  /** Starts a copy with an edit unsaved, and checks it is sent only after the edit is stored. */
  const copyAfterEdit = async (dy: number, startCopy: () => Promise<unknown>) => {
    const held = await holdSaves(page);
    const moved = await moveNodeBy(page, input, 0, dy);
    const before = copies.length;
    await startCopy();
    await expect.poll(held.count).toBe(1);
    await quietFor(page, 1000);
    expect(copies, "the copy waits for the save").toHaveLength(before);
    held.stop();
    await expect.poll(() => copies.length).toBe(before + 1);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(hasNodeAt(await storedNodes(page, set, region), moved)).toBe(true);
    return moved;
  };

  await dragStoreItem(page, "Low-Pass Filter", canvas);
  await expect(effect).toHaveCount(1);
  await expect(saveStatus(page)).toHaveText("Saved");

  await test.step("pasting the graph into another region", async () => {
    const moved = await copyAfterEdit(-60, async () => {
      // The canvas toolbar's Copy: the timeline has one too.
      const toolbar = page.getByRole("button", { name: "Clear Nodes" }).locator("..");
      await toolbar.getByRole("button", { name: "Copy", exact: true }).click();
      await menu(page, bare, "Paste Graph");
      await page.getByRole("dialog").getByRole("button", { name: "Paste" }).click();
    });
    await expect.poll(async () => (await storedNodes(page, set, bare))?.length).toBe(3);
    expect(hasNodeAt(await storedNodes(page, set, bare), moved), "the pasted graph has the edit").toBe(true);
  });

  for (const what of ["region", "set"] as const) {
    await test.step(`copying the ${what}`, async () => {
      const copyName = `${what === "region" ? region : set}-copy`;
      const moved = await copyAfterEdit(what === "region" ? 90 : -40, async () => {
        const dialog = await startPaste(page, what, names, copyName);
        await dialog.getByRole("button", { name: "Paste" }).click();
      });
      const [copySet, copyRegion] = what === "region" ? [set, copyName] : [copyName, region];
      await expect.poll(async () => hasNodeAt(await storedNodes(page, copySet, copyRegion), moved), { message: "the copy has the edit" }).toBe(true);
    });
  }
});

test("autosave: when the save before a copy fails, nothing is copied and a message shows", async ({ page }) => {
  test.setTimeout(120_000);
  const copies = copyRequests(page);
  const names = await openGraph(page);
  const { canvas, effect, region, set } = names;
  const failing = await failSaves(page, 500);
  await dragStoreItem(page, "Low-Pass Filter", canvas);
  await expect(effect).toHaveCount(1);

  for (const what of ["region", "set"] as const) {
    await test.step(`copying the ${what}`, async () => {
      const copyName = `${what === "region" ? region : set}-copy`;
      const dialog = await startPaste(page, what, names, copyName);
      await dialog.getByRole("button", { name: "Paste" }).click();
      const notice = page.getByText("Nothing was copied, because saving your latest changes failed");
      await expect(notice).toBeVisible();
      if (await dialog.isVisible()) await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await page.getByRole("button", { name: "Dismiss" }).click();
      await expect(notice).toHaveCount(0);
      expect(copies).toHaveLength(0);
      await expect(row(page, copyName)).toHaveCount(0);
    });
  }
  await expect(effect).toHaveCount(1);
  await expect(saveStatus(page)).toContainText("Not saved");
  await failing.stop();
});

test("autosave: undo after a Clear Nodes made right after an edit stores the graph again", async ({ page }) => {
  test.setTimeout(120_000);
  const { canvas, nodes, input, effect, area, open } = await openGraph(page);
  const confirmClear = async () => {
    await page.getByRole("button", { name: "Clear Nodes" }).click();
    await page.getByRole("button", { name: "Yes, Clear" }).click();
  };
  const restore = async (effects: number, movedY: number) => {
    await undoButton(page).click();
    await expect(effect).toHaveCount(effects);
    await expect(saveStatus(page)).toHaveText("Saved");
    await expect(area).toHaveAttribute("data-unsaved", "false");
    await page.reload();
    await open();
    await loaded(canvas, 2 + effects);
    await expect(effect).toHaveCount(effects);
    expect((await nodePosition(input)).y).toBeCloseTo(movedY, 3);
  };

  await test.step("with the edit not sent yet", async () => {
    await dragStoreItem(page, "Low-Pass Filter", canvas);
    await expect(effect).toHaveCount(1);
    const moved = await moveNodeBy(page, input, 0, -60);
    await confirmClear();
    await expect(nodes).toHaveCount(2);
    await restore(1, moved.y);
  });

  await test.step("with an earlier save still running", async () => {
    const held = await holdSaves(page);
    const moved = await moveNodeBy(page, input, 0, 100);
    await expect.poll(held.count).toBe(1);
    await confirmClear();
    // Clear Nodes waits for the save in flight, then replaces.
    await expect(page.getByRole("dialog")).toBeVisible();
    held.release(0);
    await expect.poll(held.count).toBe(2);
    held.release(1);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(nodes).toHaveCount(2);
    held.stop();
    await restore(1, moved.y);
  });
});
