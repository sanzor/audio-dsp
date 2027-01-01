import { test, expect as baseExpect, type Page } from "@playwright/test";
import { removeTrack, trackWithRegionGraph, trackWithRegionGraphs } from "../support/api";
import { connect, dragStoreItem, sourceHandle, targetHandle } from "../support/canvas";
import { editorCanvas, loaded, openRegion, selectRegion, setFirstParam, wireGain } from "../support/editor";
import { expectSustainedOutput } from "../support/levels";
import { expectSustainedSilence, trackMedia } from "../support/playback";
import { quietFor, saveStatus } from "../support/saves";
import { uniqueName } from "../support/session";

// Proves (KAN-64): Compile and Save pressed before a transform has downloaded
// say they wait, and compile what is on the canvas when it arrives, leaving what
// plays alone until then; a failed download says so and Compile again recovers;
// switching region drops the wait; an autosave never compiles.

// A save, and the definitions and binaries behind it, can take seconds on a busy machine.
const expect = baseExpect.configure({ timeout: 30_000 });

test.use({ viewport: { width: 1800, height: 1000 } });

const BINARIES = /\/transforms\/binaries$/;
const WAITING = "Waiting for transforms to download...";

let trackId: number | undefined;

test.afterEach(async ({ request }) => {
  if (trackId !== undefined) await removeTrack(request, trackId);
  trackId = undefined;
});

/** One region for the whole 20 s track or, for switching, two; each with an empty graph. Opens `a`. */
async function openGraphs(page: Page, { two = false } = {}) {
  const name = uniqueName("track");
  const [a, b] = [`${name}-a`, `${name}-b`];
  trackId = two
    ? await trackWithRegionGraphs(page.request, name, [a, b])
    : await trackWithRegionGraph(page.request, name, a);
  await trackMedia(page);
  await page.goto("/dashboard");
  await openRegion(page, two ? `${name}-set` : `${a}-set`, a);
  const editor = editorCanvas(page);
  await loaded(editor.canvas, 2);
  return {
    ...editor,
    a,
    b,
    gain: editor.nodes.filter({ hasText: /^Gain/ }),
    compile: page.getByRole("button", { name: "Compile", exact: true }),
    play: page.getByRole("button", { name: "Play waveform" }),
  };
}

/** Holds every binary download from now on until `release()`. */
async function holdBinaries(page: Page) {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => (open = resolve));
  let asked = 0;
  await page.route(BINARIES, async (route) => {
    asked += 1;
    await gate;
    await route.continue();
  });
  return {
    asked: () => asked,
    async release() {
      const arrived = page.waitForResponse(BINARIES);
      open();
      await (await arrived).finished();
    },
  };
}

/** Drops a transform and wires it between Input and Output. */
async function wire(page: Page, name: RegExp) {
  const { canvas, nodes, input, output, wires } = editorCanvas(page);
  const node = nodes.filter({ hasText: name });
  await dragStoreItem(page, name, canvas);
  await expect(node.locator('[data-handleid^="in-"]')).toHaveCount(1);
  await connect(page, sourceHandle(input), targetHandle(node));
  await connect(page, sourceHandle(node), targetHandle(output));
  await expect(wires).toHaveCount(2);
  return node;
}

for (const button of ["Compile", "Save"] as const) {
  test(`compile wait: ${button} before a binary arrives waits, keeps playing, then compiles by itself`, async ({ page }) => {
    test.setTimeout(150_000);
    const { gain, nodes, compile, play, save } = await openGraphs(page);
    await wireGain(page);
    await setFirstParam(page, gain, "0");
    await compile.click();
    await expect(page.getByText("Playable: yes")).toBeVisible();

    // On the canvas, the muting Gain gives way to a Low-Pass whose binary is held back.
    // Done before playing: Delete on a node while playing also asks to delete the region.
    const held = await holdBinaries(page);
    await gain.click({ position: { x: 10, y: 10 } });
    await page.keyboard.press("Delete");
    await expect(nodes).toHaveCount(2);
    await wire(page, /Low-Pass Filter/);
    await expect.poll(held.asked).toBe(1);
    await expect(saveStatus(page)).toHaveText("Saved");
    await play.click();
    await expectSustainedSilence(page);
    await (button === "Compile" ? compile : save).click();
    await expect(page.getByText(WAITING, { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/could not be resolved|timed out|Compile failed/)).toHaveCount(0);
    await expectSustainedSilence(page); // the compiled Gain still plays
    await expect(page.getByText("Compiled: yes")).toBeVisible();

    await held.release();
    await expectSustainedOutput(page, "editor-output-level", 0.01);
    await expect(page.getByText(WAITING)).toHaveCount(0);
    await expect(page.getByText("Compiled: yes")).toBeVisible();
    await expect(page.getByText("Playable: yes")).toBeVisible();
  });
}

test("compile wait: an edit made while waiting is what gets compiled", async ({ page }) => {
  test.setTimeout(150_000);
  const { gain, compile, play } = await openGraphs(page);
  const held = await holdBinaries(page);
  await wireGain(page);
  await compile.click();
  await expect(page.getByText(WAITING, { exact: true }).first()).toBeVisible();
  // A gain of 1 would be heard; the edit mutes it.
  await setFirstParam(page, gain, "0");
  await held.release();
  await expect(page.getByText("Playable: yes")).toBeVisible();
  await play.click();
  await expectSustainedSilence(page);
});

test("compile wait: a failed download says so, and Compile again recovers", async ({ page }) => {
  test.setTimeout(150_000);
  const { compile, play, gain } = await openGraphs(page);
  let failing = true;
  await page.route(BINARIES, (route) => (failing ? route.fulfill({ status: 500, body: "e2e fault" }) : route.continue()));
  await wireGain(page);
  await setFirstParam(page, gain, "0");
  await compile.click();
  await expect(page.getByText(/Could not download a transform: .*e2e fault/).first()).toBeVisible();
  await expect(page.getByText("Compiled: no")).toBeVisible();

  failing = false;
  await compile.click();
  await expect(page.getByText("Compiled: yes")).toBeVisible();
  await expect(page.getByText("Playable: yes")).toBeVisible();
  await expect(page.getByText(/Could not download/)).toHaveCount(0);
  await play.click();
  await expectSustainedSilence(page);
});

test("compile wait: switching region drops the wait, and an autosave never compiles", async ({ page }) => {
  test.setTimeout(150_000);
  const { canvas, compile, a, b } = await openGraphs(page, { two: true });
  const held = await holdBinaries(page);
  await wireGain(page);
  await expect(saveStatus(page)).toHaveText("Saved");
  await expect(page.getByText("Compiled: no")).toBeVisible();
  await expect(page.getByText(WAITING)).toHaveCount(0);

  await compile.click();
  await expect(page.getByText(WAITING, { exact: true }).first()).toBeVisible();
  await selectRegion(page, b);
  await loaded(canvas, 2);
  await expect(page.getByText(WAITING)).toHaveCount(0);
  await held.release();
  await quietFor(page, 2000);
  await expect(page.getByText("Compiled: no")).toBeVisible();
  await expect(page.getByText(/^Compile (succeeded|failed)/)).toHaveCount(0);

  // Going back shows the graph anew, which compiles it; that is not the dropped wait.
  await selectRegion(page, a);
  await loaded(canvas, 3);
  await expect(page.getByText("Compiled: yes")).toBeVisible();
});
