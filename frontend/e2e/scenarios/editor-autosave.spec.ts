import { test, expect as baseExpect, type Page } from "@playwright/test";
import { removeTrack, trackWithRegionGraphs } from "../support/api";
import { dragStoreItem } from "../support/canvas";
import { editorCanvas, loaded, openRegion, selectRegion, setFirstParam, wireGain } from "../support/editor";
import { redoButton, undoButton } from "../support/history";
import { expectSustainedOutput } from "../support/levels";
import { SAVE_STATE, holdSaves, moveNodeBy, nodePosition, quietFor, saveStatus, watchSaves } from "../support/saves";
import { uniqueName } from "../support/session";

// Proves (KAN-57, decision 0022): the Editor stores region graphs by itself —
// after a change and on leaving, never on opening, clicking or mid-drag,
// without compiling or touching playback — and Save still saves and compiles.

// A save, and the definitions and binaries behind it, can take seconds on a busy machine.
const expect = baseExpect.configure({ timeout: 30_000 });

test.use({ viewport: { width: 1800, height: 1000 } });

// Past the 1 s debounce, with room to spare.
const QUIET_MS = 2500;

let trackId: number | undefined;

test.afterEach(async ({ request }) => {
  if (trackId !== undefined) await removeTrack(request, trackId);
  trackId = undefined;
});

/** A new track with regions `a` and `b` in one set, each with an empty graph; opens `a`. */
async function openGraphs(page: Page) {
  const name = uniqueName("track");
  const [a, b] = [`${name}-a`, `${name}-b`];
  trackId = await trackWithRegionGraphs(page.request, name, [a, b]);
  await page.goto("/dashboard");
  const set = `${name}-set`;
  const open = () => openRegion(page, set, a);
  await open();
  const editor = editorCanvas(page);
  await loaded(editor.canvas, 2);
  return { ...editor, a, b, set, open };
}

const compiledBadge = (page: Page) => page.getByText(/^(Not )?Compiled$/);

test("autosave: nothing on opening, clicking or mid-drag; edits survive a reload without Save", async ({ page }) => {
  test.setTimeout(120_000);
  const sent = watchSaves(page);
  const { canvas, nodes, input, output, effect, area, open } = await openGraphs(page);

  await test.step("opening a graph and clicking around", async () => {
    await canvas.click({ position: { x: 15, y: 15 } });
    await input.click();
    await canvas.click({ position: { x: 15, y: 15 } });
    await quietFor(page, QUIET_MS);
    expect(sent).toHaveLength(0);
    await expect(saveStatus(page)).toHaveText("Saved");
  });

  const drag = async (dy: number) => {
    const box = (await input.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + dy, { steps: 8 });
  };

  await test.step("a drag sends nothing until it ends", async () => {
    await drag(-60);
    await quietFor(page, QUIET_MS);
    expect(sent).toHaveLength(0);
    await page.mouse.up();
    await expect.poll(() => sent.length).toBe(1);
    await expect(saveStatus(page)).toHaveText("Saved");
  });

  await test.step("a drag started before a pending save is due holds it back", async () => {
    await dragStoreItem(page, "Low-Pass Filter", canvas);
    await expect(effect).toHaveCount(1);
    await drag(100);
    await quietFor(page, QUIET_MS);
    expect(sent).toHaveLength(1);
    await page.mouse.up();
    await expect.poll(() => sent.length).toBe(2);
    await expect(saveStatus(page)).toHaveText("Saved");
    await expect(area).toHaveAttribute("data-unsaved", "false");
  });

  await expect(compiledBadge(page)).toHaveText("Not Compiled");
  const positions = [await nodePosition(input), await nodePosition(output), await nodePosition(effect)];
  await page.reload();
  await open();
  await loaded(canvas, 3);
  await expect(nodes).toHaveCount(3);
  for (const [i, node] of [input, output, effect].entries()) {
    const now = await nodePosition(node);
    expect(now.x).toBeCloseTo(positions[i].x, 3);
    expect(now.y).toBeCloseTo(positions[i].y, 3);
  }
  await quietFor(page, QUIET_MS);
  expect(sent, "reopening a saved graph sends nothing").toHaveLength(2);
});

test("autosave: leaving at once keeps the edit, whatever is left for", async ({ page }) => {
  test.setTimeout(120_000);
  const { canvas, input, effect, a, b, set, open } = await openGraphs(page);
  // A first drop fetches the definition. Without it the defaults arrive after the drop,
  // as a second edit that may be saved apart from the first.
  const withDefaults = page.waitForRequest((r) => SAVE_STATE.test(r.url()) && (r.postData() ?? "").includes("alpha"));
  await dragStoreItem(page, "Low-Pass Filter", canvas);
  await withDefaults;
  await undoButton(page).click();
  await expect(effect).toHaveCount(0);
  await expect(saveStatus(page)).toHaveText("Saved");
  const sent = watchSaves(page);
  const workspace = page.locator(".project-card.active > div").last().locator("div").first();
  const workspaceName = (await workspace.textContent())!;
  const workspaceId = await page.evaluate(
    () => JSON.parse(localStorage.getItem("audio-dsp-project")!).state.activeProject.project_id as number,
  );
  // No save reaches the server until released, so what comes back after leaving
  // can only be what the page kept.
  const held = await holdSaves(page);

  await test.step("another region", async () => {
    await dragStoreItem(page, "Low-Pass Filter", canvas);
    await expect(effect).toHaveCount(1);
    await selectRegion(page, b);
    await expect.poll(held.count).toBe(1);
    await loaded(canvas, 2);
    await selectRegion(page, a);
    await loaded(canvas, 3);
    await expect(saveStatus(page)).toHaveText("Saving…");
    held.release(0);
    await expect(saveStatus(page)).toHaveText("Saved");
  });

  await test.step("another project", async () => {
    const moved = await moveNodeBy(page, input, 0, -60);
    await page.locator(".project-card:not(.active)").first().click();
    await expect.poll(held.count).toBe(2);
    await expect(page.getByText(set)).toHaveCount(0);
    await page.locator(".project-card", { hasText: workspaceName }).click();
    await open();
    await loaded(canvas, 3);
    expect((await nodePosition(input)).y).toBeCloseTo(moved.y, 3);
    held.release(1);
    await expect(saveStatus(page)).toHaveText("Saved");
  });

  await test.step("the Creator and back", async () => {
    const moved = await moveNodeBy(page, input, 0, 120);
    await page.getByRole("link", { name: "CREATOR" }).click();
    await expect(page).toHaveURL(/\/creator/);
    await expect.poll(held.count).toBe(3);
    await page.getByRole("link", { name: "DAW" }).click();
    await open();
    await loaded(canvas, 3);
    expect((await nodePosition(input)).y).toBeCloseTo(moved.y, 3);
    held.release(2);
    await expect(saveStatus(page)).toHaveText("Saved");
  });

  expect(sent).toHaveLength(3);
  for (const save of sent) expect(save.url).toContain(`/workspaces/${workspaceId}/graphs/save-state`);
  held.stop();
  const kept = await nodePosition(input);
  await page.reload();
  await open();
  await loaded(canvas, 3);
  expect((await nodePosition(input)).y).toBeCloseTo(kept.y, 3);
});

test("autosave: undo is stored too, and Save still saves and compiles", async ({ page }) => {
  test.setTimeout(120_000);
  const sent = watchSaves(page);
  const { canvas, wires, effect, area, save, open } = await openGraphs(page);
  await dragStoreItem(page, "Low-Pass Filter", canvas);
  await expect(effect).toHaveCount(1);
  await expect(saveStatus(page)).toHaveText("Saved");

  await undoButton(page).click();
  await expect(effect).toHaveCount(0);
  await expect(saveStatus(page)).toHaveText("Saved");
  await expect(area).toHaveAttribute("data-unsaved", "false");
  await page.reload();
  await open();
  await loaded(canvas, 2);
  await expect(effect).toHaveCount(0);

  // Compile does not wait for a binary still on its way.
  const binary = page.waitForResponse(/\/transforms\/binaries$/);
  await wireGain(page);
  await (await binary).finished();
  await undoButton(page).click();
  await expect(wires).toHaveCount(1);
  await redoButton(page).click();
  await expect(wires).toHaveCount(2);
  await expect(saveStatus(page)).toHaveText("Saved");
  await expect(compiledBadge(page)).toHaveText("Not Compiled");

  // Save with an edit that is not sent yet: sent at once, then compiled.
  const before = sent.length;
  await moveNodeBy(page, canvas.locator(".react-flow__node", { hasText: /^Gain/ }), 0, 90);
  await save.click();
  await expect.poll(() => sent.length).toBeGreaterThan(before);
  await expect(compiledBadge(page)).toHaveText("Compiled", { timeout: 30_000 });
  await expect(page.getByText("Playable: yes")).toBeVisible({ timeout: 30_000 });
  await expect(saveStatus(page)).toHaveText("Saved");
});

type Probe = { media?: HTMLMediaElement; worklet: string[]; peak: number; sampler?: number };

test("autosave: playback goes on, with no message to the worklet and no dry gap", async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    const probe = window as unknown as Probe;
    probe.worklet = [];
    const post = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (this: MessagePort, ...args: Parameters<typeof post>) {
      const type = (args[0] as { type?: unknown } | null)?.type;
      if (typeof type === "string" && /^(SET_GRAPH|SET_REGION_GRAPHS|SET_BYPASS|UPDATE_PARAMS|CLEAR_GRAPH)$/.test(type)) probe.worklet.push(type);
      return post.apply(this, args);
    } as typeof post;
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      probe.media = this;
      return play.call(this);
    };
  });
  const { canvas, effect } = await openGraphs(page);

  // Gain 0: any moment of dry signal is heard as a peak.
  // Compile does not wait for a binary still on its way.
  const binary = page.waitForResponse(/\/transforms\/binaries$/);
  const gain = await wireGain(page);
  await (await binary).finished();
  await page.getByRole("button", { name: "Compile", exact: true }).click();
  await expect(page.getByText("Playable: yes")).toBeVisible({ timeout: 30_000 });
  await setFirstParam(page, gain, "0");
  await expect(saveStatus(page)).toHaveText("Saved");
  await page.getByRole("button", { name: "Play waveform" }).click();
  const rms = () => page.getByTestId("editor-output-level").getAttribute("data-rms").then(Number);
  const position = () => page.evaluate(() => (window as unknown as Probe).media?.currentTime ?? 0);
  await expect.poll(position).toBeGreaterThan(0.5);
  await expect.poll(rms).toBeLessThan(0.001);

  const from = await position();
  await page.evaluate(() => {
    const probe = window as unknown as Probe;
    const level = document.querySelector('[data-testid="editor-output-level"]')!;
    probe.worklet = [];
    probe.peak = 0;
    probe.sampler = window.setInterval(() => (probe.peak = Math.max(probe.peak, Number(level.getAttribute("data-rms")))), 20);
  });
  await moveNodeBy(page, gain, 0, 90);
  await dragStoreItem(page, "Low-Pass Filter", canvas);
  await expect(effect).toHaveCount(1);
  await expect(saveStatus(page)).toHaveText("Saved");
  await quietFor(page, 1500);
  const result = await page.evaluate(() => {
    const probe = window as unknown as Probe;
    window.clearInterval(probe.sampler);
    return { peak: probe.peak, worklet: probe.worklet, paused: probe.media!.paused, at: probe.media!.currentTime };
  });
  expect(result.worklet).toEqual([]);
  expect(result.peak).toBeLessThan(0.001);
  expect(result.paused).toBe(false);
  expect(result.at).toBeGreaterThan(from + 1);

  // The silence was the graph's: dry signal is there behind it.
  await page.getByRole("button", { name: /^Turn effects (on|off)$/ }).click();
  await expectSustainedOutput(page, "editor-output-level", 0.01);
});

test("autosave: the region set plays the latest edit before the server has it", async ({ page }) => {
  test.setTimeout(120_000);
  const { a, set } = await openGraphs(page);
  // Compile does not wait for a binary still on its way.
  const binary = page.waitForResponse(/\/transforms\/binaries$/);
  const gain = await wireGain(page);
  await (await binary).finished();
  await page.getByRole("button", { name: "Compile", exact: true }).click();
  await expect(page.getByText("Playable: yes")).toBeVisible({ timeout: 30_000 });
  await expect(saveStatus(page)).toHaveText("Saved");

  const held = await holdSaves(page);
  await setFirstParam(page, gain, "0");
  // The first click on a set row selects the set, leaving the region.
  await page.getByText(set).click();
  await expect.poll(held.count).toBe(1);

  const level = page.getByTestId("editor-output-level");
  const expectSilence = async () => {
    let streak = 0;
    await expect
      .poll(async () => (streak = Number(await level.getAttribute("data-rms")) < 0.001 ? streak + 1 : 0), { intervals: [100] })
      .toBeGreaterThanOrEqual(8);
  };
  const toggle = page.getByRole("button", { name: /^Turn effects (on|off)$/ });
  await page.getByRole("button", { name: "Play waveform" }).click();
  // The first region is 10 s long and the graph under test is its graph.
  await expectSilence();
  await toggle.click();
  await expectSustainedOutput(page, "editor-output-level", 0.01);
  await toggle.click();
  await expectSilence();
  await page.getByRole("button", { name: "Stop playback" }).click();

  held.stop();
  await page.reload();
  await openRegion(page, set, a);
  await expect(gain).toHaveCount(1);
  await gain.dblclick();
  await expect(page.getByRole("dialog").locator("#param-value-0")).toHaveValue("0");
});
