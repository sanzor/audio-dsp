import { test, expect as baseExpect, type Page } from "@playwright/test";
import { removeTrack, trackWithRegionGraphs } from "../support/api";
import { dragStoreItem } from "../support/canvas";
import { editorCanvas, loaded, openRegion, selectRegion } from "../support/editor";
import { failSaves, moveNodeBy, quietFor, saveStatus, watchSaves, wouldWarnOnClose, type SaveFault } from "../support/saves";
import { signedInSession, uniqueName } from "../support/session";

// Proves (KAN-57, decision 0022): a failed autosave keeps the edit, says so and
// warns on closing; passing faults recover by themselves, permanent ones are
// not repeated; a deleted graph or an ended session stops the saves.

// A save, and the definitions and binaries behind it, can take seconds on a busy machine.
const expect = baseExpect.configure({ timeout: 30_000 });

test.use({ viewport: { width: 1800, height: 1000 } });

let trackId: number | undefined;

test.afterEach(async ({ request }) => {
  if (trackId !== undefined) await removeTrack(request, trackId);
  trackId = undefined;
});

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

async function addEffect(page: Page) {
  const { canvas, effect } = editorCanvas(page);
  await dragStoreItem(page, "Low-Pass Filter", canvas);
  await expect(effect).toHaveCount(1);
}

const faults: { fault: SaveFault; name: string; recovers: boolean }[] = [
  { fault: 500, name: "a server error", recovers: true },
  { fault: "network", name: "a network error", recovers: true },
  { fault: 403, name: "a 403", recovers: false },
];

for (const { fault, name, recovers } of faults) {
  test(`autosave: after ${name} the edit is kept, shown as not saved, and later stored`, async ({ page }) => {
    test.setTimeout(150_000);
    const sent = watchSaves(page);
    const { canvas, effect, area, a, b, save, open } = await openGraphs(page);
    expect(await wouldWarnOnClose(page)).toBe(false);

    const failing = await failSaves(page, fault);
    await addEffect(page);
    await expect(saveStatus(page)).toContainText("Not saved");
    await expect(effect).toHaveCount(1);
    await expect(area).toHaveAttribute("data-unsaved", "true");

    if (!recovers) {
      // A retry would come after 2 s, then 4 s.
      await quietFor(page, 8000);
      expect(sent).toHaveLength(1);
    }

    await test.step("the browser asks before closing", async () => {
      const asked = page.waitForEvent("dialog");
      await page.evaluate(() => void setTimeout(() => location.reload()));
      const dialog = await asked;
      expect(dialog.type()).toBe("beforeunload");
      await dialog.dismiss();
      await expect(effect).toHaveCount(1);
    });

    await test.step("another region, the Creator, and back", async () => {
      await selectRegion(page, b);
      await loaded(canvas, 2);
      await expect(saveStatus(page)).toHaveText("Not saved: another graph");
      expect(await wouldWarnOnClose(page)).toBe(true);
      await page.getByRole("link", { name: "CREATOR" }).click();
      await page.getByRole("link", { name: "DAW" }).click();
      await openRegion(page, `${a.slice(0, -2)}-set`, a);
      await loaded(canvas, 3);
      await expect(effect).toHaveCount(1);
      await expect(saveStatus(page)).toContainText("Not saved");
    });

    await failing.stop();
    if (!recovers) {
      const before = sent.length;
      await quietFor(page, 5000);
      expect(sent, "no retry of its own after a client error").toHaveLength(before);
      await save.click();
    }
    await expect(saveStatus(page)).toHaveText("Saved", { timeout: 45_000 });
    await expect(area).toHaveAttribute("data-unsaved", "false");
    expect(await wouldWarnOnClose(page)).toBe(false);

    await page.reload();
    await open();
    await loaded(canvas, 3);
    await expect(effect).toHaveCount(1);
  });
}

test("autosave: closing the tab warns while an edit is only pending", async ({ page }) => {
  test.setTimeout(120_000);
  const { canvas, input } = await openGraphs(page);
  expect(await wouldWarnOnClose(page)).toBe(false);
  await moveNodeBy(page, input, 0, -60);
  expect(await wouldWarnOnClose(page)).toBe(true);
  await expect(saveStatus(page)).toHaveText("Saved");
  expect(await wouldWarnOnClose(page)).toBe(false);
  await loaded(canvas, 2);
});

test("autosave: deleting the region stops its saves, pending or failed", async ({ page }) => {
  test.setTimeout(120_000);
  const sent = watchSaves(page);
  const { canvas, input, a, b } = await openGraphs(page);
  const removeSelected = async (region: string) => {
    await page.locator("span.truncate", { hasText: new RegExp(`^${region}$`) }).click({ button: "right" });
    // The context menu comes before the toolbar's own Delete.
    await page.getByRole("button", { name: "Delete", exact: true }).first().click();
    const removed = page.waitForResponse((r) => r.request().method() === "DELETE" && /regions/.test(r.url()));
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    expect((await removed).ok()).toBe(true);
    await expect(page.locator("span.truncate", { hasText: new RegExp(`^${region}$`) })).toHaveCount(0);
  };

  await test.step("a failed save waiting for its retry", async () => {
    const failing = await failSaves(page, 500);
    await addEffect(page);
    await expect(saveStatus(page)).toContainText("Not saved");
    await removeSelected(a);
    const before = sent.length;
    // Retries would be due after 2 s and 4 s more.
    await quietFor(page, 7000);
    expect(sent).toHaveLength(before);
    await expect(page.getByText(/Not saved/)).toHaveCount(0);
    expect(await wouldWarnOnClose(page)).toBe(false);
    await failing.stop();
  });

  await test.step("at once after an edit", async () => {
    await selectRegion(page, b);
    await loaded(canvas, 2);
    await moveNodeBy(page, input, 0, -60);
    await removeSelected(b);
    const before = sent.length;
    await quietFor(page, 2500);
    expect(sent).toHaveLength(before);
    await expect(page.getByText(/Not saved/)).toHaveCount(0);
  });
});

test("autosave: a graph deleted elsewhere is reported as gone and not saved again", async ({ page }) => {
  test.setTimeout(120_000);
  const sent = watchSaves(page);
  const { input } = await openGraphs(page);
  await moveNodeBy(page, input, 0, -60);
  await expect(saveStatus(page)).toHaveText("Saved");
  const { workspaceUrl, headers } = signedInSession();
  const removed = await page.request.delete(`${workspaceUrl}/graphs/remove?graph_id=${sent[0].graphId}`, { headers });
  expect(removed.ok()).toBe(true);

  // Hold the refetch the 404 triggers, so the message can be read.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/workspaces\/\d+\/tracks$/, async (route) => {
    await gate;
    await route.continue();
  });
  await moveNodeBy(page, input, 0, 60);
  await expect(saveStatus(page)).toContainText("Not saved: the graph no longer exists");
  release();

  await expect(page.getByText("No Graph")).toBeVisible();
  await quietFor(page, 7000);
  expect(sent).toHaveLength(2);
  await expect(page.getByText(/Not saved/)).toHaveCount(0);
  expect(await wouldWarnOnClose(page)).toBe(false);
});

test("autosave: a pending failed save is dropped at logout and never sent under a new session", async ({ page }) => {
  test.setTimeout(150_000);
  const sent = watchSaves(page);
  const { canvas, effect, set, a } = await openGraphs(page);
  // The dashboard has no link to a page with a working Log out, and a full load
  // would drop the pending edit by itself: move inside the app.
  const goTo = (path: string) =>
    page.evaluate((path) => {
      history.pushState({}, "", path);
      dispatchEvent(new PopStateEvent("popstate"));
    }, path);
  const logOut = async (initials: string) => {
    await page.getByRole("button", { name: initials, exact: true }).click();
    await page.getByRole("button", { name: "Log out" }).click();
    await expect(page).toHaveURL(/\/login/);
  };
  const signIn = async (email: string, password: string) => {
    await page.locator("#email").fill(email);
    await page.locator("#password").fill(password);
    await page.getByRole("button", { name: /sign in/i }).click();
    await expect(page).not.toHaveURL(/\/login/);
  };

  const failing = await failSaves(page, 500);
  await addEffect(page);
  await expect(saveStatus(page)).toContainText("Not saved");
  await goTo("/account");
  await logOut("TU");
  await failing.stop();
  const before = sent.length;

  await test.step("as another user", async () => {
    await signIn("admin@gmail.com", "admin");
    await page.evaluate(() => dispatchEvent(new Event("online")));
    await quietFor(page, 10_000);
    expect(sent).toHaveLength(before);
    expect(await wouldWarnOnClose(page)).toBe(false);
    await goTo("/account");
    await logOut("A");
  });

  await test.step("as the same user again", async () => {
    await signIn("test@gmail.com", "test");
    await expect(page).toHaveURL(/\/dashboard/);
    await openRegion(page, set, a);
    await loaded(canvas, 2);
    await expect(effect).toHaveCount(0);
    await page.evaluate(() => dispatchEvent(new Event("online")));
    await quietFor(page, 5000);
    expect(sent).toHaveLength(before);
    await expect(page.getByText(/Not saved/)).toHaveCount(0);
  });
});
