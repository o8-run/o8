import { HOLD_MS } from "@oper8/client-runtime/state/o8-hold";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { ConfirmDialogHost } from "~/components/ConfirmDialogHost";
import { point as pointAt } from "../../../test/holdDown";
import { act, fakeTimers, render } from "../../../test/render";
import { HoldButton } from "./hold-button";

async function openHoldButton() {
  const onHeld = vi.fn();
  const ui = (disabled: boolean) => (
    <>
      <HoldButton
        label="Hold to merge"
        question="Merge it? It goes in right away."
        onHeld={onHeld}
        disabled={disabled}
      />
      <ConfirmDialogHost />
    </>
  );
  const screen = await render(ui(false));
  const button = screen.getByRole("button", { name: "Hold to merge" });
  const element = button.element() as HTMLButtonElement;
  const press = (repeat = false) =>
    act(() => {
      element.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, repeat }),
      );
    });
  const point = (type: string, on: EventTarget = element, init?: PointerEventInit) =>
    pointAt(type, on, init);
  const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
  return {
    onHeld,
    button,
    element,
    press,
    point,
    wait,
    disable: () => screen.rerender(ui(true)),
    [Symbol.asyncDispose]: () => screen[Symbol.asyncDispose](),
  };
}

it("acts once after a full press, and not at all after a short one", async () => {
  await using hold = await openHoldButton();
  using _timers = fakeTimers();
  await hold.point("pointerdown");
  await hold.wait(HOLD_MS - 50);
  await expect.element(page.getByText("Keep holding")).toBeVisible();
  await hold.point("pointerup");
  await hold.wait(HOLD_MS);
  expect(hold.onHeld).not.toHaveBeenCalled();

  await hold.point("pointerdown");
  await hold.wait(3 * HOLD_MS);
  await hold.point("pointerup");
  expect(hold.onHeld).toHaveBeenCalledOnce();
});

it("lets go when the finger leaves, a second one lands, the page scrolls or the focus goes", async () => {
  await using hold = await openHoldButton();
  using _timers = fakeTimers();
  const endings = [
    () => hold.point("pointerout", hold.element, { relatedTarget: document.body }),
    () => hold.point("pointerdown", document.body, { pointerId: 2, isPrimary: false }),
    () => hold.point("pointercancel"),
    () => act(() => void document.body.dispatchEvent(new WheelEvent("wheel", { bubbles: true }))),
    () => act(() => void window.dispatchEvent(new Event("blur"))),
    hold.disable,
  ];
  for (const end of endings) {
    await hold.point("pointerdown");
    await hold.wait(HOLD_MS / 2);
    await expect.element(page.getByText("Keep holding")).toBeVisible();
    await end();
    await hold.wait(HOLD_MS);
  }
  expect(hold.onHeld).not.toHaveBeenCalled();
});

it("counts a held key, but not one that was already down", async () => {
  await using hold = await openHoldButton();
  using _timers = fakeTimers();
  hold.element.focus();
  await hold.press(true);
  await hold.wait(2 * HOLD_MS);
  expect(hold.onHeld).not.toHaveBeenCalled();

  await hold.press();
  await hold.press(true);
  await hold.wait(HOLD_MS);
  await hold.press(true);
  await hold.wait(3 * HOLD_MS);
  expect(hold.onHeld).toHaveBeenCalledOnce();
});

it("asks a screen reader's click, and nobody else's", async () => {
  await using hold = await openHoldButton();
  await userEvent.click(hold.button);
  hold.element.focus();
  await userEvent.keyboard("{Enter} ");
  await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();

  await act(() => hold.element.click());
  await expect
    .element(page.getByRole("alertdialog"))
    .toHaveTextContent("Merge it?It goes in right away.CancelConfirm");
  expect(hold.onHeld).not.toHaveBeenCalled();
  await page.getByRole("button", { name: "Confirm" }).click();
  await vi.waitFor(() => expect(hold.onHeld).toHaveBeenCalledOnce());
});
