import { test, expect } from "@playwright/test";
import { savedPrimitiveDraft } from "../support/api";
import { connect, dragPaletteItem, sourceHandle, targetHandle, waitForStableViewport } from "../support/canvas";
import { createTransform, publishOpenTransform, saveGraph, sidebarRow, tryIt } from "../support/creator";
import { uniqueName } from "../support/session";

// Proves: in the Creator a composite of the user's own draft leaf and a STORE
// leaf saves, validates and plays in Try It; publishing it is refused while
// the draft leaf is unpublished; after the owner publishes the leaf the
// composite publishes, and both show in the Creator sidebar and Editor store.

test.use({ viewport: { width: 1800, height: 1000 } });

test("creator: composite publish waits for its leaf, then both reach the editor store", async ({ page }) => {
  test.setTimeout(240_000);
  const leafName = uniqueName("gain");
  const compositeName = uniqueName("chain");
  await savedPrimitiveDraft(page.request, leafName);
  await page.goto("/creator");

  await test.step("build Input -> own draft -> STORE Low-Pass Filter -> Output", async () => {
    await createTransform(page, compositeName, "composite");
    const canvas = page.locator(".composite-flow-canvas");
    await expect(canvas).toBeVisible({ timeout: 30_000 });

    await dragPaletteItem(page, "Input", canvas, 30, 250);
    await waitForStableViewport(canvas);
    await dragPaletteItem(page, leafName, canvas, 100, 130); // from MY DRAFTS
    // A single-input STORE primitive, picked by name: "the first one" broke
    // once the two-input Mixer sorted ahead of it.
    await dragPaletteItem(page, /^Low-Pass Filter$/, canvas, 100, 620);
    await dragPaletteItem(page, "Output", canvas, 880, 150);

    const nodes = page.locator(".react-flow__node");
    await expect(nodes).toHaveCount(4);
    const input = nodes.filter({ hasText: /^\s*input/i }).first();
    const leaf = nodes.filter({ hasText: leafName }).first();
    const store = nodes.filter({ hasText: "Low-Pass Filter" }).first();
    const output = nodes.filter({ hasText: /^\s*output/i }).first();
    await connect(page, sourceHandle(input), targetHandle(leaf));
    await connect(page, sourceHandle(leaf), targetHandle(store));
    await connect(page, sourceHandle(store), targetHandle(output));
    await expect(page.locator(".react-flow__edge")).toHaveCount(3);
  });

  await test.step("save, validate and Try It the composite", async () => {
    await saveGraph(page);
    await page.getByRole("button", { name: "Validate" }).click();
    await expect(page.getByText(/^Valid — \d+ ports?/)).toBeVisible({ timeout: 30_000 });
    await tryIt(page);
  });

  await test.step("publishing is refused while the leaf is unpublished", async () => {
    await page.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(page.getByText(new RegExp(`leaf transform \\d+ \\(${leafName}\\) is not published yet`))).toBeVisible({
      timeout: 30_000,
    });
  });

  await test.step("the owner (not an admin) publishes the leaf", async () => {
    await sidebarRow(page, leafName).click();
    await expect(page.locator(".monaco-editor").first()).toBeVisible({ timeout: 30_000 });
    await publishOpenTransform(page);
    // Publish failures render a red message next to the button.
    await expect(page.locator("span.font-mono", { hasText: /forbidden|admin|failed|error/i })).toHaveCount(0);
  });

  await test.step("the composite now publishes", async () => {
    await sidebarRow(page, compositeName).click();
    await expect(page.locator(".composite-flow-canvas")).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(".react-flow__node")).toHaveCount(4, { timeout: 30_000 });
    await publishOpenTransform(page);
    await expect(page.getByText(/is not published yet/)).toHaveCount(0);
    await expect(page.locator("span.font-mono.truncate").filter({ hasText: /fail|error|forbidden/i })).toHaveCount(0);
  });

  await test.step("both are in the Creator sidebar and the Editor store", async () => {
    await page.reload();
    await expect(sidebarRow(page, leafName)).toBeVisible({ timeout: 30_000 });
    await expect(sidebarRow(page, compositeName)).toBeVisible();

    await page.goto("/dashboard");
    await expect(page.getByText(leafName)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(compositeName)).toBeVisible();
  });
});
