import { useGT } from "gt-react";
import { type ReactNode, useEffect } from "react";
import { createPortal } from "react-dom";
import { usePreviewPanelInlineSize } from "../../hooks/usePreviewPanelInlineSize";
import { OwnerWindowContext } from "../../lib/ownerWindow";
import type { RightPanelPopout } from "../../rightPanelPopoutStore";
import { ConfirmDialogHost } from "../ConfirmDialogHost";
import { startPopoutWindow } from "../ThreadPopoutHost";
import { PortalContainerContext } from "../ui/portal-container";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { RightPanelSheet } from "../RightPanelSheet";
import { RightPanelTabs, type RightPanelTabsProps } from "../RightPanelTabs";

type ChatRightPanelProps = Omit<RightPanelTabsProps, "mode" | "inlineSize" | "maximized"> & {
  readonly sheet: boolean;
  readonly maximized: boolean;
  readonly workspaceLayoutElement: HTMLElement | null;
  readonly widthStorageKey: string;
  readonly sheetAnimationDurationMs: number;
  readonly onCloseSheet: () => void;
  /** The panel's own window, when the user moved it out of the main window. */
  readonly popout: RightPanelPopout | null;
};

/**
 * The right panel, inline beside the chat column or as a sheet on narrow
 * layouts. Its width follows a resize drag every frame, so the width state
 * lives here rather than in ChatView.
 */
export function ChatRightPanel(props: ChatRightPanelProps) {
  const {
    sheet,
    workspaceLayoutElement,
    widthStorageKey,
    sheetAnimationDurationMs,
    onCloseSheet,
    maximized,
    layoutControls,
    popout,
    ...tabs
  } = props;
  const inlineSize = usePreviewPanelInlineSize({
    container: workspaceLayoutElement,
    widthStorageKey,
  });
  if (popout !== null) {
    return (
      <RightPanelPopoutWindow popout={popout}>
        <RightPanelTabs
          {...tabs}
          mode="inline"
          maximized
          open
          inlineSize={inlineSize}
          layoutControls={layoutControls}
        />
      </RightPanelPopoutWindow>
    );
  }
  if (!sheet) {
    return <RightPanelTabs {...tabs} mode="inline" maximized={maximized} inlineSize={inlineSize} />;
  }
  return (
    <RightPanelSheet
      animationDurationMs={sheetAnimationDurationMs}
      open={tabs.open === true}
      onClose={onCloseSheet}
    >
      <RightPanelTabs
        {...tabs}
        mode="sheet"
        inlineSize={inlineSize}
        layoutControls={layoutControls}
      />
    </RightPanelSheet>
  );
}

function RightPanelPopoutWindow(props: {
  readonly popout: RightPanelPopout;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const { popout } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the panel window's key scopes and area focus, and stops them when it closes
  useEffect(() => startPopoutWindow(popout.window), [popout.window]);
  return createPortal(
    <div className="flex h-dvh min-h-0 flex-col bg-background text-foreground">
      {/* React moves a title to the head of the document it is drawn in: the native window's name. */}
      <title>{gt`Workspace panel`}</title>
      <OwnerWindowContext value={popout.window}>
        <PortalContainerContext value={popout.popups}>
          <ConfirmDialogHost />
          <SharedTooltipProvider>{props.children}</SharedTooltipProvider>
        </PortalContainerContext>
      </OwnerWindowContext>
    </div>,
    popout.panel,
  );
}
