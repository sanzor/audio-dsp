import { test, expect as baseExpect, type Locator, type Page } from "@playwright/test";
import { removeTrack, trackWithRegionGraph } from "../support/api";
import { editorCanvas, loaded, setFirstParam, wireGain } from "../support/editor";
import { expectSustainedOutput } from "../support/levels";
import { expectSustainedSilence, trackMedia } from "../support/playback";
import { SAVE_STATE, moveNodeBy, nodePosition, saveStatus } from "../support/saves";
import { signedInSession, uniqueName } from "../support/session";

// Proves (KAN-62): copying a region, a region set or a track brings the graphs,
// with the edit made just before, shown at once and after a reload; the copy and
// the original change apart; and the workspace refetch after a copy keeps an
// unsaved edit elsewhere.

// A save, and the definitions and binaries behind it, can take seconds on a busy machine.
const expect = baseExpect.configure({ timeout: 30_000 });

test.use({ viewport: { width: 1800, height: 1000 } });

const created: number[] = [];

test.afterEach(async ({ request }) => {
  for (const id of created.splice(0)) await removeTrack(request, id);
});

interface StoredRegion { name: string; graph?: { graph_id: number; repr?: object; graph_state?: object } }
interface StoredTrack { track_id: number; name: string; region_sets: { name: string; regions: StoredRegion[] }[] }

/** Where a region sits: its track, set and region names (copies repeat the inner ones). */
type Place = [track: string, set: string, region: string];

async function storedTracks(page: Page): Promise<StoredTrack[]> {
  const { workspaceUrl, headers } = signedInSession();
  return (await page.request.get(`${workspaceUrl}/tracks`, { headers })).json();
}

async function storedGraph(page: Page, [track, set, region]: Place) {
  const graph = (await storedTracks(page))
    .find((t) => t.name === track)?.region_sets.find((s) => s.name === set)
    ?.regions.find((r) => r.name === region)?.graph;
  return graph && { id: graph.graph_id, state: (graph.repr ?? graph.graph_state) as { nodes: { position: { x: number; y: number } }[] } };
}

const hasNodeAt = async (page: Page, place: Place, at: { x: number; y: number }) =>
  !!(await storedGraph(page, place))?.state.nodes.some((n) => Math.abs(n.position.x - at.x) < 0.01 && Math.abs(n.position.y - at.y) < 0.01);

// The sidebar tree: a track holds its sets, a set its regions.
const branch = (within: Locator | Page, rowClass: string, name: string) =>
  within.locator(`div:has(> div.${rowClass} > span.truncate:text-is("${name}"))`);
const trackTree = (page: Page, track: string) => branch(page, "tree-node:not(.tree-node-indented)", track);
const setTree = (page: Page, [track, set]: Place) => branch(trackTree(page, track), "tree-node-indented", set);
const rowOf = (tree: Locator) => tree.locator("> div.tree-node").first();
const regionRow = (page: Page, place: Place) =>
  setTree(page, place).locator("div.tree-node-indented-2", { has: page.locator(`span:text-is("${place[2]}")`) });

/** Selects a region. A click on a track or set row also folds it, so each is clicked twice. */
async function select(page: Page, place: Place) {
  for (const row of [rowOf(trackTree(page, place[0])), rowOf(setTree(page, place))]) {
    await row.click();
    await row.click();
  }
  await regionRow(page, place).click();
}

const menu = async (page: Page, row: Locator, item: string) => {
  await row.click({ button: "right" });
  // The context menu comes before the toolbar, which has buttons of the same names.
  await page.getByRole("button", { name: item, exact: true }).first().click();
};

const submit = async (page: Page, name: string, button: string) => {
  const dialog = page.getByRole("dialog");
  await dialog.locator("input").fill(name);
  await dialog.getByRole("button", { name: button }).click();
  await expect(dialog).toHaveCount(0);
};

const kinds = {
  region: {
    place: ([track, set, region]: Place): Place => [track, set, `${region}-copy`],
    copy: async (page: Page, from: Place, to: Place) => {
      await menu(page, regionRow(page, from), "Copy Region");
      await menu(page, rowOf(setTree(page, from)), "Paste Region");
      await submit(page, to[2], "Paste");
    },
  },
  "region set": {
    place: ([track, set, region]: Place): Place => [track, `${set}-copy`, region],
    copy: async (page: Page, from: Place, to: Place) => {
      await menu(page, rowOf(setTree(page, from)), "Copy");
      await menu(page, rowOf(trackTree(page, from[0])), "Paste Region Set");
      await submit(page, to[1], "Paste");
    },
  },
  track: {
    place: ([track, set, region]: Place): Place => [`${track}-copy`, set, region],
    copy: async (page: Page, from: Place, to: Place) => {
      const source = (await storedTracks(page)).find((t) => t.name === from[0])!;
      // Nothing in the UI opens the paste-track dialog (older than KAN-62), so it is opened through the app's store.
      await page.evaluate(async (trackId) => {
        const { useUIStore } = await import("/src/editor/state/UIStore.ts" as string);
        useUIStore.getState().openModal({ type: "pasteTrack", trackId });
      }, source.track_id);
      await submit(page, to[0], "Save");
    },
  },
};

for (const [kind, { place, copy }] of Object.entries(kinds)) {
  test(`copy: a ${kind} brings its graph with the latest edit, apart from the original`, async ({ page }) => {
    test.setTimeout(180_000);
    test.skip(kind === "track" && !!process.env.E2E_EXTERNAL_STACK, "opens the dialog through a Vite source module");
    const make = async (): Promise<Place> => {
      const [track, region] = [uniqueName("track"), uniqueName("region")];
      created.push(await trackWithRegionGraph(page.request, track, region));
      return [track, `${region}-set`, region];
    };
    const original = await make();
    const other = await make();
    const copied = place(original);
    await trackMedia(page);
    await page.goto("/dashboard");
    const { canvas, input, output, effect, nodes } = editorCanvas(page);
    const gain = nodes.filter({ hasText: /^Gain/ });
    const open = async (at: Place, count: number) => {
      await select(page, at);
      await loaded(canvas, count);
    };

    await open(original, 2);
    const muting = await wireGain(page);
    await setFirstParam(page, muting, "0");
    await expect(saveStatus(page)).toHaveText("Saved");

    // An edit of another track's graph that cannot be saved for now.
    await open(other, 2);
    const otherId = (await storedGraph(page, other))!.id;
    let failing = true;
    await page.route(SAVE_STATE, (route) =>
      failing && route.request().postDataJSON().graphId === otherId
        ? route.fulfill({ status: 500, body: "e2e fault" })
        : route.continue(),
    );
    const unsaved = await moveNodeBy(page, output, 0, 90);
    await expect(saveStatus(page)).toContainText("Not saved");

    await open(original, 3);
    const edited = await moveNodeBy(page, input, 0, -70);
    const refetched = page.waitForResponse((r) => r.request().method() === "GET" && /\/workspaces\/\d+\/tracks$/.test(r.url()));
    await copy(page, original, copied);
    await (await refetched).finished();
    if (kind === "track") created.push((await storedTracks(page)).find((t) => t.name === copied[0])!.track_id);

    await test.step("the copy shows its graph at once, with the edit", async () => {
      await open(copied, 3);
      expect(await nodePosition(input)).toEqual(edited);
      await expect(canvas.locator(".react-flow__edge")).toHaveCount(2);
      expect(await hasNodeAt(page, copied, edited)).toBe(true);
    });

    await test.step("the unsaved edit elsewhere survived the refetch", async () => {
      await open(other, 2);
      expect(await nodePosition(output)).toEqual(unsaved);
      await expect(saveStatus(page)).toContainText("Not saved");
      failing = false;
      await page.evaluate(() => dispatchEvent(new Event("online"))); // retries at once
      await expect.poll(() => hasNodeAt(page, other, unsaved), { timeout: 70_000 }).toBe(true);
    });

    await test.step("after a reload, editing either one leaves the other as it was", async () => {
      await page.reload();
      await open(copied, 3);
      expect(await nodePosition(input)).toEqual(edited);
      const before = (await storedGraph(page, original))!.state;
      const inCopy = await moveNodeBy(page, output, 0, 80);
      await expect.poll(() => hasNodeAt(page, copied, inCopy)).toBe(true);
      expect((await storedGraph(page, original))!.state).toEqual(before);

      await open(original, 3);
      expect(await nodePosition(input)).toEqual(edited);
      const copyBefore = (await storedGraph(page, copied))!.state;
      const inOriginal = await moveNodeBy(page, gain, 0, -80);
      await expect.poll(() => hasNodeAt(page, original, inOriginal)).toBe(true);
      expect((await storedGraph(page, copied))!.state).toEqual(copyBefore);
      await open(copied, 3);
      expect(await nodePosition(output)).toEqual(inCopy);
      await expect(effect).toHaveCount(0);
    });

    await test.step("the copy plays its audio through its effect", async () => {
      // The gain of 0 mutes; with effects off the audio itself is heard.
      await expect(page.getByText("Playable: yes")).toBeVisible();
      await page.getByRole("button", { name: "Play waveform" }).click();
      await expectSustainedSilence(page);
      await page.getByRole("button", { name: /^Turn effects (on|off)$/ }).click();
      await expectSustainedOutput(page, "editor-output-level", 0.01);
    });
  });
}
