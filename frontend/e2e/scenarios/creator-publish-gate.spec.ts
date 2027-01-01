import { test, expect, type Page } from "@playwright/test";
import { draftGraph, publish, publishedTransform, savedChainComposite, savedPrimitiveDraft } from "../support/api";
import { saveStatus, sidebarRow } from "../support/creator";
import { holdResponse } from "../support/saves";
import { uniqueName } from "../support/session";

// Proves: a primitive's Publish is held back while there are unsaved edits; a
// composite's saves them first and publishes exactly what was saved (decision
// 0022), or nothing if that save fails. For both, a publish is confirmed until
// the next edit or selection change, and one finishing after the user moved on
// shows nothing on the new selection.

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
  const id = await savedChainComposite(page.request, name, [leaf]);
  await savedChainComposite(page.request, other, [leaf]);
  await page.goto("/creator");
  await open(page, name);
  await expect(page.locator(".react-flow__node")).toHaveCount(3, { timeout: 30_000 });
  const inputNode = page.locator(".react-flow__node").first();
  const SAVE_DRAFT = /\/draft_transforms\/\d+\/save$/;
  const inputX = async () => (await draftGraph(page.request, id)).nodes[0].position.x as number;
  const publishedX = async () =>
    JSON.parse((await publishedTransform(page.request, id)).metadata_json).graph.nodes[0].position.x as number;
  // Each arrow press moves the Input node, which is an unsaved change.
  const edit = async () => {
    await inputNode.click();
    await page.keyboard.press("ArrowRight");
  };
  let publishes = 0;
  page.on("request", (request) => {
    if (/\/draft_transforms\/\d+\/publish/.test(request.url())) publishes += 1;
  });

  await publishButton(page).click();
  await expect(confirmation(page)).toHaveText("Published ✓ v1");

  await test.step("an edit drops the confirmation but does not hold Publish back", async () => {
    await edit();
    await expect(confirmation(page)).toHaveCount(0);
    await expect(publishButton(page)).toBeEnabled();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(saveStatus(page)).toHaveText("Saved", { timeout: 30_000 });
    await expect(confirmation(page)).toHaveCount(0);
    await expect(blocked(page)).toHaveCount(0);
  });

  await test.step("a save that fails publishes nothing and says why", async () => {
    await page.route(SAVE_DRAFT, (route) => route.fulfill({ status: 500, body: "save refused for the test" }));
    await edit();
    const before = publishes;
    await publishButton(page).click();
    await expect(page.getByText("save refused for the test")).toBeVisible();
    await expect(saveStatus(page)).toHaveText("Not saved");
    expect(publishes).toBe(before);
    await page.unroute(SAVE_DRAFT);
    await expect(saveStatus(page)).toHaveText("Saved", { timeout: 30_000 });
  });

  await test.step("Publish saves first; an edit made meanwhile is not published", async () => {
    const held = await holdResponse(page, SAVE_DRAFT);
    await edit();
    const before = publishes;
    await publishButton(page).click();
    await held.applied;
    const clicked = await inputX();
    await edit();
    expect(publishes).toBe(before);
    await expect(publishing(page)).toBeDisabled();
    held.release();
    await expect(publishButton(page)).toBeEnabled({ timeout: 30_000 });
    expect(await publishedX()).toBe(clicked);
    await expect(confirmation(page)).toHaveCount(0);
    await expect(saveStatus(page)).toHaveText("Saved", { timeout: 30_000 });
    expect(await inputX()).toBeGreaterThan(clicked);
  });

  await test.step("a blank name holds Publish back", async () => {
    await nameField(page).fill("");
    await expect(publishButton(page)).toBeDisabled();
    await nameField(page).fill(name);
    await expect(publishButton(page)).toBeEnabled();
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
