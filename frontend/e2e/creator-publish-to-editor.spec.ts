import { readFileSync } from "node:fs";
import { test, expect, type APIRequestContext, type Page, type Locator } from "@playwright/test";

// Cross-surface scenario (agents/skills/publish-transform-and-use-in-editor):
// a NON-admin owner (test@gmail.com) authors a primitive, chains it with a
// published store transform in a composite, hits the publish gate, publishes
// the leaf then the composite, and finds both in the Editor's store panel.
//
// Everything created is prefixed `e2e-`. Published transforms cannot be
// deleted, so they remain in the local dev DB after a run.

// New primitives start with an EMPTY source ("Source is empty."), so the spec
// supplies a known-good one: the seeded Gain transform.
const GAIN_SOURCE = readFileSync(
  new URL("../../database/seeds/transform_wasm/gain.rs", import.meta.url),
  "utf8",
);

type FormDataParts = NonNullable<Parameters<APIRequestContext["post"]>[1]>["multipart"];

const stamp = Date.now();
const PRIMITIVE_NAME = `e2e-gain-${stamp}`;
const COMPOSITE_NAME = `e2e-chain-${stamp}`;

test.describe.configure({ mode: "serial" });

const sidebarRow = (page: Page, name: string): Locator =>
  page.locator("aside button", { hasText: name }).first();

async function createTransform(page: Page, name: string, kind: "primitive" | "composite") {
  await page.getByTitle("New Transform").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByPlaceholder("Transform name").fill(name);
  await dialog.getByRole("button", { name: kind === "primitive" ? /^Primitive/ : /^Composite$/ }).click();
  await dialog.getByRole("button", { name: "Submit" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(sidebarRow(page, name)).toBeVisible();
}

// The status bar's hidden probe carries the measured RMS of the worklet output.
async function outputRms(page: Page) {
  return Number(await page.getByTestId("creator-output-level").getAttribute("data-rms"));
}

// Audio must actually come out, and the transform must not have trapped: a trap
// leaves the dry input passing through (non-zero) but shows ENGINE: ERROR.
async function expectAudibleWithoutError(page: Page) {
  await expect(page.getByText("ENGINE: PLAYING")).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => outputRms(page), { timeout: 15_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  await expect(page.getByText("ENGINE: ERROR")).toHaveCount(0);
  await expect(page.getByText("ENGINE: PLAYING")).toBeVisible();
}

// "Try It" on the default test tone, then on a seeded signal source.
async function tryIt(page: Page) {
  const runtimeErrors: string[] = [];
  const onConsole = (m: { text(): string }) => {
    if (m.text().includes("RUNTIME_ERROR")) runtimeErrors.push(m.text());
  };
  page.on("console", onConsole);
  const select = page.locator("footer select");

  await select.selectOption("tone");
  const preview = page.getByRole("button", { name: "Preview tone" });
  await expect(preview).toBeEnabled({ timeout: 30_000 });
  await preview.click();
  await expectAudibleWithoutError(page);
  await page.getByRole("button", { name: "Stop preview" }).click();
  await expect(page.getByText("ENGINE: IDLE")).toBeVisible();

  const sourceValue = await select
    .locator("option")
    .evaluateAll((opts) => (opts as HTMLOptionElement[]).map((o) => o.value).find((v) => v.startsWith("source:")));
  expect(sourceValue, "seed data should provide at least one signal source").toBeTruthy();
  await select.selectOption(sourceValue!);

  const play = page.getByRole("button", { name: "Play waveform" });
  await expect(play).toBeEnabled({ timeout: 30_000 });
  await play.click();
  await expectAudibleWithoutError(page);
  await page.getByRole("button", { name: "Stop waveform playback" }).click();
  await expect(page.getByText("ENGINE: IDLE")).toBeVisible();

  page.off("console", onConsole);
  expect(runtimeErrors).toEqual([]);
}

async function dragPaletteItem(page: Page, itemText: string, target: Locator, dx: number, dy: number) {
  const item = page.locator("aside [draggable=true]", { hasText: itemText }).first();
  await expect(item).toBeVisible();
  const box = await target.boundingBox();
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  await item.dispatchEvent("dragstart", { dataTransfer });
  const pos = { clientX: box!.x + dx, clientY: box!.y + dy };
  await target.dispatchEvent("dragover", { dataTransfer, ...pos });
  await target.dispatchEvent("drop", { dataTransfer, ...pos });
  await item.dispatchEvent("dragend", { dataTransfer });
}

async function connect(page: Page, from: Locator, to: Locator) {
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  await page.mouse.move(a!.x + a!.width / 2, a!.y + a!.height / 2, { steps: 3 });
  await page.waitForTimeout(150);
  await page.mouse.down();
  await page.mouse.move((a!.x + b!.x) / 2, (a!.y + b!.y) / 2, { steps: 5 });
  await page.mouse.move(b!.x + b!.width / 2, b!.y + b!.height / 2, { steps: 5 });
  await page.mouse.up();
}

// The token and workspace the browser is signed in with, as saved by auth.setup.ts.
function signedInWorkspace() {
  const saved = JSON.parse(readFileSync(new URL("./.auth/user.json", import.meta.url), "utf8")) as {
    origins: { localStorage: { name: string; value: string }[] }[];
  };
  const entries = saved.origins.flatMap((origin) => origin.localStorage);
  const stored = (key: string) => JSON.parse(entries.find((entry) => entry.name === key)!.value).state;
  return {
    url: `/api/v1/workspaces/${stored("audio-dsp-project").activeProject.project_id}`,
    headers: { Authorization: `Bearer ${stored("audio-dsp-auth").token}` },
  };
}

// 220 Hz sine, mono 16-bit WAV.
function sineWav(seconds: number): Buffer {
  const rate = 44100;
  const frames = rate * seconds;
  const wav = Buffer.alloc(44 + frames * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + frames * 2, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(1, 22); // channels
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) {
    wav.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 220 * i) / rate) * 8000), 44 + i * 2);
  }
  return wav;
}

// Removed by afterEach, which also runs when the test fails or times out.
const createdTrackIds: number[] = [];

test.afterEach(async ({ request }) => {
  for (const trackId of createdTrackIds.splice(0)) {
    const { url, headers } = signedInWorkspace();
    const response = await request.delete(`${url}/tracks/remove?track_id=${trackId}`, { headers });
    expect(response.ok(), `remove track ${trackId}: ${response.status()}`).toBeTruthy();
  }
});

// A track with one full-length region and an empty graph, made through the API.
async function createRegionGraph(request: APIRequestContext, trackName: string, regionName: string) {
  const { url, headers } = signedInWorkspace();
  const post = async (path: string, options: { data?: object; multipart?: FormDataParts }) => {
    const response = await request.post(`${url}${path}`, { headers, ...options });
    expect(response.ok(), `${path}: ${response.status()} ${await response.text()}`).toBeTruthy();
    return response.json();
  };

  const track = await post("/tracks/add-track-multi", {
    multipart: {
      name: trackName,
      extension: "wav",
      samples: { name: "samples.wav", mimeType: "audio/wav", buffer: sineWav(20) },
    },
  });
  createdTrackIds.push(track.track_id);

  const set = await post("/region-sets/create", { data: { name: `${regionName}-set`, trackId: track.track_id } });
  const withRegion = await post("/regions/add", {
    data: { regionSetId: set.id ?? set.regionSetId, startTime: 0, endTime: 20, name: regionName },
  });
  const region = withRegion.regions[0];
  await post("/graphs/create", { data: { name: `${regionName}-graph`, region_id: region.regionId ?? region.region_id } });
}

async function dragPaletteStoreItem(page: Page, name: string, canvas: Locator) {
  const item = page.locator("button.store-btn", { hasText: name });
  await expect(item).toBeVisible({ timeout: 30_000 });
  const box = await canvas.boundingBox();
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  await item.dispatchEvent("dragstart", { dataTransfer });
  const pos = { clientX: box!.x + box!.width / 2 - 100, clientY: box!.y + 20 };
  const pane = canvas.locator("xpath=..");
  await pane.dispatchEvent("dragover", { dataTransfer, ...pos });
  await pane.dispatchEvent("drop", { dataTransfer, ...pos });
  await item.dispatchEvent("dragend", { dataTransfer });
}

// Plays the track and requires signal out of a graph the worklet reports ready.
// (A failed module silences its node; a trap or no graph plays dry.)
async function expectAudibleInEditor(page: Page) {
  await expect(page.getByText("Playable: yes")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Play waveform" }).click();
  await expect
    .poll(async () => Number(await page.getByTestId("editor-output-level").getAttribute("data-rms")), { timeout: 15_000 })
    .toBeGreaterThan(0.01);
  await page.waitForTimeout(500);
  await expect(page.getByText("Playable: yes")).toBeVisible();
  await page.getByRole("button", { name: "Stop playback" }).click();
}

test.use({ viewport: { width: 1800, height: 1000 } });

test("owner publishes primitive + composite; both appear in the editor store", async ({ page }) => {
  test.setTimeout(240_000);
  page.on("pageerror", (e) => console.log("PAGEERROR:", e.message));

  await page.goto("/creator");

  // 1. Create + Save primitive (Save compiles on the backend).
  await test.step("1. create and save a primitive draft", async () => {
    await createTransform(page, PRIMITIVE_NAME, "primitive");
    const monaco = page.locator(".monaco-editor").first();
    await expect(monaco).toBeVisible({ timeout: 30_000 });
    // Typing Rust key-by-key trips Monaco auto-closing/auto-indent; insertText
    // delivers the whole source as one real input event instead.
    // Monaco mounts before the store buffer for the new draft is initialised,
    // so an early edit can be dropped; retry until Save Draft sees it as dirty.
    const save = page.getByRole("button", { name: "Save Draft" });
    await expect(async () => {
      await monaco.click();
      await page.keyboard.press("Control+A");
      await page.keyboard.insertText(GAIN_SOURCE);
      await expect(save).toBeEnabled({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await save.click();
    await expect(page.getByRole("button", { name: "Saving…" })).toHaveCount(0, { timeout: 90_000 });
    await expect(page.getByText(/^Failed:/)).toHaveCount(0);
    await expect(save).toBeDisabled(); // clean again => save succeeded
    await expect(sidebarRow(page, PRIMITIVE_NAME)).toBeVisible();
  });

  // 2. Try It on the primitive.
  await test.step("2. primitive Try It loads without error", async () => {
    await tryIt(page);
  });

  // 3. Composite: MY DRAFTS primitive + a STORE transform, wired I -> leaves -> O.
  await test.step("3. build, save, validate, try composite", async () => {
    await createTransform(page, COMPOSITE_NAME, "composite");
    const canvas = page.locator(".composite-flow-canvas");
    await expect(canvas).toBeVisible({ timeout: 30_000 });

    // MY DRAFTS must list the saved primitive.
    await expect(page.locator("aside [draggable=true]", { hasText: PRIMITIVE_NAME })).toBeVisible({ timeout: 30_000 });

    await dragPaletteItem(page, "Input", canvas, 30, 250);
    // reactflow fitView re-centres the canvas once the first node lands; let it
    // settle so the later drop coordinates map onto a stable viewport.
    await page.waitForTimeout(800);
    await dragPaletteItem(page, PRIMITIVE_NAME, canvas, 100, 130);
    // STORE: a seeded single-input primitive. Picking "the first one" broke once
    // other published transforms (e.g. the two-input Mixer) sorted ahead of it.
    const storeSection = page.locator("aside", { hasText: "COMPOSITE I/O" }).locator("> div").last();
    const storeItem = storeSection.locator("[draggable=true]", { hasText: /^Low-Pass Filter$/ }).first();
    await expect(storeItem, "seed data should provide the Low-Pass Filter primitive").toBeVisible();
    const storeName = (await storeItem.innerText()).trim();
    await dragPaletteItem(page, storeName, canvas, 100, 620);
    await dragPaletteItem(page, "Output", canvas, 880, 150);

    const nodes = page.locator(".react-flow__node");
    await expect(nodes).toHaveCount(4);
    const nodeOf = (text: string) => nodes.filter({ hasText: text }).first();
    const inputNode = nodes.filter({ hasText: /^\s*input/i }).first();
    const outputNode = nodes.filter({ hasText: /^\s*output/i }).first();
    const gainNode = nodeOf(PRIMITIVE_NAME);
    const storeNode = nodeOf(storeName);

    const src = (n: Locator) => n.locator(".react-flow__handle.source").first();
    const tgt = (n: Locator) => n.locator(".react-flow__handle.target").first();

    // Input -> gain -> store transform -> Output.
    await connect(page, src(inputNode), tgt(gainNode));
    await connect(page, src(gainNode), tgt(storeNode));
    await connect(page, src(storeNode), tgt(outputNode));
    await expect(page.locator(".react-flow__edge")).toHaveCount(3);

    await page.getByRole("button", { name: "Save Draft" }).click();
    await expect(page.getByRole("button", { name: "Saving…" })).toHaveCount(0, { timeout: 60_000 });
    await expect(page.getByRole("button", { name: "Save Draft" })).toBeDisabled();

    await page.getByRole("button", { name: "Validate" }).click();
    await expect(page.getByText(/^Valid — \d+ ports?/)).toBeVisible({ timeout: 30_000 });

    await tryIt(page);
  });

  // 4. Composite publish must be blocked by the unpublished leaf.
  await test.step("4. composite publish blocked: leaf not published", async () => {
    await page.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(page.getByText(/is not published yet/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(new RegExp(`leaf transform \\d+ \\(${PRIMITIVE_NAME}\\) is not published yet`))).toBeVisible();
  });

  // 5. Owner (non-admin) publishes the primitive.
  await test.step("5. publish the primitive as owner", async () => {
    await sidebarRow(page, PRIMITIVE_NAME).click();
    await expect(page.locator(".monaco-editor").first()).toBeVisible({ timeout: 30_000 });
    const publish = page.getByRole("button", { name: "Publish", exact: true });
    await publish.click();
    await expect(page.getByRole("button", { name: "Publishing…" })).toHaveCount(0, { timeout: 60_000 });
    // Publish failures render a red message next to the button; its title is the error.
    await expect(page.locator("span.font-mono", { hasText: /forbidden|admin|failed|error/i })).toHaveCount(0);
  });

  // 6. Composite publish now succeeds.
  await test.step("6. publish the composite", async () => {
    await sidebarRow(page, COMPOSITE_NAME).click();
    await expect(page.locator(".composite-flow-canvas")).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(".react-flow__node")).toHaveCount(4, { timeout: 30_000 });
    await page.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(page.getByRole("button", { name: "Publishing…" })).toHaveCount(0, { timeout: 60_000 });
    await expect(page.getByText(/is not published yet/)).toHaveCount(0);
    await expect(page.locator("span.font-mono.truncate", { hasText: /./ }).filter({ hasText: /fail|error|forbidden/i })).toHaveCount(0);
  });

  // 7. Editor store lists both; creator sidebar still lists both.
  await test.step("7. editor store and creator sidebar list both", async () => {
    await page.reload();
    await expect(sidebarRow(page, PRIMITIVE_NAME)).toBeVisible({ timeout: 30_000 });
    await expect(sidebarRow(page, COMPOSITE_NAME)).toBeVisible();

    await page.goto("/dashboard");
    await page.waitForLoadState("networkidle");
    await expect(page.getByText(PRIMITIVE_NAME)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(COMPOSITE_NAME)).toBeVisible();
  });

  // 8. The published composite runs in an Editor region graph (E3).
  await test.step("8. composite is audible in an editor region graph", async () => {
    const trackName = `e2e-track-${stamp}`;
    const regionName = `e2e-region-${stamp}`;
    await createRegionGraph(page.request, trackName, regionName);
    await page.reload();

    const workletProblems: string[] = [];
    page.on("console", (m) => {
      if (/MODULE_ERROR|RUNTIME_ERROR|Failed to initialize/.test(m.text())) workletProblems.push(m.text());
    });
    const overlayProblem = page.getByText(/failed to load|crashed during playback|plays dry/);

    // The first click on a sidebar row selects it and also collapses it.
    const setRow = page.getByText(`${regionName}-set`);
    await setRow.click();
    await setRow.click();
    await page.locator("span.truncate", { hasText: new RegExp(`^${regionName}$`) }).click();

    const canvas = page.locator(".editor-flow-canvas");
    const nodes = canvas.locator(".react-flow__node");
    await expect(canvas).toBeVisible({ timeout: 30_000 });
    // Source and Sink come with the graph.
    await expect(nodes).toHaveCount(2, { timeout: 30_000 });
    await page.waitForTimeout(500);
    await dragPaletteStoreItem(page, COMPOSITE_NAME, canvas);
    await expect(nodes).toHaveCount(3);

    const composite = nodes.filter({ hasText: COMPOSITE_NAME });
    // Named port handles appear once the composite's definition is loaded.
    await expect(composite.locator('[data-handleid^="in-"]')).toHaveCount(1, { timeout: 30_000 });
    await connect(page, nodes.filter({ hasText: /^Input$/ }).locator(".source"), composite.locator(".target"));
    await connect(page, composite.locator(".source"), nodes.filter({ hasText: /^Output$/ }).locator(".target"));
    await expect(canvas.locator(".react-flow__edge")).toHaveCount(2);

    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByRole("button", { name: "Compile", exact: true }).click();
    await expect(page.getByText("Compiled: yes")).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Effects On" }).first().click();
    await expectAudibleInEditor(page);
    await expect(overlayProblem).toHaveCount(0);

    // Node details on a composite node opens without crashing.
    await composite.dblclick();
    await expect(page.getByRole("dialog")).toContainText(COMPOSITE_NAME);
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).first().click();

    // The same graph scheduled over the track (region set selected).
    await page.getByText(`${regionName}-set`).click();
    await expectAudibleInEditor(page);
    await expect(overlayProblem).toHaveCount(0);

    expect(workletProblems).toEqual([]);
  });
});
