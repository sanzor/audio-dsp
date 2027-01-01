import { test, expect } from "@playwright/test";
import {
  publish,
  removeTrack,
  savedChainComposite,
  savedPrimitiveDraft,
  seededTransformId,
  trackWithRegionGraph,
} from "../support/api";
import { connect, dragStoreItem, waitForStableViewport } from "../support/canvas";
import { expectAudibleInEditor, openRegion } from "../support/editor";
import { collectConsole } from "../support/levels";
import { uniqueName } from "../support/session";

// Proves (E3): a published composite dropped into an Editor region graph is
// expanded into its leaves and is audible, both with the region selected and
// scheduled over the whole track (region set selected), with no worklet error.

test.use({ viewport: { width: 1800, height: 1000 } });

let trackId: number | undefined;

// Runs even when the test fails or times out.
test.afterEach(async ({ request }) => {
  if (trackId !== undefined) await removeTrack(request, trackId);
  trackId = undefined;
});

test("editor: a published composite is audible in a region graph", async ({ page }) => {
  test.setTimeout(180_000);
  const compositeName = uniqueName("chain");
  const regionName = uniqueName("region");

  // Published leaf + Low-Pass Filter composite and a track, made through the API.
  const leaf = await savedPrimitiveDraft(page.request, uniqueName("gain"));
  await publish(page.request, leaf, "primitive");
  const lowPass = await seededTransformId(page.request, "Low-Pass Filter");
  const composite = await savedChainComposite(page.request, compositeName, [leaf, lowPass]);
  await publish(page.request, composite, "composite");
  trackId = await trackWithRegionGraph(page.request, uniqueName("track"), regionName);

  const workletProblems = collectConsole(page, /MODULE_ERROR|RUNTIME_ERROR|Failed to initialize/);
  const overlayProblem = page.getByText(/failed to load|crashed during playback|plays dry/);
  await page.goto("/dashboard");
  const binary = page.waitForResponse(/\/transforms\/binaries$/);

  await test.step("wire Input -> composite -> Output in the region's graph", async () => {
    await openRegion(page, `${regionName}-set`, regionName);
    const canvas = page.locator(".editor-flow-canvas");
    const nodes = canvas.locator(".react-flow__node");
    await expect(canvas).toBeVisible({ timeout: 30_000 });
    await expect(nodes).toHaveCount(2, { timeout: 30_000 }); // Source and Sink come with the graph
    await waitForStableViewport(canvas);
    await dragStoreItem(page, compositeName, canvas);
    await expect(nodes).toHaveCount(3);

    const node = nodes.filter({ hasText: compositeName });
    // Named port handles appear once the composite's definition is loaded.
    await expect(node.locator('[data-handleid^="in-"]')).toHaveCount(1, { timeout: 30_000 });
    await connect(page, nodes.filter({ hasText: /^Input$/ }).locator(".source"), node.locator(".target"));
    await connect(page, node.locator(".source"), nodes.filter({ hasText: /^Output$/ }).locator(".target"));
    await expect(canvas.locator(".react-flow__edge")).toHaveCount(2);
  });

  await test.step("save, compile and hear it with the region selected", async () => {
    await page.getByRole("button", { name: "Save", exact: true }).click();
    // Compile does not retry when a binary arrives after it was pressed (older than KAN-57).
    await (await binary).finished();
    await page.getByRole("button", { name: "Compile", exact: true }).click();
    await expect(page.getByText("Compiled: yes")).toBeVisible({ timeout: 30_000 });
    // Effects are on by default: the toggle offers to turn them off.
    await expect(page.getByRole("button", { name: "Effects Off" }).first()).toBeVisible();
    await expectAudibleInEditor(page);
    await expect(overlayProblem).toHaveCount(0);
  });

  await test.step("node details on the composite opens", async () => {
    await page.locator(".editor-flow-canvas .react-flow__node", { hasText: compositeName }).dblclick();
    await expect(page.getByRole("dialog")).toContainText(compositeName);
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).first().click();
  });

  await test.step("hear it over the whole track with the region set selected", async () => {
    await page.getByText(`${regionName}-set`).click();
    await expectAudibleInEditor(page);
    await expect(overlayProblem).toHaveCount(0);
  });

  expect(workletProblems).toEqual([]);
});
