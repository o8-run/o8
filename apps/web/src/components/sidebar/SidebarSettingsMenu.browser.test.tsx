import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { SidebarProvider } from "../ui/sidebar";
import { SidebarSettingsMenu } from "./SidebarSettingsMenu";

describe("SidebarSettingsMenu", () => {
  it("opens a section straight from the gear's hover menu", async () => {
    const onNavigate = vi.fn();
    await using screen = await render(
      <SidebarProvider>
        <SidebarSettingsMenu label="Settings" onNavigate={onNavigate} />
      </SidebarProvider>,
      { router: "/" },
    );
    const router = screen.router!;

    await userEvent.hover(screen.getByRole("button", { name: "Settings" }));
    const providers = screen.getByRole("button", { name: "Providers" });
    await expect.element(providers).toBeVisible();
    await userEvent.click(providers);

    await vi.waitFor(() => expect(router.state.location.pathname).toBe("/settings/providers"));
    expect(onNavigate).toHaveBeenCalledOnce();
  });

  it("still opens Settings on a click of the gear", async () => {
    await using screen = await render(
      <SidebarProvider>
        <SidebarSettingsMenu label="Settings" onNavigate={() => {}} />
      </SidebarProvider>,
      { router: "/" },
    );
    const router = screen.router!;

    await userEvent.click(screen.getByRole("button", { name: "Settings" }));

    await vi.waitFor(() => expect(router.state.location.pathname).toBe("/settings"));
  });
});
