import { expect, type Page } from "@playwright/test";

// Telling a muting effect (silence while the track plays) from dry sound.

type Heard = { media?: HTMLMediaElement };

/** Remembers the media element that plays. Call before the page loads. */
export const trackMedia = (page: Page) =>
  page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      (window as unknown as Heard).media = this;
      return play.call(this);
    };
  });

const position = (page: Page) => page.evaluate(() => (window as unknown as Heard).media?.currentTime ?? 0);
const rms = async (page: Page) => Number(await page.getByTestId("editor-output-level").getAttribute("data-rms"));

/** Silence while the track is really playing: several readings in a row, with the position moving on. */
export async function expectSustainedSilence(page: Page) {
  const from = await position(page);
  await expect.poll(() => position(page)).toBeGreaterThan(from + 0.3);
  let streak = 0;
  await expect
    .poll(async () => (streak = (await rms(page)) < 0.001 ? streak + 1 : 0), { intervals: [100] })
    .toBeGreaterThanOrEqual(5);
  await expect.poll(() => position(page)).toBeGreaterThan(from + 1);
  expect(await rms(page)).toBeLessThan(0.001);
}
