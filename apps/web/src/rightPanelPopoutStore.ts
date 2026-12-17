import { create } from "zustand";

import { isElectron } from "./env";
import { ensurePierreIconSprite } from "./pierre-icons";
import {
  createPopoutContainer,
  makeNodesWithThisDocument,
  mirrorDocumentStyles,
  registerAuxiliaryWindow,
  stylesLoaded,
  trackWindowButtons,
} from "./threadPopoutStore";

export interface RightPanelPopout {
  /** The window's name, which is how the desktop app finds it. */
  readonly name: string;
  readonly window: Window;
  /** Where React draws the panel. */
  readonly panel: HTMLElement;
  /** Where the panel's menus, popovers and tooltips mount. */
  readonly popups: HTMLElement;
  readonly stop: () => void;
}

/**
 * The main window's right panel, drawn in a window of its own so it can sit on another screen. The
 * window follows the thread the main window shows. Works in desktop and web browsers via a
 * same-origin about:blank popup that shares this page's connections and state.
 */
export const useRightPanelPopoutStore = create<{ readonly popout: RightPanelPopout | null }>(
  () => ({ popout: null }),
);

export const rightPanelPopoutSupported =
  typeof window !== "undefined" && typeof window.open === "function";

// `window.open` reuses a window that has the same name, and a closing window keeps its name for a
// moment.
let openedPopouts = 0;
let opening = false;
let cancelPendingOpen: (() => void) | null = null;

/** Moves the right panel to its own window, or raises the one it already has. */
export async function openRightPanelPopout(): Promise<boolean> {
  const current = useRightPanelPopoutStore.getState().popout;
  if (current !== null) {
    if (current.window.closed) {
      closeRightPanelPopout();
    } else {
      if (window.desktopBridge) {
        void window.desktopBridge.revealThreadPopout(current.name);
      } else {
        current.window.focus();
      }
      return true;
    }
  }
  if (opening) return true;
  opening = true;
  let cancelled = false;
  let pending: { readonly window: Window; readonly stop: () => void } | null = null;
  cancelPendingOpen = () => {
    cancelled = true;
    pending?.stop();
    pending?.window.close();
    pending = null;
  };
  try {
    openedPopouts += 1;
    const name = `t3-right-panel-popout:${openedPopouts}`;
    // Keep `window.open` synchronous in web browsers so popup blockers preserve the click gesture.
    if (window.desktopBridge) {
      await window.desktopBridge.allowThreadPopout(name);
      if (cancelled) return true;
    }
    const features = isElectron ? "popup" : "popup,width=960,height=840";
    const child = window.open("about:blank", name, features);
    if (child === null) return false;
    makeNodesWithThisDocument(child.document);
    const stopMirroring = mirrorDocumentStyles(child.document);
    const stopTrackingWindowButtons = trackWindowButtons(child.document, name);
    const unregister = registerAuxiliaryWindow(child);
    const onOpenerPageHide = () => closeRightPanelPopout();
    window.addEventListener("pagehide", onOpenerPageHide);
    const stop = () => {
      window.removeEventListener("pagehide", onOpenerPageHide);
      child.removeEventListener("pagehide", closeRightPanelPopout);
      stopMirroring();
      stopTrackingWindowButtons();
      unregister();
    };
    pending = { window: child, stop };
    // A window closed while it gets ready never reports its styles as loaded.
    const closed = new Promise<"closed">((resolve) => {
      child.addEventListener("pagehide", () => resolve("closed"), { once: true });
    });
    const ready = await Promise.race([stylesLoaded(child.document), closed]);
    if (ready === "closed" || cancelled || child.closed) return true;
    ensurePierreIconSprite(child.document);
    const popout: RightPanelPopout = {
      name,
      window: child,
      panel: createPopoutContainer(child.document),
      popups: createPopoutContainer(child.document),
      stop,
    };
    // The user closing the window brings the panel back beside the chat.
    child.addEventListener("pagehide", closeRightPanelPopout);
    useRightPanelPopoutStore.setState({ popout });
    pending = null;
    return true;
  } finally {
    pending?.stop();
    pending?.window.close();
    cancelPendingOpen = null;
    opening = false;
  }
}

/** Closes the panel's window, which brings the panel back beside the chat. */
export function closeRightPanelPopout(): void {
  cancelPendingOpen?.();
  const { popout } = useRightPanelPopoutStore.getState();
  if (popout === null) return;
  useRightPanelPopoutStore.setState({ popout: null });
  popout.stop();
  popout.window.close();
}
