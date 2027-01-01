import { test, expect, type Page } from "@playwright/test";
import { publish, savedChainComposite, savedPrimitiveDraft } from "../support/api";
import { saveGraph, sidebarRow } from "../support/creator";
import { uniqueName } from "../support/session";

// Proves, for a primitive and a composite: Publish is held back while there are
// unsaved edits; a publish is confirmed until the next edit or selection change;
// and a publish finishing after the user moved on shows nothing on the new one.

test.use({ viewport: { width: 1800, height: 1000 } });

const publishButton = (page: Page) => page.getByRole("button", { name: "Publish", exact: true });
const publishing = (page: Page) => page.getByRole("button", { name: "Publishing…" });
const blocked = (page: Page) => page.getByText("Save before publishing");
const confirmation = (page: Page) => page.getByText(/^Published ✓/);
const nameField = (page: Page) => page.locator('input[type="text"]:not([placeholder])');

async function open(page: Page, name: string) {
  await sidebarRow(page, name).click();
  await expect(nameField(page)).toHaveValue(name, { timeout: 30_000 });
  await expect(publishButton(page).or(publishing(page))).toBeVisible({ timeout: 30_000 });
}

// Holds the next publish request until the returned function is called.
async function holdPublish(page: Page, refusal?: string) {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    "**/draft_transforms/*/publish",
    async (route) => {
      await released;
      if (refusal) await route.fulfill({ status: 400, body: refusal });
      else await route.continue();
    },
    { times: 1 }
  );
  return async () => {
    const finished = page.waitForResponse(/\/draft_transforms\/\d+\/publish/);
    release();
    await finished;
  };
}

// Publishes `name`, moves to `other` while it is running, and lets it finish there.
async function publishAndLeave(page: Page, name: string, other: string, version: number) {
  const release = await holdPublish(page);
  await publishButton(page).click();
  await expect(publishing(page)).toBeDisabled();
  await open(page, other);
  await expect(publishing(page)).toHaveCount(0);
  await open(page, name);
  await expect(publishing(page)).toBeDisabled();
  await open(page, other);
  await release();
  await expect(publishButton(page)).toBeEnabled();
  await expect(confirmation(page)).toHaveCount(0);
  await open(page, name);
  await expect(publishButton(page)).toBeEnabled();
  await expect(confirmation(page)).toHaveCount(0);

  await publishButton(page).click();
  await expect(confirmation(page)).toHaveText(`Published ✓ v${version + 1}`);

  const releaseRefused = await holdPublish(page, "publish refused for the test");
  await publishButton(page).click();
  await open(page, other);
  await releaseRefused();
  await expect(publishButton(page)).toBeEnabled();
  await expect(page.getByText("publish refused for the test")).toHaveCount(0);
}

test("creator: publish gate and confirmation, primitive", async ({ page }) => {
  test.setTimeout(240_000);
  const name = uniqueName("gate");
  const other = uniqueName("other");
  await savedPrimitiveDraft(page.request, name);
  await savedPrimitiveDraft(page.request, other);
  await page.goto("/creator");
  await open(page, name);
  await expect(blocked(page)).toHaveCount(0);

  await publishButton(page).click();
  await expect(confirmation(page)).toHaveText("Published ✓ v1");

  await test.step("an unsaved source edit holds Publish back, also after undoing it", async () => {
    // Monaco can drop input while it is still mounting: retry until it lands.
    await expect(async () => {
      await page.locator(".monaco-editor .view-line").first().click();
      await page.keyboard.press("End");
      await page.keyboard.insertText("// edit");
      await expect(publishButton(page)).toBeDisabled({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await expect(blocked(page)).toBeVisible();
    await expect(confirmation(page)).toHaveCount(0);
    // Monaco may take several undo steps to get back to the saved source.
    await expect(async () => {
      await page.keyboard.press("Control+Z");
      await expect(publishButton(page)).toBeEnabled({ timeout: 500 });
    }).toPass({ timeout: 30_000 });
    await expect(confirmation(page)).toHaveCount(0);
  });

  await test.step("an unsaved name holds Publish back until saved", async () => {
    await nameField(page).fill(`${name}-x`);
    await expect(publishButton(page)).toBeDisabled();
    await expect(blocked(page)).toBeVisible();
    await nameField(page).fill(name);
    await expect(publishButton(page)).toBeEnabled();
    await publishButton(page).click();
    await expect(confirmation(page)).toHaveText("Published ✓ v2");
    await nameField(page).fill(`${name}-x`);
    await page.getByRole("button", { name: "Save Draft" }).click();
    await expect(publishButton(page)).toBeEnabled({ timeout: 90_000 });
    await expect(confirmation(page)).toHaveCount(0);
    await nameField(page).fill(name);
    await page.getByRole("button", { name: "Save Draft" }).click();
    await expect(publishButton(page)).toBeEnabled({ timeout: 90_000 });
  });

  await test.step("selecting another transform drops the confirmation", async () => {
    await publishButton(page).click();
    await expect(confirmation(page)).toHaveText("Published ✓ v3");
    await open(page, other);
    await expect(confirmation(page)).toHaveCount(0);
    await open(page, name);
    await expect(confirmation(page)).toHaveCount(0);
  });

  await publishAndLeave(page, name, other, 4);
});

test("creator: publish gate and confirmation, composite", async ({ page }) => {
  test.setTimeout(240_000);
  const leaf = await savedPrimitiveDraft(page.request, uniqueName("gain"));
  await publish(page.request, leaf, "primitive");
  const name = uniqueName("chain");
  const other = uniqueName("chain-other");
  await savedChainComposite(page.request, name, [leaf]);
  await savedChainComposite(page.request, other, [leaf]);
  await page.goto("/creator");
  await open(page, name);
  await expect(page.locator(".react-flow__node")).toHaveCount(3, { timeout: 30_000 });

  await publishButton(page).click();
  await expect(confirmation(page)).toHaveText("Published ✓ v1");

  await test.step("an unsaved graph edit holds Publish back; undo and save don't bring the confirmation back", async () => {
    await page.locator(".react-flow__node").first().click();
    await page.keyboard.press("ArrowRight");
    await expect(publishButton(page)).toBeDisabled();
    await expect(blocked(page)).toBeVisible();
    await expect(confirmation(page)).toHaveCount(0);
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(publishButton(page)).toBeDisabled();
    await saveGraph(page);
    await expect(publishButton(page)).toBeEnabled();
    await expect(blocked(page)).toHaveCount(0);
    await expect(confirmation(page)).toHaveCount(0);
  });

  await test.step("an unsaved name holds Publish back", async () => {
    await nameField(page).fill(`${name}-x`);
    await expect(publishButton(page)).toBeDisabled();
    await expect(blocked(page)).toBeVisible();
    await nameField(page).fill(name);
    await expect(publishButton(page)).toBeEnabled();
  });

  await test.step("selecting another transform drops the confirmation", async () => {
    await publishButton(page).click();
    await expect(confirmation(page)).toHaveText("Published ✓ v2");
    await open(page, other);
    await expect(confirmation(page)).toHaveCount(0);
    await open(page, name);
    await expect(confirmation(page)).toHaveCount(0);
  });

  await publishAndLeave(page, name, other, 3);
});
