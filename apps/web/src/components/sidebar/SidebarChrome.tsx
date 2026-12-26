import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpDownIcon,
  ChartNoAxesColumnIcon,
  MessageSquareDotIcon,
  ServerIcon,
  SettingsIcon,
  GiftIcon,
} from "lucide-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentMachineKind } from "@t3tools/contracts/environment";
import type { ReactNode } from "react";
import { msg, T, useGT, useMessages } from "gt-react";
import { memo, useState } from "react";
import { Link, useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import {
  isSidebarActiveSortMode,
  type SidebarActiveSortMode,
} from "@t3tools/client-runtime/state/thread-sort";

import { useAtomValue } from "@effect/atom-react";
import {
  updateClientSettings,
  useClientSettings,
  useEnvironmentIdentificationMode,
} from "../../hooks/useSettings";
import { useHiddenNavigationEntries } from "../../hooks/useHiddenNavigationEntries";
import { isHomeDraftOpen } from "../../homeDraft";
import { shortcutLabelForCommand } from "../../keybindings";
import {
  navigateHistory,
  useCanNavigateHistory,
  type HistoryDirection,
} from "../../navigationHistory";
import { hasMcpFailuresAtom } from "../../state/presentation";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { useWrappedUnopened } from "../../state/wrappedNotice";
import { cn } from "../../lib/utils";
import {
  useEnvironmentIdentities,
  useEnvironmentMachines,
  useIssuesSupported,
  usePullRequestsSupported,
} from "../../state/environments";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { T3Wordmark } from "../T3Wordmark";
import {
  resolveEnvironmentIdentificationPillLabel,
  resolveSidebarStageBackdropVariant,
  SidebarStageBackdrop,
  useEnvironmentStageLabel,
} from "../SidebarStageBackdrop";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import {
  SidebarFooter,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
  useSidebarMobile,
} from "../ui/sidebar";
import { readPullRequestListPreferences } from "../pullRequest/pullRequestListPreferences";
import { readIssueListPreferences } from "../issue/issueListPreferences";
import { IssueGlyph } from "../issue/issuePresentation";
import { isSidebarUtilityPage, useNavigateToMainApp } from "./mainAppLocation";
import { SidebarThreadUndoNotice } from "./SidebarThreadUndoNotice";
import { SidebarHostPressureWarning } from "./SidebarHostPressureWarning";
import { SidebarProviderUpdatePill } from "./SidebarProviderUpdatePill";
import { SidebarUpdateArchitectureWarning, SidebarUpdatePill } from "./SidebarUpdatePill";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { observeResize } from "~/lib/observeResize";
import { useUiStateStore } from "../../uiStateStore";
import { useThreadSelectionStore } from "../../threadSelectionStore";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const SIDEBAR_SORT_OPTIONS = [
  { value: "recent", label: msg("Recent activity") },
  { value: "attention", label: msg("Attention first") },
  { value: "oldest", label: msg("Oldest activity") },
  { value: "created", label: msg("Newest created") },
  { value: "manual", label: msg("Manual (default)") },
] as const satisfies ReadonlyArray<{
  readonly value: SidebarActiveSortMode;
  readonly label: string;
}>;

export const SidebarChromeHeader = memo(function SidebarChromeHeader({
  isElectron,
  environments,
  environmentMachineById,
  onExcludedEnvironmentsChange,
  awaitingReplyCount,
  onAwaitingReplyFilterChange,
}: {
  isElectron: boolean;
  environments?: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
  }>;
  environmentMachineById?: ReadonlyMap<EnvironmentId, EnvironmentMachineKind>;
  onExcludedEnvironmentsChange?: (excludedIds: ReadonlySet<EnvironmentId>) => void;
  awaitingReplyCount?: number;
  onAwaitingReplyFilterChange?: (enabled: boolean) => void;
}) {
  const stageLabel = useEnvironmentStageLabel();
  const environmentIdentificationMode = useEnvironmentIdentificationMode();
  const gt = useGT();
  const backdropVariant = resolveSidebarStageBackdropVariant(
    stageLabel,
    environmentIdentificationMode,
  );
  const pillLabel =
    environmentIdentificationMode === "pill"
      ? resolveEnvironmentIdentificationPillLabel(stageLabel)
      : null;

  return (
    <div
      className={cn(
        "relative flex h-[var(--workspace-topbar-height)] shrink-0 flex-row items-center gap-2 pr-3",
        isElectron && "drag-region",
      )}
    >
      {backdropVariant ? <SidebarStageBackdrop variant={backdropVariant} /> : null}
      <div className="relative top-[calc(var(--workspace-controls-top)-env(safe-area-inset-top))] z-10 ml-[calc(var(--workspace-controls-left)-env(safe-area-inset-left))] flex shrink-0 items-center md:hidden">
        <SidebarTrigger
          variant={backdropVariant ? "media-navigation" : "ghost"}
          className="relative top-auto translate-y-0"
          aria-label={gt`Toggle main sidebar`}
        />
      </div>
      <div className="relative z-10 flex h-8 min-w-0 flex-1 flex-wrap content-start items-center gap-x-2 overflow-hidden py-0.5">
        <div className="flex shrink-0 items-center gap-1">
          <SidebarBrand onBackdrop={backdropVariant !== null} />
          {isElectron ? (
            <div className="hidden items-center md:flex">
              <HistoryNavigationButton direction="back" onBackdrop={backdropVariant !== null} />
              <HistoryNavigationButton direction="forward" onBackdrop={backdropVariant !== null} />
            </div>
          ) : null}
        </div>
        {pillLabel ? (
          <div className="ml-1 flex h-7 items-center">
            <Badge data-environment-identification="pill" size="sm" variant="secondary">
              {pillLabel}
            </Badge>
          </div>
        ) : null}
      </div>
      <SidebarViewControls
        onBackdrop={backdropVariant !== null}
        environments={environments}
        environmentMachineById={environmentMachineById}
        onExcludedEnvironmentsChange={onExcludedEnvironmentsChange}
        awaitingReplyCount={awaitingReplyCount}
        onAwaitingReplyFilterChange={onAwaitingReplyFilterChange}
      />
    </div>
  );
});

function SidebarViewControls({
  onBackdrop,
  environments: environmentsProp,
  environmentMachineById: environmentMachineByIdProp,
  onExcludedEnvironmentsChange,
  awaitingReplyCount,
  onAwaitingReplyFilterChange,
}: {
  onBackdrop: boolean;
  environments?:
    | ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly label: string }>
    | undefined;
  environmentMachineById?: ReadonlyMap<EnvironmentId, EnvironmentMachineKind> | undefined;
  onExcludedEnvironmentsChange?: ((excludedIds: ReadonlySet<EnvironmentId>) => void) | undefined;
  awaitingReplyCount?: number | undefined;
  onAwaitingReplyFilterChange?: ((enabled: boolean) => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const boringSidebarEnabled = useClientSettings((settings) => settings.boringSidebarEnabled);
  const storeEnvironments = useEnvironmentIdentities();
  const storeEnvironmentMachineById = useEnvironmentMachines();
  const environments = environmentsProp ?? storeEnvironments;
  const environmentMachineById = environmentMachineByIdProp ?? storeEnvironmentMachineById;
  const [envMenuOpen, setEnvMenuOpen] = useState(false);
  const excludedIds = useUiStateStore((store) => store.sidebarExcludedEnvironmentIds);
  const activeSortMode = useUiStateStore((store) => store.sidebarActiveSortMode);
  const setSidebarActiveSortMode = useUiStateStore((store) => store.setSidebarActiveSortMode);
  const awaitingReplyFilter = useUiStateStore((store) => store.sidebarAwaitingReplyFilter);
  const setSidebarAwaitingReplyFilter = useUiStateStore(
    (store) => store.setSidebarAwaitingReplyFilter,
  );
  const toggleAwaitingReplyFilter = () => {
    const next = !awaitingReplyFilter;
    if (onAwaitingReplyFilterChange) {
      onAwaitingReplyFilterChange(next);
      return;
    }
    useThreadSelectionStore.getState().clearSelection();
    setSidebarAwaitingReplyFilter(next);
  };
  const awaitingReplyFilterLabel = awaitingReplyFilter
    ? gt`Showing threads awaiting reply (click to show all)`
    : awaitingReplyCount && awaitingReplyCount > 0
      ? gt`Filter threads awaiting reply (${{ count: String(awaitingReplyCount) }})`
      : gt`Filter threads awaiting reply`;
  const excludedSet = new Set(excludedIds);
  const hasEnvironmentFilter = environments.some((environment) =>
    excludedSet.has(environment.environmentId),
  );
  const selectedEnvironments = hasEnvironmentFilter
    ? environments.filter((environment) => !excludedSet.has(environment.environmentId))
    : [];
  const showEnvironmentFilter = environments.length > 1 || hasEnvironmentFilter;
  const activeEnvironmentLabel = !hasEnvironmentFilter
    ? gt`All environments`
    : selectedEnvironments.length === 0
      ? gt`None selected`
      : selectedEnvironments.map((environment) => environment.label).join(", ");
  const activeSortOption =
    SIDEBAR_SORT_OPTIONS.find((option) => option.value === activeSortMode) ??
    SIDEBAR_SORT_OPTIONS[SIDEBAR_SORT_OPTIONS.length - 1]!;
  const activeSortLabel = m(activeSortOption.label);
  const fancyLabel = gt({ context: "sidebar layout mode" })`Fancy`;
  const boringLabel = gt({ context: "sidebar layout mode" })`Boring`;
  const applyExcludedEnvironments = (nextExcluded: ReadonlySet<EnvironmentId>) => {
    if (onExcludedEnvironmentsChange) {
      onExcludedEnvironmentsChange(nextExcluded);
      return;
    }
    useThreadSelectionStore.getState().clearSelection();
    useUiStateStore.setState({ sidebarExcludedEnvironmentIds: [...nextExcluded] });
  };
  const soloEnvironment = (environmentId: EnvironmentId) => {
    applyExcludedEnvironments(
      new Set(
        environments
          .filter((environment) => environment.environmentId !== environmentId)
          .map((environment) => environment.environmentId),
      ),
    );
  };
  const toggleEnvironment = (environmentId: EnvironmentId) => {
    if (!hasEnvironmentFilter) {
      soloEnvironment(environmentId);
      return;
    }
    const nextExcluded = new Set(excludedSet);
    if (nextExcluded.has(environmentId)) {
      nextExcluded.delete(environmentId);
      const stillFiltered = environments.some((environment) =>
        nextExcluded.has(environment.environmentId),
      );
      applyExcludedEnvironments(stillFiltered ? nextExcluded : new Set());
      return;
    }
    if (selectedEnvironments.length <= 1) {
      applyExcludedEnvironments(new Set());
      return;
    }
    nextExcluded.add(environmentId);
    applyExcludedEnvironments(nextExcluded);
  };

  return (
    <div className="relative z-10 flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag]">
      <ToggleGroup
        aria-label={gt`Sidebar layout`}
        value={[boringSidebarEnabled ? "boring" : "fancy"]}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            void updateClientSettings({ boringSidebarEnabled: !boringSidebarEnabled });
          }
        }}
        onValueChange={(next) => {
          const selected = next[0];
          const nextBoring =
            selected === "fancy" || selected === "boring"
              ? selected === "boring"
              : !boringSidebarEnabled;
          void updateClientSettings({ boringSidebarEnabled: nextBoring });
        }}
      >
        <SharedTooltipTrigger
          render={<Toggle value="fancy" aria-label={fancyLabel} />}
          label={fancyLabel}
          side="bottom"
        >
          F
        </SharedTooltipTrigger>
        <SharedTooltipTrigger
          render={<Toggle value="boring" aria-label={boringLabel} />}
          label={boringLabel}
          side="bottom"
        >
          B
        </SharedTooltipTrigger>
      </ToggleGroup>
      {showEnvironmentFilter ? (
        <Menu open={envMenuOpen} onOpenChange={setEnvMenuOpen}>
          <SharedTooltipTrigger
            render={
              <MenuTrigger
                render={
                  <Button
                    aria-label={gt`Filter threads by environment`}
                    className={cn(
                      "[-webkit-app-region:no-drag]",
                      onBackdrop && "relative top-auto translate-y-0",
                    )}
                    size="icon-sm"
                    variant={onBackdrop ? "media-navigation" : "ghost-muted"}
                  />
                }
              />
            }
            label={gt`Environment: ${{ environment: activeEnvironmentLabel }}`}
            side="bottom"
          >
            {selectedEnvironments.length === 1 ? (
              <EnvironmentMachineIcon
                kind={
                  environmentMachineById.get(selectedEnvironments[0]!.environmentId) ?? "server"
                }
                className="size-3.5"
              />
            ) : (
              <ServerIcon className="size-3.5" />
            )}
            {hasEnvironmentFilter ? (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-1 right-1 size-1.5 rounded-full bg-primary"
              />
            ) : null}
          </SharedTooltipTrigger>
          <MenuPopup align="end">
            <MenuGroup>
              <MenuGroupLabel>
                <T context="filter menu heading">Environment</T>
              </MenuGroupLabel>
              <MenuCheckboxItem
                checked={!hasEnvironmentFilter}
                indicatorPlacement="end"
                closeOnClick
                onCheckedChange={() => {
                  applyExcludedEnvironments(new Set());
                }}
              >
                <T>All environments</T>
              </MenuCheckboxItem>
              <MenuSeparator />
              {environments.map((environment) => (
                <MenuCheckboxItem
                  key={environment.environmentId}
                  checked={hasEnvironmentFilter && !excludedSet.has(environment.environmentId)}
                  indicatorPlacement="end"
                  closeOnClick={false}
                  onCheckedChange={(_checked, eventDetails) => {
                    const isShift =
                      "shiftKey" in eventDetails.event && Boolean(eventDetails.event.shiftKey);
                    if (isShift) {
                      toggleEnvironment(environment.environmentId);
                      return;
                    }
                    soloEnvironment(environment.environmentId);
                    setEnvMenuOpen(false);
                  }}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <EnvironmentMachineIcon
                      kind={environmentMachineById.get(environment.environmentId) ?? "server"}
                      className="size-3.5 shrink-0 text-muted-foreground"
                    />
                    <span className="min-w-0 flex-1 truncate">{environment.label}</span>
                  </span>
                </MenuCheckboxItem>
              ))}
            </MenuGroup>
          </MenuPopup>
        </Menu>
      ) : null}
      <SharedTooltipTrigger
        render={
          <Button
            aria-label={gt`Filter threads awaiting reply`}
            aria-pressed={awaitingReplyFilter}
            className={cn(
              "[-webkit-app-region:no-drag]",
              onBackdrop && "relative top-auto translate-y-0",
            )}
            size="icon-sm"
            variant={
              onBackdrop ? "media-navigation" : awaitingReplyFilter ? "secondary" : "ghost-muted"
            }
            onClick={toggleAwaitingReplyFilter}
          />
        }
        label={awaitingReplyFilterLabel}
        side="bottom"
      >
        <MessageSquareDotIcon className="size-3.5" />
        {awaitingReplyFilter ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-1 right-1 size-1.5 rounded-full bg-primary"
          />
        ) : null}
      </SharedTooltipTrigger>
      <Menu>
        <SharedTooltipTrigger
          render={
            <MenuTrigger
              render={
                <Button
                  aria-label={gt`Sort threads`}
                  className={cn(
                    "[-webkit-app-region:no-drag]",
                    onBackdrop && "relative top-auto translate-y-0",
                  )}
                  size="icon-sm"
                  variant={onBackdrop ? "media-navigation" : "ghost-muted"}
                />
              }
            />
          }
          label={gt`Sort threads: ${{ sort: activeSortLabel }}`}
          side="bottom"
        >
          <ArrowUpDownIcon className="size-3.5" />
          {activeSortMode !== "manual" ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-1 right-1 size-1.5 rounded-full bg-primary"
            />
          ) : null}
        </SharedTooltipTrigger>
        <MenuPopup align="end">
          <MenuGroup>
            <MenuGroupLabel>
              <T>Sort threads</T>
            </MenuGroupLabel>
            <MenuRadioGroup
              value={activeSortMode}
              onValueChange={(value) => {
                if (isSidebarActiveSortMode(value)) {
                  setSidebarActiveSortMode(value);
                }
              }}
            >
              {SIDEBAR_SORT_OPTIONS.map((option) => (
                <MenuRadioItem key={option.value} value={option.value} closeOnClick>
                  <span className="flex items-center gap-2">
                    <span className="flex-1">{m(option.label)}</span>
                    <MenuRadioItemIndicator />
                  </span>
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuGroup>
        </MenuPopup>
      </Menu>
    </div>
  );
}

export function SidebarBrandWidthProbe({
  isElectron,
  onWidthChange,
}: {
  isElectron: boolean;
  onWidthChange: (width: number) => void;
}) {
  const observeWidth = (probe: HTMLDivElement) => {
    return observeResize(probe, ([entry]) => {
      if (entry) onWidthChange(entry.borderBoxSize[0]?.inlineSize ?? probe.offsetWidth);
    });
  };

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none invisible fixed top-0 left-0 flex w-max border-r border-transparent pr-3"
      ref={observeWidth}
    >
      <div className="ml-[var(--workspace-titlebar-content-left)] flex gap-1">
        <SidebarBrandMark onBackdrop={false} />
        {isElectron ? <div className="w-[calc(2*var(--workspace-titlebar-control-size))]" /> : null}
      </div>
    </div>
  );
}

function HistoryNavigationButton({
  direction,
  onBackdrop,
}: {
  direction: HistoryDirection;
  onBackdrop: boolean;
}) {
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const enabled = useCanNavigateHistory(direction);
  const gt = useGT();
  const label = direction === "back" ? gt`Go back` : gt`Go forward`;
  const shortcutLabel = shortcutLabelForCommand(
    keybindings,
    direction === "back" ? "navigation.back" : "navigation.forward",
  );
  const Icon = direction === "back" ? ArrowLeftIcon : ArrowRightIcon;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          aria-label={label}
          className={cn(
            "[-webkit-app-region:no-drag]",
            onBackdrop && "relative top-auto translate-y-0",
          )}
          disabled={!enabled}
          onClick={() => navigateHistory(direction)}
          size="icon-sm"
          variant={onBackdrop ? "media-navigation" : "ghost"}
        />
      }
      label={
        <>
          {label}
          {shortcutLabel ? ` (${shortcutLabel})` : ""}
        </>
      }
      side="bottom"
    >
      <Icon className="size-3.5" />
    </SharedTooltipTrigger>
  );
}

function SidebarBrand({ onBackdrop }: { onBackdrop: boolean }) {
  const gt = useGT();
  const router = useRouter();
  return (
    <Link
      aria-label={gt`T3 Code home`}
      className={cn(
        "relative z-10 ml-[var(--workspace-titlebar-content-left)] hidden h-7 w-fit min-w-0 shrink-0 items-center overflow-hidden rounded-md outline-hidden ring-ring focus-visible:ring-2 focus-visible:ring-inset md:flex",
        onBackdrop ? "text-white" : "text-foreground",
      )}
      onClick={(event) => {
        // Modified clicks open another tab or window.
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        // Home would replace itself with this same draft, leaving a duplicate Back stop.
        if (isHomeDraftOpen(router)) event.preventDefault();
      }}
      to="/"
    >
      <SidebarBrandMark onBackdrop={onBackdrop} />
    </Link>
  );
}

function SidebarBrandMark({ onBackdrop }: { onBackdrop: boolean }) {
  return (
    <span className="inline-flex min-w-0 items-baseline gap-1 text-sm font-medium tracking-tight">
      <T3Wordmark aria-label="T3" className="h-[1cap] w-auto shrink-0" />
      <span
        className={cn(
          "truncate [text-box:trim-both_cap_alphabetic] supports-[text-box:trim-both_cap_alphabetic]:py-1",
          onBackdrop ? "text-white/70" : "text-muted-foreground",
        )}
      >
        {/* oxlint-disable-next-line t3code/no-untranslated-copy -- product wordmark */}
        {"Code"}
      </span>
    </span>
  );
}

function SidebarUtilityItem({
  icon,
  label,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    // Shrinks only when the footer row runs out of room.
    <SidebarMenuItem className="min-w-0 *:max-w-full">
      <SharedTooltipTrigger
        render={
          <SidebarMenuButton aria-label={label} onClick={onClick} size="icon">
            {icon}
          </SidebarMenuButton>
        }
        label={label}
      />
    </SidebarMenuItem>
  );
}

const SidebarUtilityMenu = memo(function SidebarUtilityMenu() {
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const isOnUtilityPage = useLocation({
    select: (location) => isSidebarUtilityPage(location.pathname),
  });
  const hasMcpFailures = useAtomValue(hasMcpFailuresAtom);
  const isWrappedUnopened = useWrappedUnopened();
  const pullRequestsSupported = usePullRequestsSupported();
  const issuesSupported = useIssuesSupported();
  const [hiddenEntries] = useHiddenNavigationEntries();
  const closeMobileSidebar = () => {
    if (isMobile) {
      setOpenMobile(false);
    }
  };
  const handlePullRequestsClick = () => {
    closeMobileSidebar();
    void navigate({
      to: "/pull-requests",
      search: readPullRequestListPreferences(),
    });
  };
  const handleIssuesClick = () => {
    closeMobileSidebar();
    void navigate({ to: "/issues", search: readIssueListPreferences() });
  };
  const handleSettingsClick = () => {
    closeMobileSidebar();
    void navigate({ to: "/settings" });
  };

  const handleUsageClick = () => {
    if (isMobile) {
      setOpenMobile(false);
    }
    void navigate({ to: "/usage" });
  };

  const handleWrappedClick = () => {
    closeMobileSidebar();
    void navigate({ to: "/wrapped" });
  };

  const handleBackClick = () => {
    closeMobileSidebar();
    void navigateToMainApp();
  };

  return (
    // Keep room for undo and updates at the minimum sidebar width.
    <SidebarMenu className="flex-row items-center @max-[14.5rem]:has-[[data-host-pressure]]:[&_[data-size=icon]]:max-w-6">
      {isOnUtilityPage ? (
        <SidebarMenuItem className="min-w-0 flex-1">
          <SidebarMenuButton onClick={handleBackClick}>
            <ArrowLeftIcon />
            <span>
              <T>Back</T>
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ) : (
        <>
          <SidebarUtilityItem
            icon={
              <>
                <SettingsIcon />
                {hasMcpFailures ? (
                  <span
                    aria-hidden
                    className="absolute right-1 top-1 size-2 rounded-full bg-warning ring-2 ring-sidebar"
                  />
                ) : null}
              </>
            }
            label={gt`Settings`}
            onClick={handleSettingsClick}
          />
          {pullRequestsSupported && !hiddenEntries.includes("pullRequests") ? (
            <SidebarUtilityItem
              icon={<PullRequestGlyph.pullRequest />}
              label={gt`Pull requests`}
              onClick={handlePullRequestsClick}
            />
          ) : null}
          {issuesSupported && !hiddenEntries.includes("issues") ? (
            <SidebarUtilityItem
              icon={<IssueGlyph.issue />}
              label={gt({ context: "sidebar link to the list of issues" })`Issues`}
              onClick={handleIssuesClick}
            />
          ) : null}
          {!hiddenEntries.includes("usage") ? (
            <SidebarUtilityItem
              icon={<ChartNoAxesColumnIcon />}
              label={gt`Usage`}
              onClick={handleUsageClick}
            />
          ) : null}
          <SidebarUtilityItem
            icon={
              <>
                <GiftIcon />
                {isWrappedUnopened ? (
                  <span
                    aria-hidden
                    className="absolute right-1 top-1 size-2 rounded-full bg-primary ring-2 ring-sidebar"
                  />
                ) : null}
              </>
            }
            label={gt`Wrapped 2026`}
            onClick={handleWrappedClick}
          />
        </>
      )}
      <SidebarThreadUndoNotice />
      <SidebarHostPressureWarning />
      <SidebarUpdatePill />
    </SidebarMenu>
  );
});

export const SidebarChromeFooter = memo(function SidebarChromeFooter({
  isElectron,
}: {
  isElectron: boolean;
}) {
  return (
    <SidebarFooter className="@container">
      {/* Half the footer's gap: the icon buttons below already have space above their icons. */}
      <div className="-mb-1 flex flex-col gap-2 empty:hidden">
        <SidebarProviderUpdatePill />
        <SidebarUpdateArchitectureWarning />
      </div>
      <div className={cn(isElectron && "drag-region")}>
        <SidebarUtilityMenu />
      </div>
    </SidebarFooter>
  );
});
