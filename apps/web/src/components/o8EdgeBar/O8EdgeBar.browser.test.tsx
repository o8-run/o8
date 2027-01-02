import { page, userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { act, fakeTimers, render } from "../../../test/render";
import { SidebarProvider } from "../ui/sidebar";
import { O8EdgeBar } from "./O8EdgeBar";

function o8Look(): Disposable {
  const { dataset } = document.documentElement;
  dataset.o8Look = "solid";
  return { [Symbol.dispose]: () => void delete dataset.o8Look };
}
const app = (
  <SidebarProvider defaultOpen={false}>
    <O8EdgeBar />
    <main className="h-dvh w-full">
      <textarea aria-label="Message" className="absolute top-1/2 left-1/2" />
    </main>
  </SidebarProvider>
);
const bar = () => document.querySelector("[data-o8-bar-rows]");
const point = (x: number, buttons = 0) => {
  const at = { clientX: x, clientY: 300, buttons, bubbles: true, pointerType: "mouse" };
  return act(() => {
    document.elementFromPoint(x, 300)!.dispatchEvent(new PointerEvent("pointermove", at));
  });
};

it("comes out for the pointer at the edge, not while a button is held, and goes after it", async () => {
  await page.viewport(1280, 800);
  using _look = o8Look();
  await using _screen = await render(app);
  using _timers = fakeTimers();
  const later = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
  await point(12, 1);
  await later(1000);
  expect(bar()).toBeNull();

  await point(600);
  await point(12);
  await later(110);
  expect(bar()).not.toBeNull();

  await point(600);
  await later(220);
  expect(bar()!.matches("[inert]")).toBe(true);
  await later(200);
  expect(bar()).toBeNull();
});

it("comes out for the keyboard, and Escape gives the focus back", async () => {
  await page.viewport(1280, 800);
  using _look = o8Look();
  await using screen = await render(app);
  const message = screen.getByRole("textbox", { name: "Message" });
  await userEvent.click(message);
  await userEvent.tab({ shift: true });
  await expect.element(screen.getByRole("button", { name: "Search" })).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(message).toHaveFocus();
  await vi.waitFor(() => expect(bar()).toBeNull());
});
