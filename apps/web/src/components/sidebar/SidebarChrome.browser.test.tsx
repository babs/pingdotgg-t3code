import { EnvironmentId, type EnvironmentMachineKind } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { __setClientSettingsForTests, getClientSettings } from "../../hooks/useSettings";
import { useUiStateStore } from "../../uiStateStore";
import { render } from "../../../test/render";
import { SidebarProvider } from "../ui/sidebar";
import { SidebarChromeHeader } from "./SidebarChrome";

describe("SidebarChromeHeader view controls", () => {
  it("toggles Fancy/Boring on any click on the widget and selects active thread sort modes", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    const previousSortMode = useUiStateStore.getState().sidebarActiveSortMode;
    const previousEnvScope = useUiStateStore.getState().sidebarEnvironmentScopeIds;
    stack.defer(() => {
      __setClientSettingsForTests(previousSettings);
      useUiStateStore.getState().setSidebarActiveSortMode(previousSortMode);
      useUiStateStore.getState().setSidebarEnvironmentScopeIds(previousEnvScope);
    });

    __setClientSettingsForTests({ ...previousSettings, boringSidebarEnabled: false });
    useUiStateStore.getState().setSidebarActiveSortMode("manual");
    useUiStateStore.getState().setSidebarEnvironmentScopeIds([]);

    await using screen = await render(
      <SidebarProvider>
        <SidebarChromeHeader isElectron={false} />
      </SidebarProvider>,
    );

    const fancyButton = screen.getByRole("button", { name: "Fancy" });
    const boringButton = screen.getByRole("button", { name: "Boring" });
    const layoutGroup = screen.getByRole("group", { name: "Sidebar layout" });

    await expect.element(fancyButton).toHaveAttribute("aria-pressed", "true");
    await expect.element(boringButton).toHaveAttribute("aria-pressed", "false");

    // Clicking the inactive segment switches to Boring.
    await userEvent.click(boringButton);
    await expect.element(boringButton).toHaveAttribute("aria-pressed", "true");
    expect(getClientSettings().boringSidebarEnabled).toBe(true);

    // Clicking the already-active segment toggles back to Fancy.
    await userEvent.click(boringButton);
    await expect.element(fancyButton).toHaveAttribute("aria-pressed", "true");
    expect(getClientSettings().boringSidebarEnabled).toBe(false);

    // Clicking the active Fancy segment toggles to Boring too.
    await userEvent.click(fancyButton);
    await expect.element(boringButton).toHaveAttribute("aria-pressed", "true");
    expect(getClientSettings().boringSidebarEnabled).toBe(true);

    // Clicking the widget container itself (padding/gap) also toggles.
    (layoutGroup.element() as HTMLElement).click();
    await expect.element(fancyButton).toHaveAttribute("aria-pressed", "true");
    expect(getClientSettings().boringSidebarEnabled).toBe(false);

    const sortButton = screen.getByRole("button", { name: "Sort threads" });
    await userEvent.click(sortButton);

    const recentItem = page.getByRole("menuitemradio", { name: "Recent activity" });
    await expect.element(recentItem).toBeVisible();
    expect(getComputedStyle(recentItem.element()).userSelect).toBe("none");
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

  it("shows the environment filter only when multiple environments exist and supports Shift+click multi-select", async () => {
    using stack = new DisposableStack();
    const localId = EnvironmentId.make("env-local");
    const remoteId = EnvironmentId.make("env-remote");
    const cloudId = EnvironmentId.make("env-cloud");
    const previousEnvScope = useUiStateStore.getState().sidebarEnvironmentScopeIds;
    const machines = new Map<EnvironmentId, EnvironmentMachineKind>([
      [localId, "laptop"],
      [remoteId, "linux"],
      [cloudId, "cloud"],
    ]);
    stack.defer(() => {
      useUiStateStore.getState().setSidebarEnvironmentScopeIds(previousEnvScope);
    });

    useUiStateStore.getState().setSidebarEnvironmentScopeIds([]);

    await using screen = await render(
      <SidebarProvider>
        <SidebarChromeHeader
          isElectron={false}
          environments={[{ environmentId: localId, label: "Local" }]}
          environmentMachineById={machines}
        />
      </SidebarProvider>,
    );

    await expect
      .element(screen.getByRole("button", { name: "Filter threads by environment" }))
      .not.toBeInTheDocument();

    await screen.rerender(
      <SidebarProvider>
        <SidebarChromeHeader
          isElectron={false}
          environments={[
            { environmentId: localId, label: "Local" },
            { environmentId: remoteId, label: "Remote VM" },
            { environmentId: cloudId, label: "Cloud Box" },
          ]}
          environmentMachineById={machines}
        />
      </SidebarProvider>,
    );

    const envButton = screen.getByRole("button", { name: "Filter threads by environment" });
    await expect.element(envButton).toBeVisible();
    await userEvent.click(envButton);

    // Plain click selects a single environment and closes the menu.
    const remoteItem = page.getByRole("menuitemcheckbox", { name: "Remote VM" });
    await expect.element(remoteItem).toBeVisible();
    await userEvent.click(remoteItem);
    await expect.element(remoteItem).not.toBeInTheDocument();
    expect(useUiStateStore.getState().sidebarEnvironmentScopeIds).toEqual([remoteId]);

    // Shift+click adds a second environment without closing the menu or selecting text.
    await userEvent.click(envButton);
    const cloudItem = page.getByRole("menuitemcheckbox", { name: "Cloud Box" });
    await expect.element(cloudItem).toBeVisible();
    expect(getComputedStyle(cloudItem.element()).userSelect).toBe("none");
    await userEvent.click(cloudItem, { modifiers: ["Shift"] });
    await expect.element(cloudItem).toBeVisible();
    expect(window.getSelection()?.toString() ?? "").toBe("");
    expect(useUiStateStore.getState().sidebarEnvironmentScopeIds).toEqual([remoteId, cloudId]);

    // Shift+click on an already selected environment removes it while keeping the menu open.
    await userEvent.click(page.getByRole("menuitemcheckbox", { name: "Remote VM" }), {
      modifiers: ["Shift"],
    });
    await expect.element(cloudItem).toBeVisible();
    expect(useUiStateStore.getState().sidebarEnvironmentScopeIds).toEqual([cloudId]);

    // Clicking "All environments" clears the scope and closes the menu.
    const allItem = page.getByRole("menuitemcheckbox", { name: "All environments" });
    await userEvent.click(allItem);
    await expect.element(allItem).not.toBeInTheDocument();
    expect(useUiStateStore.getState().sidebarEnvironmentScopeIds).toEqual([]);
  });
});
