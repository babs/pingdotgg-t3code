import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { __setClientSettingsForTests, getClientSettings } from "../../hooks/useSettings";
import { useUiStateStore } from "../../uiStateStore";
import { render } from "../../../test/render";
import { SidebarProvider } from "../ui/sidebar";
import { SidebarChromeHeader } from "./SidebarChrome";

describe("SidebarChromeHeader view controls", () => {
  it("toggles Fancy/Boring layout and selects active thread sort modes", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    const previousSortMode = useUiStateStore.getState().sidebarActiveSortMode;
    stack.defer(() => {
      __setClientSettingsForTests(previousSettings);
      useUiStateStore.getState().setSidebarActiveSortMode(previousSortMode);
    });

    __setClientSettingsForTests({ ...previousSettings, boringSidebarEnabled: false });
    useUiStateStore.getState().setSidebarActiveSortMode("manual");

    await using screen = await render(
      <SidebarProvider>
        <SidebarChromeHeader isElectron={false} />
      </SidebarProvider>,
    );

    const fancyButton = screen.getByRole("button", { name: "Fancy" });
    const boringButton = screen.getByRole("button", { name: "Boring" });

    await expect.element(fancyButton).toHaveAttribute("aria-pressed", "true");
    await expect.element(boringButton).toHaveAttribute("aria-pressed", "false");

    await userEvent.click(boringButton);
    await expect.element(boringButton).toHaveAttribute("aria-pressed", "true");
    expect(getClientSettings().boringSidebarEnabled).toBe(true);

    // Re-clicking the active segment must keep it selected.
    await userEvent.click(boringButton);
    await expect.element(boringButton).toHaveAttribute("aria-pressed", "true");
    expect(getClientSettings().boringSidebarEnabled).toBe(true);

    await userEvent.click(fancyButton);
    await expect.element(fancyButton).toHaveAttribute("aria-pressed", "true");
    expect(getClientSettings().boringSidebarEnabled).toBe(false);

    const sortButton = screen.getByRole("button", { name: "Sort threads" });
    await userEvent.click(sortButton);

    const recentItem = page.getByRole("menuitemradio", { name: "Recent activity" });
    await expect.element(recentItem).toBeVisible();
    await userEvent.click(recentItem);
    await expect.element(recentItem).not.toBeInTheDocument();

    expect(useUiStateStore.getState().sidebarActiveSortMode).toBe("recent");

    await userEvent.click(sortButton);
    const attentionItem = page.getByRole("menuitemradio", { name: "Attention first" });
    await expect.element(attentionItem).toBeVisible();
    await userEvent.click(attentionItem);
    await expect.element(attentionItem).not.toBeInTheDocument();

    expect(useUiStateStore.getState().sidebarActiveSortMode).toBe("attention");
  });
});
