import { expect, test, type Locator, type Page } from "@playwright/test";

// What a React Flow canvas shows, comparable across undo and redo. Selection
// is left out on purpose.

export async function graphState(canvas: Locator) {
  const nodes = await canvas.locator(".react-flow__node").evaluateAll((elements) =>
    (elements as HTMLElement[])
      .map((node) => ({
        id: node.dataset.id!,
        at: node.style.transform,
        text: node.textContent ?? "",
        // A disabled composite node is drawn faded.
        opacity: (node.firstElementChild as HTMLElement | null)?.style.opacity ?? "",
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  );
  const wires = await canvas
    .locator(".react-flow__edge")
    .evaluateAll((elements) => elements.map((e) => e.getAttribute("data-testid")!).sort());
  return { nodes, wires };
}

export type GraphState = Awaited<ReturnType<typeof graphState>>;

export async function expectGraph(canvas: Locator, state: GraphState) {
  await expect.poll(() => graphState(canvas)).toEqual(state);
}

export const undoButton = (page: Page) => page.getByRole("button", { name: "Undo", exact: true });
export const redoButton = (page: Page) => page.getByRole("button", { name: "Redo", exact: true });

/**
 * Undoes from the last of `states` back to the first and redoes to the end,
 * checking each step. Keys and buttons alternate. `check` runs on each state.
 */
export async function walkHistory(
  page: Page,
  canvas: Locator,
  states: GraphState[],
  check: (index: number) => Promise<void> = async () => {},
) {
  const undos = [() => page.keyboard.press("Control+z"), () => undoButton(page).click()];
  const redos = [
    () => page.keyboard.press("Control+Shift+Z"),
    () => redoButton(page).click(),
    () => page.keyboard.press("Control+y"),
  ];
  await expect(redoButton(page)).toBeDisabled();
  for (let i = states.length - 2; i >= 0; i--) {
    await test.step(`undo to step ${i}`, async () => {
      await undos[(states.length - 2 - i) % undos.length]();
      await expectGraph(canvas, states[i]);
      await check(i);
    });
  }
  await expect(undoButton(page)).toBeDisabled();
  await page.keyboard.press("Control+z");
  await expectGraph(canvas, states[0]);
  for (let i = 1; i < states.length; i++) {
    await test.step(`redo to step ${i}`, async () => {
      await redos[(i - 1) % redos.length]();
      await expectGraph(canvas, states[i]);
      await check(i);
    });
  }
  await expect(redoButton(page)).toBeDisabled();
}
