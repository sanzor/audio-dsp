import { test, expect, type Page } from "@playwright/test";
import { draftGraph, removeTrack, savedChainComposite, seededTransformId, trackWithRegionGraph } from "../support/api";
import { waitForStableViewport } from "../support/canvas";
import { saveStatus as compositeStatus, sidebarRow } from "../support/creator";
import { editorCanvas, loaded, openRegion } from "../support/editor";
import { moveNodeBy, quietFor, saveStatus as graphStatus, wouldWarnOnClose } from "../support/saves";
import { uniqueName } from "../support/session";

// Proves (KAN-57): with a failed save pending on both surfaces, closing the tab
// warns; and after logging out nothing more is sent, whoever signs in next,
// not even what waits behind a composite save still running at logout.

test.use({ viewport: { width: 1800, height: 1000 } });

// Both kinds of save.
const ANY_SAVE = /\/(graphs\/save-state|draft_transforms\/\d+\/save)$/;

let trackId: number | undefined;

test.afterEach(async ({ request }) => {
  if (trackId !== undefined) await removeTrack(request, trackId);
  trackId = undefined;
});

async function signIn(page: Page, email: string, password: string) {
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: /sign in/i }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

/** Neither surface has a Log out, and a full load would drop the edits by itself. */
async function logOut(page: Page, initials: string) {
  await page.evaluate(() => {
    history.pushState({}, "", "/account");
    dispatchEvent(new PopStateEvent("popstate"));
  });
  await page.getByRole("button", { name: initials, exact: true }).click();
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login/);
}

test("both surfaces: unsaved work warns on close and is never sent after logout", async ({ page }) => {
  test.setTimeout(180_000);
  const region = uniqueName("region");
  trackId = await trackWithRegionGraph(page.request, uniqueName("track"), region);
  const composite = uniqueName("both");
  const id = await savedChainComposite(page.request, composite, [await seededTransformId(page.request, "Low-Pass Filter")]);
  const storedComposite = await draftGraph(page.request, id);
  const running = uniqueName("running");
  const runningId = await savedChainComposite(page.request, running, [await seededTransformId(page.request, "Low-Pass Filter")]);
  // Those sent once the server had answered the logout.
  const afterLogout: string[] = [];
  let loggedOut = false;
  page.on("response", (r) => {
    if (/\/auth\/logout$/.test(r.url())) loggedOut = true;
  });
  page.on("request", (r) => {
    if (r.method() !== "PUT" || !ANY_SAVE.test(r.url())) return;
    if (loggedOut) afterLogout.push(r.url());
  });
  let failing = false;
  // The second composite's first save waits here, on its way, until released.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let held = 0;
  await page.route(ANY_SAVE, async (route) => {
    if (route.request().url().endsWith(`/draft_transforms/${runningId}/save`)) {
      held += 1;
      await gate;
      return route.continue();
    }
    return failing ? route.fulfill({ status: 500, body: "e2e fault" }) : route.continue();
  });

  await page.goto("/dashboard");
  const editor = editorCanvas(page);
  await openRegion(page, `${region}-set`, region);
  await loaded(editor.canvas, 2);
  const inputAt = await editor.input.getAttribute("style");
  expect(await wouldWarnOnClose(page)).toBe(false);

  failing = true;
  await moveNodeBy(page, editor.input, 0, -60);
  await expect(graphStatus(page)).toContainText("Not saved");

  await page.getByRole("link", { name: "CREATOR" }).click();
  // The Editor's failed save alone still warns here.
  expect(await wouldWarnOnClose(page)).toBe(true);
  const canvas = page.locator(".composite-flow-canvas");
  await sidebarRow(page, composite).click();
  await expect(canvas.locator('[data-handleid="in-In"]')).toHaveCount(1, { timeout: 30_000 });
  await waitForStableViewport(canvas);
  await moveNodeBy(page, canvas.locator('.react-flow__node[data-id="1"]'), 0, 80);
  await expect(compositeStatus(page)).toHaveText("Not saved");

  const runningNode = canvas.locator('.react-flow__node[data-id="1"]');
  await sidebarRow(page, running).click();
  await expect(compositeStatus(page)).toHaveText("Saved");
  await expect(canvas.locator('[data-handleid="in-In"]')).toHaveCount(1, { timeout: 30_000 });
  await waitForStableViewport(canvas);
  const sentFirst = await moveNodeBy(page, runningNode, 0, 80);
  await expect.poll(() => held).toBe(1);
  const waiting = await moveNodeBy(page, runningNode, 0, 80);
  await expect(compositeStatus(page)).toHaveText("Saving…");

  await test.step("the browser asks before closing", async () => {
    const asked = page.waitForEvent("dialog");
    await page.evaluate(() => void setTimeout(() => location.reload()));
    const dialog = await asked;
    expect(dialog.type()).toBe("beforeunload");
    await dialog.dismiss();
  });

  await logOut(page, "TU");
  await quietFor(page, 500);
  expect(afterLogout, "saves sent after logging out").toEqual([]);
  expect(await wouldWarnOnClose(page)).toBe(false);

  await test.step("nor under another user, also when the running save finishes", async () => {
    await signIn(page, "admin@gmail.com", "admin");
    failing = false;
    const answered = page.waitForResponse((r) => r.url().endsWith(`/draft_transforms/${runningId}/save`));
    release();
    expect((await answered).ok()).toBe(true);
    await page.getByRole("link", { name: "CREATOR" }).click();
    await page.evaluate(() => dispatchEvent(new Event("online")));
    // Past the retry delays and the 10 s upper limit of a pending save.
    await quietFor(page, 12_000);
    expect(afterLogout).toEqual([]);
    expect(await wouldWarnOnClose(page)).toBe(false);
    const stored = (await draftGraph(page.request, runningId)).nodes[0].position.y;
    expect(stored).toBeCloseTo(sentFirst.y, 3);
    expect(stored).not.toBeCloseTo(waiting.y, 3);
  });

  await test.step("nor after signing in again", async () => {
    await logOut(page, "A");
    await signIn(page, "test@gmail.com", "test");
    await openRegion(page, `${region}-set`, region);
    await loaded(editor.canvas, 2);
    await expect(graphStatus(page)).toHaveText("Saved");
    expect(await editor.input.getAttribute("style")).toBe(inputAt);
    await page.getByRole("link", { name: "CREATOR" }).click();
    await page.evaluate(() => dispatchEvent(new Event("online")));
    await quietFor(page, 5000);
    expect(afterLogout).toEqual([]);
    expect(await draftGraph(page.request, id)).toEqual(storedComposite);
    await expect(compositeStatus(page).filter({ hasText: "Not saved" })).toHaveCount(0);
  });
});
