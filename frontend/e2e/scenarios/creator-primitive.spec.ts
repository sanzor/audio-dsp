import { test, expect } from "@playwright/test";
import { GAIN_SOURCE } from "../support/audio";
import { createTransform, saveSource, sidebarRow, tryIt } from "../support/creator";
import { uniqueName } from "../support/session";

// Proves: a non-admin owner creates a primitive in the Creator, Save compiles
// it on the backend, and Try It plays it (tone and a signal source) without a
// runtime error.

test("creator: save a primitive draft and Try It plays it", async ({ page }) => {
  test.setTimeout(150_000);
  const name = uniqueName("gain");
  await page.goto("/creator");

  await createTransform(page, name, "primitive");
  await saveSource(page, GAIN_SOURCE);
  await expect(sidebarRow(page, name)).toBeVisible();

  await tryIt(page);
});
