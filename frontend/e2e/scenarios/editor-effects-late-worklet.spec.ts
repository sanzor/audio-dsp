import { test, expect, type Page } from "@playwright/test";
import { removeTrack, trackWithRegionGraph } from "../support/api";
import { connect, dragStoreItem, sourceHandle, targetHandle } from "../support/canvas";
import { editorCanvas, loaded, openRegion } from "../support/editor";
import { expectSustainedOutput } from "../support/levels";
import { uniqueName } from "../support/session";

// Proves (KAN-60): a worklet that connects after the region is selected, or
// after Compile, runs the graph without anyone touching the Effects toggle,
// and the toggle still switches between dry and processed sound.

test.use({ viewport: { width: 1800, height: 1000 } });

let trackId: number | undefined;

test.afterEach(async ({ request }) => {
  if (trackId !== undefined) await removeTrack(request, trackId);
  trackId = undefined;
});

type Held = { releaseWorklet(): void; media?: HTMLMediaElement };

/** Keeps the worklet module from loading until `releaseWorklet`, and remembers the playing media element. */
async function holdWorklet(page: Page) {
  await page.addInitScript(() => {
    const held = window as unknown as Held;
    const gate = new Promise<void>((resolve) => (held.releaseWorklet = resolve));
    const addModule = AudioWorklet.prototype.addModule;
    AudioWorklet.prototype.addModule = async function (...args) {
      await gate;
      return addModule.apply(this, args);
    };
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      held.media = this;
      return play.call(this);
    };
  });
}

const probe = (page: Page) => page.getByTestId("editor-output-level");
const rms = async (page: Page) => Number(await probe(page).getAttribute("data-rms"));
const position = (page: Page) => page.evaluate(() => (window as unknown as Held).media?.currentTime ?? 0);

/** The worklet is not connected yet; lets it connect. The output meter starts when it does. */
async function connectWorklet(page: Page) {
  await expect(probe(page)).not.toHaveAttribute("data-rms", /./);
  await page.evaluate(() => (window as unknown as Held).releaseWorklet());
  await expect(probe(page)).toHaveAttribute("data-rms", /./);
}

/** Silence while the track is really playing: several readings in a row, with the position moving on. */
async function expectSustainedSilence(page: Page) {
  const from = await position(page);
  await expect.poll(() => position(page)).toBeGreaterThan(from + 0.5);
  let streak = 0;
  await expect
    .poll(async () => (streak = (await rms(page)) < 0.001 ? streak + 1 : 0), { intervals: [100] })
    .toBeGreaterThanOrEqual(5);
  await expect.poll(() => position(page)).toBeGreaterThan(from + 1);
  expect(await rms(page)).toBeLessThan(0.001);
}

/** Plays a Gain 0 graph: silent, then dry with effects off, then silent again. */
async function expectEffectsApplied(page: Page) {
  await expect(page.getByText("Playable: yes")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Play waveform" }).click();
  await expectSustainedSilence(page);
  // The timeline's toggle: the canvas one is disabled with no region selected.
  const toggle = page.getByRole("button", { name: /^Turn effects (on|off)$/ });
  await expect(toggle).toHaveText("Effects Off");
  await toggle.click();
  await expectSustainedOutput(page, "editor-output-level", 0.01);
  await toggle.click();
  await expectSustainedSilence(page);
  await page.getByRole("button", { name: "Stop playback" }).click();
}

/** Opens a new region, with its empty graph, while the worklet is held. */
async function openRegionWithoutWorklet(page: Page) {
  const region = uniqueName("region");
  trackId = await trackWithRegionGraph(page.request, uniqueName("track"), region);
  await holdWorklet(page);
  await page.goto("/dashboard");
  await openRegion(page, `${region}-set`, region);
  const editor = editorCanvas(page);
  await loaded(editor.canvas, 2);
  return { ...editor, region };
}

/** Wires Input -> Gain (0) -> Output in the open graph. */
async function wireSilentGain(page: Page) {
  const editor = editorCanvas(page);
  const gain = editor.nodes.filter({ hasText: /^Gain/ });
  await dragStoreItem(page, /^Gain$/, editor.canvas);
  await expect(gain.locator('[data-handleid^="in-"]')).toHaveCount(1);
  await connect(page, sourceHandle(editor.input), targetHandle(gain));
  await connect(page, sourceHandle(gain), targetHandle(editor.output));
  await expect(editor.wires).toHaveCount(2);
  await gain.dblclick();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#param-value-0").fill("0");
  await dialog.getByRole("button", { name: "Apply" }).click();
  await expect(dialog).toHaveCount(0);
  const compile = async () => {
    await page.getByRole("button", { name: "Compile", exact: true }).click();
    await expect(page.getByText("Compiled: yes")).toBeVisible({ timeout: 30_000 });
  };
  return compile;
}

// Connected before there is anything to compile: the order that stayed bypassed.
test("editor: a worklet connecting after the region is selected runs the graph", async ({ page }) => {
  test.setTimeout(120_000);
  await openRegionWithoutWorklet(page);
  await connectWorklet(page);
  const compile = await wireSilentGain(page);
  await compile();
  await expectEffectsApplied(page);
});

test("editor: a graph compiled before the worklet connects runs", async ({ page }) => {
  test.setTimeout(120_000);
  await openRegionWithoutWorklet(page);
  const compile = await wireSilentGain(page);
  await compile();
  await connectWorklet(page);
  await expectEffectsApplied(page);
});

test("editor: a late worklet runs the region set's graphs when no region is selected", async ({ page }) => {
  test.setTimeout(120_000);
  const { region, save, area } = await openRegionWithoutWorklet(page);
  await wireSilentGain(page);
  await save.click();
  await expect(area).toHaveAttribute("data-unsaved", "false");
  await page.reload();
  // The first click on a set row selects the set, with no region.
  await page.getByText(`${region}-set`).click();
  await connectWorklet(page);
  await expectEffectsApplied(page);
});
