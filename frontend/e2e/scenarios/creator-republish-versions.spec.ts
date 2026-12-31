import { test, expect, type Page } from "@playwright/test";
import { publishedBinary, publishedTransform, savedPrimitiveDraft } from "../support/api";
import { GAIN_SOURCE } from "../support/audio";
import { publishOpenTransform, saveSource, sidebarRow } from "../support/creator";
import { uniqueName } from "../support/session";

// Proves (decision 0021): republishing a changed primitive adds version 2, the
// Editor store shows the new name and ports without a page reload, and version
// 1 keeps its content. Name and description belong to the transform, not to a
// version (agents/transforms.md), so reading version 1 shows the current name.

test.use({ viewport: { width: 1800, height: 1000 } });

// Renames the input port and changes the sound.
const V2_SOURCE = GAIN_SOURCE.replace('PortMetadata { name: "In"', 'PortMetadata { name: "Dry"').replace(
  "s * gain)",
  "s * gain * 0.5)",
);

async function expectInStore(page: Page, name: string, inputPort: string) {
  const entry = page.locator("button.store-btn", { hasText: name });
  await expect(entry).toBeVisible({ timeout: 30_000 });
  await entry.dblclick();
  const details = page.getByRole("dialog");
  await expect(details).toContainText(name);
  await expect(details.locator("li", { hasText: new RegExp(`^${inputPort}`) })).toBeVisible({ timeout: 30_000 });
  await details.getByRole("button", { name: "Close" }).first().click();
  await expect(details).toHaveCount(0);
}

test("creator: republishing adds a version and leaves the first one unchanged", async ({ page }) => {
  test.setTimeout(240_000);
  expect(V2_SOURCE).toContain('name: "Dry"');
  const firstName = uniqueName("gain");
  const secondName = `${firstName}-v2`;
  const id = await savedPrimitiveDraft(page.request, firstName);
  const toEditor = () => page.getByRole("link", { name: "DAW" }).click();
  const toCreator = () => page.getByRole("link", { name: "CREATOR" }).click();
  const publishFailure = page.locator("span.font-mono", { hasText: /forbidden|failed|error/i });

  await page.goto("/creator");
  await sidebarRow(page, firstName).click();
  await expect(page.locator(".monaco-editor").first()).toBeVisible({ timeout: 30_000 });
  await publishOpenTransform(page);
  await expect(publishFailure).toHaveCount(0);
  await expect.poll(async () => (await publishedTransform(page.request, id)).version).toBe(1);
  const v1 = await publishedTransform(page.request, id, 1);
  const v1Binary = await publishedBinary(page.request, id, 1);

  // The Editor now has version 1 cached; everything below stays in one page load.
  await toEditor();
  await expectInStore(page, firstName, "In");

  await toCreator();
  await sidebarRow(page, firstName).click();
  await page.locator('input[type="text"]:not([placeholder])').fill(secondName);
  await saveSource(page, V2_SOURCE);
  await publishOpenTransform(page);
  await expect(publishFailure).toHaveCount(0);
  await expect.poll(async () => (await publishedTransform(page.request, id)).version).toBe(2);

  await toEditor();
  await expectInStore(page, secondName, "Dry");
  await expect(page.locator("button.store-btn", { hasText: new RegExp(`^${firstName}$`) })).toHaveCount(0);

  await test.step("the API keeps both versions", async () => {
    expect(v1.name).toBe(firstName);
    expect(await publishedTransform(page.request, id, 1)).toEqual({ ...v1, name: secondName });
    expect(await publishedBinary(page.request, id, 1)).toBe(v1Binary);

    const v2 = await publishedTransform(page.request, id, 2);
    expect(v2).toMatchObject({ name: secondName, version: 2 });
    // Typed into Monaco, so the indentation differs from the file.
    const unindented = (source: string) => source.replace(/^\s+/gm, "").trim();
    expect(unindented(v2.source_code)).toBe(unindented(V2_SOURCE));
    expect(v2.metadata_json).toContain('"Dry"');
    expect(await publishedBinary(page.request, id, 2)).not.toBe(v1Binary);
  });
});
