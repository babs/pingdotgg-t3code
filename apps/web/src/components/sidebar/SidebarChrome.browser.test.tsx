import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentMachineKind } from "@t3tools/contracts/environment";
import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { __setClientSettingsForTests, getClientSettings } from "../../hooks/useSettings";
import { useUiStateStore } from "../../uiStateStore";
import { render } from "../../../test/render";
import { SidebarProvider } from "../ui/sidebar";
import { SidebarChromeHeader } from "./SidebarChrome";

describe("SidebarChromeHeader view controls", () => {
  it("toggles Fancy/Boring layout with compact F/B labels and selects active thread sort modes", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    const previousSortMode = useUiStateStore.getState().sidebarActiveSortMode;
    const previousExcluded = useUiStateStore.getState().sidebarExcludedEnvironmentIds;
    const previousAwaitingReply = useUiStateStore.getState().sidebarAwaitingReplyFilter;
    stack.defer(() => {
      __setClientSettingsForTests(previousSettings);
      useUiStateStore.getState().setSidebarActiveSortMode(previousSortMode);
      useUiStateStore.getState().setSidebarAwaitingReplyFilter(previousAwaitingReply);
      useUiStateStore.setState({ sidebarExcludedEnvironmentIds: previousExcluded });
    });

    __setClientSettingsForTests({ ...previousSettings, boringSidebarEnabled: false });
    useUiStateStore.getState().setSidebarActiveSortMode("manual");
    useUiStateStore.getState().setSidebarAwaitingReplyFilter(false);
    useUiStateStore.setState({ sidebarExcludedEnvironmentIds: [] });

    await using screen = await render(
      <SidebarProvider>
        <SidebarChromeHeader isElectron={false} />
      </SidebarProvider>,
    );

    const fancyButton = screen.getByRole("button", { name: "Fancy" });
    const boringButton = screen.getByRole("button", { name: "Boring" });

    await expect.element(fancyButton).toHaveTextContent("F");
    await expect.element(boringButton).toHaveTextContent("B");
    await userEvent.hover(fancyButton);
    await expect.element(page.getByText("Fancy", { exact: true })).toBeVisible();
    await userEvent.hover(boringButton);
    await expect.element(page.getByText("Boring", { exact: true })).toBeVisible();
    await expect.element(fancyButton).toHaveAttribute("aria-pressed", "true");
    await expect.element(boringButton).toHaveAttribute("aria-pressed", "false");

    await userEvent.click(boringButton);
    await expect.element(boringButton).toHaveAttribute("aria-pressed", "true");
    expect(getClientSettings().boringSidebarEnabled).toBe(true);

    // Clicking anywhere on the toggle (including the active segment) flips modes.
    await userEvent.click(boringButton);
    await expect.element(fancyButton).toHaveAttribute("aria-pressed", "true");
    expect(getClientSettings().boringSidebarEnabled).toBe(false);

    await userEvent.click(fancyButton);
    await expect.element(boringButton).toHaveAttribute("aria-pressed", "true");
    expect(getClientSettings().boringSidebarEnabled).toBe(true);

    await userEvent.click(fancyButton);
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

    const awaitingReplyButton = screen.getByRole("button", {
      name: "Filter threads awaiting reply",
    });
    await expect.element(awaitingReplyButton).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(awaitingReplyButton);
    await expect.element(awaitingReplyButton).toHaveAttribute("aria-pressed", "true");
    expect(useUiStateStore.getState().sidebarAwaitingReplyFilter).toBe(true);
    await userEvent.click(awaitingReplyButton);
    await expect.element(awaitingReplyButton).toHaveAttribute("aria-pressed", "false");
    expect(useUiStateStore.getState().sidebarAwaitingReplyFilter).toBe(false);
  });

  it("shows the top-bar environment filter for multiple environments and syncs with sidebarExcludedEnvironmentIds", async () => {
    using stack = new DisposableStack();
    const localId = EnvironmentId.make("env-local");
    const remoteId = EnvironmentId.make("env-remote");
    const cloudId = EnvironmentId.make("env-cloud");
    const previousExcluded = useUiStateStore.getState().sidebarExcludedEnvironmentIds;
    const machines = new Map<EnvironmentId, EnvironmentMachineKind>([
      [localId, "laptop"],
      [remoteId, "linux"],
      [cloudId, "cloud"],
    ]);
    stack.defer(() => {
      useUiStateStore.setState({ sidebarExcludedEnvironmentIds: previousExcluded });
    });

    useUiStateStore.setState({ sidebarExcludedEnvironmentIds: [] });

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

    // Plain click solos one environment and closes the menu.
    const remoteItem = page.getByRole("menuitemcheckbox", { name: "Remote VM" });
    await expect.element(remoteItem).toBeVisible();
    await userEvent.click(remoteItem);
    await expect.element(remoteItem).not.toBeInTheDocument();
    expect(useUiStateStore.getState().sidebarExcludedEnvironmentIds).toEqual([localId, cloudId]);

    // Shift+click adds a second environment without closing the menu or selecting text.
    await userEvent.click(envButton);
    const cloudItem = page.getByRole("menuitemcheckbox", { name: "Cloud Box" });
    await expect.element(cloudItem).toBeVisible();
    expect(getComputedStyle(cloudItem.element()).userSelect).toBe("none");
    await userEvent.click(cloudItem, { modifiers: ["Shift"] });
    await expect.element(cloudItem).toBeVisible();
    expect(window.getSelection()?.toString() ?? "").toBe("");
    expect(useUiStateStore.getState().sidebarExcludedEnvironmentIds).toEqual([localId]);

    // Shift+click on an already selected environment removes it while keeping the menu open.
    await userEvent.click(remoteItem, { modifiers: ["Shift"] });
    await expect.element(remoteItem).toBeVisible();
    expect(useUiStateStore.getState().sidebarExcludedEnvironmentIds).toEqual([localId, remoteId]);

    // Shift+click on the last selected environment resets to all environments.
    await userEvent.click(cloudItem, { modifiers: ["Shift"] });
    await expect.element(cloudItem).toBeVisible();
    expect(useUiStateStore.getState().sidebarExcludedEnvironmentIds).toEqual([]);

    // Plain click solos again, then All environments clears and closes.
    await userEvent.click(cloudItem);
    await expect.element(cloudItem).not.toBeInTheDocument();
    expect(useUiStateStore.getState().sidebarExcludedEnvironmentIds).toEqual([localId, remoteId]);

    await userEvent.click(envButton);
    const allItem = page.getByRole("menuitemcheckbox", { name: "All environments" });
    await expect.element(allItem).toBeVisible();
    await userEvent.click(allItem);
    await expect.element(allItem).not.toBeInTheDocument();
    expect(useUiStateStore.getState().sidebarExcludedEnvironmentIds).toEqual([]);
  });
});
