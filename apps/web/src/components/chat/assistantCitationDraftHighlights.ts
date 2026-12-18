import type { AssistantCitation } from "@t3tools/contracts";
import { isElementOfAnyWindow } from "~/lib/ownerWindow";
import {
  findAssistantCitationSourceAnchor,
  type AssistantCitationSourceAnchor,
} from "~/lib/assistantTextSelection";

const DRAFT_HIGHLIGHT_NAME = "t3-assistant-citation-draft";
const DRAFT_HOVER_HIGHLIGHT_NAME = "t3-assistant-citation-draft-hover";
/** On each painted source only, so a draft held for long does not restyle the whole page. */
const DRAFT_HIGHLIGHT_MARKER = "data-citation-draft-highlights";
const SOURCE_SELECTOR = "[data-assistant-citation-source]";
const HOVER_BUBBLE_SELECTOR = '[data-citation-hover-bubble="true"]';
const HOVER_BUBBLE_DELAY_MS = 120;
const HOVER_LEAVE_GRACE_MS = 160;

export interface DraftCitationHighlightOptions {
  readonly onHoverChange?: (hovered: boolean) => void;
  readonly onEdit?: (anchor: AssistantCitationSourceAnchor) => void;
  readonly isEditing?: () => boolean;
}

export interface DraftCitationHoverBubbleItem {
  readonly key: string;
  readonly citation: AssistantCitation;
  readonly comment: string;
  readonly onEdit: () => void;
}

export interface DraftCitationHoverBubbleState {
  readonly source: HTMLElement;
  readonly anchorRect: DOMRect;
  readonly items: ReadonlyArray<DraftCitationHoverBubbleItem>;
}

type BubbleListener = (state: DraftCitationHoverBubbleState | null) => void;

interface DraftEntry {
  readonly id: number;
  readonly citation: AssistantCitation;
  readonly options: DraftCitationHighlightOptions;
  anchor: AssistantCitationSourceAnchor | null;
}

interface MatchedDraft {
  readonly entry: DraftEntry;
  readonly anchor: AssistantCitationSourceAnchor;
}

interface DocumentHighlightController {
  retain: (citation: AssistantCitation, options?: DraftCitationHighlightOptions) => () => void;
  subscribeBubble: (listener: BubbleListener) => () => void;
  getBubbleState: () => DraftCitationHoverBubbleState | null;
  setBubbleHovered: (hovered: boolean) => void;
  dismissBubble: () => void;
}

const controllersByDocument = new WeakMap<Document, DocumentHighlightController>();

function pointInRangeRects(range: Range, x: number, y: number): boolean {
  const rects = range.getClientRects();
  for (let index = 0; index < rects.length; index += 1) {
    const rect = rects.item(index);
    if (!rect || (rect.width === 0 && rect.height === 0)) continue;
    if (x >= rect.left - 1 && x <= rect.right + 1 && y >= rect.top - 1 && y <= rect.bottom + 1) {
      return true;
    }
  }
  return false;
}

function resolveAnchorRect(
  anchor: AssistantCitationSourceAnchor,
  clientX: number,
  clientY: number,
): DOMRect {
  const rects = anchor.range.getClientRects();
  let chosen: DOMRect | null = null;
  for (let index = 0; index < rects.length; index += 1) {
    const rect = rects.item(index);
    if (!rect || (rect.width === 0 && rect.height === 0)) continue;
    if (
      clientX >= rect.left - 1 &&
      clientX <= rect.right + 1 &&
      clientY >= rect.top - 1 &&
      clientY <= rect.bottom + 1
    ) {
      chosen = rect;
      break;
    }
  }
  const rect = chosen ?? rects.item(rects.length - 1) ?? anchor.range.getBoundingClientRect();
  const bounds = anchor.source.getBoundingClientRect();
  const left = Math.min(Math.max(rect.left, bounds.left), bounds.right);
  const right = Math.max(Math.min(rect.right, bounds.right), left);
  return new DOMRect(left, rect.top, right - left, rect.height);
}

function compareMatchedDrafts(left: MatchedDraft, right: MatchedDraft): number {
  const leftLen = left.entry.citation.end - left.entry.citation.start;
  const rightLen = right.entry.citation.end - right.entry.citation.start;
  return (
    leftLen - rightLen ||
    left.entry.citation.text.length - right.entry.citation.text.length ||
    left.entry.id - right.entry.id
  );
}

// Pop-outs share the React tree, but each document has its own highlight registry and timeline.
function createDraftCitationController(
  view: Window & typeof globalThis,
): DocumentHighlightController {
  const document = view.document;
  const drafts = new Set<DraftEntry>();
  const bubbleListeners = new Set<BubbleListener>();
  let nextEntryId = 1;
  let markedSources = new Set<HTMLElement>();
  let hoveredEntries = new Set<DraftEntry>();
  let observer: MutationObserver | null = null;
  let listenersAttached = false;
  let frame: number | null = null;
  let bubbleState: DraftCitationHoverBubbleState | null = null;
  let bubbleHovered = false;
  let openTimer: number | null = null;
  let openEntryIds: ReadonlySet<number> | null = null;
  let openSignature: string | null = null;
  let leaveTimer: number | null = null;
  let switchTimer: number | null = null;
  let switchSignature: string | null = null;

  function clearOpenTimer() {
    if (openTimer !== null) {
      view.clearTimeout(openTimer);
      openTimer = null;
    }
    openEntryIds = null;
    openSignature = null;
  }

  function clearLeaveTimer() {
    if (leaveTimer !== null) {
      view.clearTimeout(leaveTimer);
      leaveTimer = null;
    }
  }

  function clearSwitchTimer() {
    if (switchTimer !== null) {
      view.clearTimeout(switchTimer);
      switchTimer = null;
    }
    switchSignature = null;
  }

  function emitBubble(next: DraftCitationHoverBubbleState | null) {
    if (next === null) {
      bubbleHovered = false;
      clearLeaveTimer();
      clearSwitchTimer();
    }
    if (bubbleState === next) return;
    bubbleState = next;
    for (const listener of bubbleListeners) {
      listener(next);
    }
  }

  function syncHoverHighlight() {
    if (!view.CSS?.highlights || !view.Highlight) return;
    const ranges: Range[] = [];
    for (const entry of hoveredEntries) {
      if (entry.anchor) ranges.push(entry.anchor.range);
    }
    if (ranges.length === 0) {
      view.CSS.highlights.delete(DRAFT_HOVER_HIGHLIGHT_NAME);
      return;
    }
    view.CSS.highlights.set(DRAFT_HOVER_HIGHLIGHT_NAME, new view.Highlight(...ranges));
  }

  function setHoveredEntries(next: ReadonlySet<DraftEntry>) {
    let changed = next.size !== hoveredEntries.size;
    if (!changed) {
      for (const entry of next) {
        if (!hoveredEntries.has(entry)) {
          changed = true;
          break;
        }
      }
    }
    if (!changed) return;
    const previous = hoveredEntries;
    hoveredEntries = new Set(next);
    for (const entry of previous) {
      if (!hoveredEntries.has(entry)) entry.options.onHoverChange?.(false);
    }
    for (const entry of hoveredEntries) {
      if (!previous.has(entry)) entry.options.onHoverChange?.(true);
    }
    syncHoverHighlight();
  }

  function clearHoverAndBubble() {
    clearOpenTimer();
    clearLeaveTimer();
    clearSwitchTimer();
    bubbleHovered = false;
    setHoveredEntries(new Set());
    emitBubble(null);
  }

  function anyDraftEditing(): boolean {
    for (const entry of drafts) {
      if (entry.options.isEditing?.()) return true;
    }
    return false;
  }

  function hasActiveSelection(): boolean {
    const selection = view.getSelection?.();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return false;
    const range = selection.getRangeAt(0);
    for (const source of markedSources) {
      if (range.intersectsNode(source)) return true;
    }
    return false;
  }

  function entryById(id: number): DraftEntry | undefined {
    for (const entry of drafts) {
      if (entry.id === id) return entry;
    }
    return undefined;
  }

  function pruneBubbleState() {
    if (!bubbleState) return;
    const liveItems = bubbleState.items.filter((item) => {
      const entry = entryById(Number(item.key));
      return (
        entry !== undefined &&
        entry.anchor !== null &&
        (entry.citation.comment?.trim().length ?? 0) > 0
      );
    });
    if (liveItems.length === 0) {
      emitBubble(null);
    } else if (liveItems.length !== bubbleState.items.length) {
      emitBubble({ ...bubbleState, items: liveItems });
    }
  }

  function paint() {
    frame = null;
    const anchors: AssistantCitationSourceAnchor[] = [];
    for (const entry of drafts) {
      const anchor = findAssistantCitationSourceAnchor(document, entry.citation);
      entry.anchor = anchor;
      if (anchor) anchors.push(anchor);
    }
    const sources = new Set(anchors.map((anchor) => anchor.source));
    for (const source of markedSources) {
      if (!sources.has(source)) source.removeAttribute(DRAFT_HIGHLIGHT_MARKER);
    }
    for (const source of sources) source.setAttribute(DRAFT_HIGHLIGHT_MARKER, "");
    markedSources = sources;
    if (view.CSS?.highlights && view.Highlight) {
      if (anchors.length === 0) {
        view.CSS.highlights.delete(DRAFT_HIGHLIGHT_NAME);
      } else {
        view.CSS.highlights.set(
          DRAFT_HIGHLIGHT_NAME,
          new view.Highlight(...anchors.map((anchor) => anchor.range)),
        );
      }
    }
    if (hoveredEntries.size > 0) {
      const stillAnchored = new Set([...hoveredEntries].filter((entry) => entry.anchor !== null));
      if (stillAnchored.size !== hoveredEntries.size) {
        setHoveredEntries(stillAnchored);
        if (stillAnchored.size === 0) clearOpenTimer();
      } else {
        syncHoverHighlight();
      }
    }
    pruneBubbleState();
  }

  const isCited = (source: Element | null | undefined, cited: ReadonlySet<string>) =>
    source != null && cited.has(source.getAttribute("data-assistant-citation-source") ?? "");

  // Virtualized rows mount and unmount, and re-renders replace the text nodes a range points into.
  function onMutations(records: MutationRecord[]) {
    if (frame !== null) return;
    const cited = new Set([...drafts].map(({ citation }) => citation.messageId as string));
    const relevant = records.some(
      (record) =>
        isCited(
          (isElementOfAnyWindow(record.target)
            ? record.target
            : record.target.parentElement
          )?.closest(SOURCE_SELECTOR),
          cited,
        ) ||
        [...record.addedNodes, ...record.removedNodes].some(
          (node) =>
            isElementOfAnyWindow(node) &&
            (isCited(node.closest(SOURCE_SELECTOR), cited) ||
              [...node.querySelectorAll(SOURCE_SELECTOR)].some((source) => isCited(source, cited))),
        ),
    );
    if (relevant) frame = view.requestAnimationFrame(paint);
  }

  function scheduleLeave() {
    clearOpenTimer();
    clearSwitchTimer();
    if (bubbleState === null) {
      clearLeaveTimer();
      setHoveredEntries(new Set());
      return;
    }
    if (bubbleHovered || leaveTimer !== null) return;
    leaveTimer = view.setTimeout(() => {
      leaveTimer = null;
      if (!bubbleHovered) {
        clearHoverAndBubble();
      }
    }, HOVER_LEAVE_GRACE_MS);
  }

  function buildBubbleItem(
    entry: DraftEntry,
    anchor: AssistantCitationSourceAnchor,
  ): DraftCitationHoverBubbleItem {
    return {
      key: `${entry.id}`,
      citation: entry.citation,
      comment: entry.citation.comment!.trim(),
      onEdit: () => {
        clearHoverAndBubble();
        // Fresh anchor avoids stale unavailableSourceAnchor identity or a Range mutated by a prior observer.
        const freshAnchor = findAssistantCitationSourceAnchor(document, entry.citation) ?? {
          ...anchor,
          range: anchor.range.cloneRange(),
        };
        entry.options.onEdit?.(freshAnchor);
      },
    };
  }

  function buildBubbleState(
    commented: readonly MatchedDraft[],
    clientX: number,
    clientY: number,
  ): DraftCitationHoverBubbleState {
    const primary = commented[0]!;
    return {
      source: primary.anchor.source,
      anchorRect: resolveAnchorRect(primary.anchor, clientX, clientY),
      items: commented.map(({ entry, anchor }) => buildBubbleItem(entry, anchor)),
    };
  }

  function onPointerMove(event: PointerEvent) {
    if (drafts.size === 0 || markedSources.size === 0) return;
    if (anyDraftEditing()) {
      if (hoveredEntries.size > 0 || bubbleState !== null || openTimer !== null) {
        clearHoverAndBubble();
      }
      return;
    }
    const target = isElementOfAnyWindow(event.target) ? event.target : null;
    if (target?.closest(HOVER_BUBBLE_SELECTOR)) {
      clearLeaveTimer();
      clearSwitchTimer();
      return;
    }
    if (event.buttons !== 0 || hasActiveSelection()) {
      if (hoveredEntries.size > 0 || bubbleState !== null || openTimer !== null) {
        clearHoverAndBubble();
      }
      return;
    }
    const source = target?.closest<HTMLElement>(SOURCE_SELECTOR) ?? null;
    if (!source || !markedSources.has(source)) {
      scheduleLeave();
      return;
    }
    const matches: MatchedDraft[] = [];
    for (const entry of drafts) {
      if (entry.anchor?.source !== source) continue;
      if (pointInRangeRects(entry.anchor.range, event.clientX, event.clientY)) {
        matches.push({ entry, anchor: entry.anchor });
      }
    }
    if (matches.length === 0) {
      scheduleLeave();
      return;
    }
    matches.sort(compareMatchedDrafts);
    clearLeaveTimer();
    setHoveredEntries(new Set(matches.map((match) => match.entry)));

    const commented = matches.filter(
      (match) => (match.entry.citation.comment?.trim().length ?? 0) > 0,
    );
    const signature = commented.map((match) => match.entry.id).join(",");

    if (bubbleState !== null) {
      clearOpenTimer();
      const currentSignature = bubbleState.items.map((item) => item.key).join(",");
      if (commented.length > 0 && currentSignature === signature && bubbleState.source === source) {
        clearSwitchTimer();
        return;
      }
      // Grace window lets the cursor cross another line of an enclosing citation on the way to the bubble.
      const pendingKey = commented.length === 0 ? "" : signature;
      if (switchSignature === pendingKey) return;
      clearSwitchTimer();
      switchSignature = pendingKey;
      const pointerX = event.clientX;
      const pointerY = event.clientY;
      switchTimer = view.setTimeout(() => {
        switchTimer = null;
        switchSignature = null;
        if (bubbleHovered || anyDraftEditing() || hasActiveSelection()) return;
        const liveCommented = commented.flatMap((match) =>
          drafts.has(match.entry) &&
          hoveredEntries.has(match.entry) &&
          match.entry.anchor !== null &&
          (match.entry.citation.comment?.trim().length ?? 0) > 0
            ? [{ entry: match.entry, anchor: match.entry.anchor }]
            : [],
        );
        if (liveCommented.length === 0) {
          emitBubble(null);
        } else {
          emitBubble(buildBubbleState(liveCommented, pointerX, pointerY));
        }
      }, HOVER_LEAVE_GRACE_MS);
      return;
    }

    if (commented.length === 0) {
      clearOpenTimer();
      return;
    }
    if (openSignature === signature) return;
    clearOpenTimer();
    openSignature = signature;
    openEntryIds = new Set(commented.map((match) => match.entry.id));
    const pointerX = event.clientX;
    const pointerY = event.clientY;
    openTimer = view.setTimeout(() => {
      openTimer = null;
      openSignature = null;
      openEntryIds = null;
      if (anyDraftEditing() || hasActiveSelection()) return;
      const liveCommented = commented.flatMap((match) =>
        drafts.has(match.entry) &&
        hoveredEntries.has(match.entry) &&
        match.entry.anchor !== null &&
        (match.entry.citation.comment?.trim().length ?? 0) > 0
          ? [{ entry: match.entry, anchor: match.entry.anchor }]
          : [],
      );
      if (liveCommented.length > 0) {
        emitBubble(buildBubbleState(liveCommented, pointerX, pointerY));
      }
    }, HOVER_BUBBLE_DELAY_MS);
  }

  function onPointerDown(event: PointerEvent) {
    if (hoveredEntries.size === 0 && bubbleState === null && openTimer === null) return;
    const target = isElementOfAnyWindow(event.target) ? event.target : null;
    if (target?.closest(HOVER_BUBBLE_SELECTOR)) return;
    clearHoverAndBubble();
  }

  function onScroll(event: Event) {
    if (hoveredEntries.size === 0 && bubbleState === null && openTimer === null) return;
    const target = event.target;
    if (isElementOfAnyWindow(target)) {
      if (target.closest(HOVER_BUBBLE_SELECTOR)) return;
      let affectsSource = false;
      for (const source of markedSources) {
        if (target.contains(source) || source.contains(target)) {
          affectsSource = true;
          break;
        }
      }
      if (!affectsSource) return;
    }
    clearHoverAndBubble();
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape" && (bubbleState !== null || openTimer !== null)) {
      clearHoverAndBubble();
    }
  }

  function onDocumentLeave() {
    if (hoveredEntries.size === 0 && bubbleState === null && openTimer === null) return;
    scheduleLeave();
  }

  function onWindowBlur() {
    if (hoveredEntries.size === 0 && bubbleState === null && openTimer === null) return;
    clearHoverAndBubble();
  }

  function attachListeners() {
    if (listenersAttached) return;
    listenersAttached = true;
    document.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("pointerdown", onPointerDown, { capture: true, passive: true });
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    document.addEventListener("keydown", onKeyDown);
    document.documentElement?.addEventListener("pointerleave", onDocumentLeave);
    view.addEventListener("blur", onWindowBlur);
  }

  function detachListeners() {
    if (!listenersAttached) return;
    listenersAttached = false;
    document.removeEventListener("pointermove", onPointerMove);
    document.removeEventListener("pointerdown", onPointerDown, { capture: true });
    document.removeEventListener("scroll", onScroll, { capture: true });
    document.removeEventListener("keydown", onKeyDown);
    document.documentElement?.removeEventListener("pointerleave", onDocumentLeave);
    view.removeEventListener("blur", onWindowBlur);
  }

  return {
    retain(citation, options = {}) {
      const entry: DraftEntry = {
        id: nextEntryId++,
        citation,
        options,
        anchor: null,
      };
      drafts.add(entry);
      if (!observer) {
        observer = new view.MutationObserver(onMutations);
        observer.observe(document.body, { childList: true, characterData: true, subtree: true });
      }
      attachListeners();
      paint();
      return () => {
        const wasHovered = hoveredEntries.has(entry);
        drafts.delete(entry);
        if (openEntryIds?.has(entry.id)) {
          clearOpenTimer();
        }
        if (wasHovered) {
          const nextHovered = new Set(hoveredEntries);
          nextHovered.delete(entry);
          setHoveredEntries(nextHovered);
        }
        pruneBubbleState();
        if (drafts.size === 0) {
          clearHoverAndBubble();
          detachListeners();
          observer?.disconnect();
          observer = null;
          if (frame !== null) view.cancelAnimationFrame(frame);
          frame = null;
        }
        paint();
      };
    },
    subscribeBubble(listener) {
      bubbleListeners.add(listener);
      return () => {
        bubbleListeners.delete(listener);
      };
    },
    getBubbleState() {
      return bubbleState;
    },
    setBubbleHovered(hovered) {
      bubbleHovered = hovered;
      if (hovered) {
        clearLeaveTimer();
        clearSwitchTimer();
        if (bubbleState) {
          const bubbleEntries = bubbleState.items.flatMap((item) => {
            const entry = entryById(Number(item.key));
            return entry ? [entry] : [];
          });
          if (bubbleEntries.length > 0) setHoveredEntries(new Set(bubbleEntries));
        }
      } else {
        scheduleLeave();
      }
    },
    dismissBubble() {
      clearHoverAndBubble();
    },
  };
}

function getOrCreateController(document: Document): DocumentHighlightController | null {
  const view = document.defaultView;
  if (!view) return null;
  let controller = controllersByDocument.get(document);
  if (!controller) {
    controller = createDraftCitationController(view);
    controllersByDocument.set(document, controller);
  }
  return controller;
}

/** Keeps a quote softly painted in its source while a draft holds it, with hover feedback. */
export function retainDraftCitationHighlight(
  citation: AssistantCitation,
  document: Document,
  options?: DraftCitationHighlightOptions,
): () => void {
  const controller = getOrCreateController(document);
  if (!controller) return () => {};
  return controller.retain(citation, options);
}

export function subscribeDraftCitationHoverBubble(
  document: Document,
  listener: BubbleListener,
): () => void {
  const controller = getOrCreateController(document);
  if (!controller) return () => {};
  return controller.subscribeBubble(listener);
}

export function getDraftCitationHoverBubbleState(
  document: Document,
): DraftCitationHoverBubbleState | null {
  return controllersByDocument.get(document)?.getBubbleState() ?? null;
}

export function setDraftCitationHoverBubbleHovered(document: Document, hovered: boolean): void {
  controllersByDocument.get(document)?.setBubbleHovered(hovered);
}

export function dismissDraftCitationHoverBubble(document: Document): void {
  controllersByDocument.get(document)?.dismissBubble();
}
