import type { AssistantCitation } from "@t3tools/contracts/assistantCitations";
import type { MessageId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { isElementOfAnyWindow } from "~/lib/ownerWindow";
import {
  findAssistantCitationSourceAnchor,
  resolveAssistantCitationRanges,
  type AssistantCitationSourceAnchor,
} from "~/lib/assistantTextSelection";
import type { SentCitationRecord } from "./sentCitationsIndex";

const SENT_HIGHLIGHT_NAME = "t3-assistant-citation-sent";
const SENT_HOVER_HIGHLIGHT_NAME = "t3-assistant-citation-sent-hover";
const DRAFT_HIGHLIGHT_NAME = "t3-assistant-citation-draft";
const DRAFT_HOVER_HIGHLIGHT_NAME = "t3-assistant-citation-draft-hover";

const SENT_HIGHLIGHT_PRIORITY = -6;
const SENT_HOVER_HIGHLIGHT_PRIORITY = -5;
const DRAFT_HIGHLIGHT_PRIORITY = -4;
const DRAFT_HOVER_HIGHLIGHT_PRIORITY = -3;

/** On each painted source only, so highlights held for long do not restyle the whole page. */
const DRAFT_HIGHLIGHT_MARKER = "data-citation-draft-highlights";
const SENT_HIGHLIGHT_MARKER = "data-citation-sent-highlights";
const SOURCE_SELECTOR = "[data-assistant-citation-source]";
const HOVER_BUBBLE_SELECTOR = '[data-citation-hover-bubble="true"]';
const HOVER_BUBBLE_DELAY_MS = 120;
const HOVER_LEAVE_GRACE_MS = 160;

export interface DraftCitationHighlightOptions {
  readonly onHoverChange?: (hovered: boolean) => void;
  readonly onEdit?: (anchor: AssistantCitationSourceAnchor) => void;
  readonly isEditing?: () => boolean;
}

export type CitationHoverBubbleItem =
  | {
      readonly kind: "draft";
      readonly key: string;
      readonly citation: AssistantCitation;
      readonly comment: string;
      readonly onEdit: () => void;
    }
  | {
      readonly kind: "sent";
      readonly key: string;
      readonly citation: AssistantCitation;
      readonly comment: string | null;
      readonly replyExcerpt: string | null;
      readonly userCreatedAt: string;
      readonly onJumpToReply: () => void;
    };

export interface DraftCitationHoverBubbleState {
  readonly source: HTMLElement;
  readonly anchorRect: DOMRect;
  readonly items: ReadonlyArray<CitationHoverBubbleItem>;
}

type BubbleListener = (state: DraftCitationHoverBubbleState | null) => void;

interface DraftEntry {
  readonly kind: "draft";
  readonly id: number;
  readonly key: string;
  readonly citation: AssistantCitation;
  readonly options: DraftCitationHighlightOptions;
  anchor: AssistantCitationSourceAnchor | null;
}

interface SentResolvedEntry {
  readonly kind: "sent";
  readonly key: string;
  readonly registration: SentRegistration;
  readonly record: SentCitationRecord;
  readonly anchor: AssistantCitationSourceAnchor;
}

interface SentRegistration {
  readonly id: number;
  readonly viewport: HTMLElement;
  threadRef: ScopedThreadRef;
  bySource: ReadonlyMap<MessageId, ReadonlyArray<SentCitationRecord>>;
  onJumpToReply: (record: SentCitationRecord) => void;
  observer: MutationObserver | null;
  resolvedBySource: Map<HTMLElement, SentResolvedEntry[]>;
  dirtySources: Set<HTMLElement>;
  needsFullScan: boolean;
  needsPrune: boolean;
}

type MatchedEntry =
  | {
      readonly kind: "draft";
      readonly key: string;
      readonly entry: DraftEntry;
      readonly anchor: AssistantCitationSourceAnchor;
    }
  | {
      readonly kind: "sent";
      readonly key: string;
      readonly entry: SentResolvedEntry;
      readonly anchor: AssistantCitationSourceAnchor;
    };

interface DocumentHighlightController {
  retain: (citation: AssistantCitation, options?: DraftCitationHighlightOptions) => () => void;
  syncSent: (
    viewport: HTMLElement,
    threadRef: ScopedThreadRef,
    bySource: ReadonlyMap<MessageId, ReadonlyArray<SentCitationRecord>>,
    onJumpToReply: (record: SentCitationRecord) => void,
  ) => void;
  unregisterSent: (viewport: HTMLElement) => void;
  subscribeBubble: (listener: BubbleListener) => () => void;
  getBubbleState: () => DraftCitationHoverBubbleState | null;
  setBubbleHovered: (hovered: boolean) => void;
  dismissBubble: () => void;
}

const controllersByDocument = new WeakMap<Document, DocumentHighlightController>();

function setNamedHighlight(
  view: Window & typeof globalThis,
  name: string,
  ranges: readonly Range[],
  priority: number,
) {
  if (!view.CSS?.highlights || !view.Highlight) return;
  if (ranges.length === 0) {
    view.CSS.highlights.delete(name);
    return;
  }
  const highlight = new view.Highlight(...ranges);
  highlight.priority = priority;
  view.CSS.highlights.set(name, highlight);
}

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

function compareMatchedEntries(left: MatchedEntry, right: MatchedEntry): number {
  if (left.kind !== right.kind) {
    return left.kind === "draft" ? -1 : 1;
  }
  const leftCitation = left.kind === "draft" ? left.entry.citation : left.entry.record.citation;
  const rightCitation = right.kind === "draft" ? right.entry.citation : right.entry.record.citation;
  const leftLen = leftCitation.end - leftCitation.start;
  const rightLen = rightCitation.end - rightCitation.start;
  const spanDiff = leftLen - rightLen || leftCitation.text.length - rightCitation.text.length;
  if (spanDiff !== 0) return spanDiff;
  if (left.kind === "draft" && right.kind === "draft") {
    return left.entry.id - right.entry.id;
  }
  if (left.kind === "sent" && right.kind === "sent") {
    return (
      left.entry.record.userRowIndex - right.entry.record.userRowIndex ||
      left.entry.record.key.localeCompare(right.entry.record.key)
    );
  }
  return 0;
}

function sentCitationMapsEqual(
  left: ReadonlyMap<MessageId, ReadonlyArray<SentCitationRecord>>,
  right: ReadonlyMap<MessageId, ReadonlyArray<SentCitationRecord>>,
): boolean {
  if (left === right) return true;
  if (left.size !== right.size) return false;
  for (const [messageId, leftRecords] of left) {
    const rightRecords = right.get(messageId);
    if (!rightRecords || leftRecords.length !== rightRecords.length) return false;
    for (let index = 0; index < leftRecords.length; index += 1) {
      const a = leftRecords[index]!;
      const b = rightRecords[index]!;
      if (
        a.key !== b.key ||
        a.userRowIndex !== b.userRowIndex ||
        a.userRowId !== b.userRowId ||
        a.userCreatedAt !== b.userCreatedAt ||
        a.replyExcerpt !== b.replyExcerpt ||
        a.citation.start !== b.citation.start ||
        a.citation.end !== b.citation.end ||
        a.citation.text !== b.citation.text ||
        a.citation.comment !== b.citation.comment
      ) {
        return false;
      }
    }
  }
  return true;
}

function sourceMatchesThread(source: HTMLElement, threadRef: ScopedThreadRef): boolean {
  return (
    source.dataset.assistantCitationEnvironment === threadRef.environmentId &&
    source.dataset.assistantCitationThread === threadRef.threadId
  );
}

// Pop-outs share the React tree, but each document has its own highlight registry and timeline.
function createDraftCitationController(
  view: Window & typeof globalThis,
): DocumentHighlightController {
  const document = view.document;
  const drafts = new Set<DraftEntry>();
  const draftCitedIds = new Map<string, number>();
  const sentRegistrations = new Map<HTMLElement, SentRegistration>();
  const bubbleListeners = new Set<BubbleListener>();
  let nextEntryId = 1;
  let nextRegistrationId = 1;
  let markedDraftSources = new Set<HTMLElement>();
  let markedSentSources = new Set<HTMLElement>();
  let interactiveSources = new Set<HTMLElement>();
  let activeEntriesBySource = new Map<HTMLElement, MatchedEntry[]>();
  let liveSentByKey = new Map<string, SentResolvedEntry>();
  let hoveredDraftEntries = new Set<DraftEntry>();
  let hoveredSentKeys = new Set<string>();
  let draftObserver: MutationObserver | null = null;
  let listenersAttached = false;
  let frame: number | null = null;
  let bubbleState: DraftCitationHoverBubbleState | null = null;
  let bubbleHovered = false;
  let openTimer: number | null = null;
  let openEntryKeys: ReadonlySet<string> | null = null;
  let openSignature: string | null = null;
  let leaveTimer: number | null = null;
  let switchTimer: number | null = null;
  let switchSignature: string | null = null;

  function schedulePaint() {
    if (frame !== null) return;
    frame = view.requestAnimationFrame(() => {
      frame = null;
      paint();
    });
  }

  function clearOpenTimer() {
    if (openTimer !== null) {
      view.clearTimeout(openTimer);
      openTimer = null;
    }
    openEntryKeys = null;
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

  function syncHoverHighlights() {
    const draftRanges: Range[] = [];
    for (const entry of hoveredDraftEntries) {
      if (entry.anchor) draftRanges.push(entry.anchor.range);
    }
    setNamedHighlight(
      view,
      DRAFT_HOVER_HIGHLIGHT_NAME,
      draftRanges,
      DRAFT_HOVER_HIGHLIGHT_PRIORITY,
    );

    const sentRanges: Range[] = [];
    for (const key of hoveredSentKeys) {
      const entry = liveSentByKey.get(key);
      if (entry) sentRanges.push(entry.anchor.range);
    }
    setNamedHighlight(view, SENT_HOVER_HIGHLIGHT_NAME, sentRanges, SENT_HOVER_HIGHLIGHT_PRIORITY);
  }

  function setHoveredTargets(
    nextDrafts: ReadonlySet<DraftEntry>,
    nextSentKeys: ReadonlySet<string>,
  ) {
    let draftChanged = nextDrafts.size !== hoveredDraftEntries.size;
    if (!draftChanged) {
      for (const entry of nextDrafts) {
        if (!hoveredDraftEntries.has(entry)) {
          draftChanged = true;
          break;
        }
      }
    }

    let sentChanged = nextSentKeys.size !== hoveredSentKeys.size;
    if (!sentChanged) {
      for (const key of nextSentKeys) {
        if (!hoveredSentKeys.has(key)) {
          sentChanged = true;
          break;
        }
      }
    }

    if (!draftChanged && !sentChanged) return;

    if (draftChanged) {
      const previous = hoveredDraftEntries;
      hoveredDraftEntries = new Set(nextDrafts);
      for (const entry of previous) {
        if (!hoveredDraftEntries.has(entry)) entry.options.onHoverChange?.(false);
      }
      for (const entry of hoveredDraftEntries) {
        if (!previous.has(entry)) entry.options.onHoverChange?.(true);
      }
    }
    if (sentChanged) {
      hoveredSentKeys = new Set(nextSentKeys);
    }
    syncHoverHighlights();
  }

  function hasHoverOrBubble(): boolean {
    return (
      hoveredDraftEntries.size > 0 ||
      hoveredSentKeys.size > 0 ||
      bubbleState !== null ||
      openTimer !== null
    );
  }

  function clearHoverAndBubble() {
    clearOpenTimer();
    clearLeaveTimer();
    clearSwitchTimer();
    bubbleHovered = false;
    setHoveredTargets(new Set(), new Set());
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
    for (const source of interactiveSources) {
      if (range.intersectsNode(source)) return true;
    }
    return false;
  }

  function draftByKey(key: string): DraftEntry | undefined {
    for (const entry of drafts) {
      if (entry.key === key) return entry;
    }
    return undefined;
  }

  function pruneBubbleState() {
    if (!bubbleState) return;
    if (!bubbleState.source.isConnected) {
      emitBubble(null);
      return;
    }
    const bubbleSource = bubbleState.source;
    const liveItems = bubbleState.items.filter((item) => {
      if (item.kind === "draft") {
        const entry = draftByKey(item.key);
        return (
          entry !== undefined &&
          entry.anchor !== null &&
          entry.anchor.source === bubbleSource &&
          (entry.citation.comment?.trim().length ?? 0) > 0
        );
      }
      return liveSentByKey.get(item.key)?.anchor.source === bubbleSource;
    });
    if (liveItems.length === 0) {
      emitBubble(null);
    } else if (liveItems.length !== bubbleState.items.length) {
      emitBubble({ ...bubbleState, items: liveItems });
    }
  }

  function resolveSentSource(registration: SentRegistration, source: HTMLElement) {
    const messageId = source.dataset.assistantCitationSource as MessageId | undefined;
    if (!messageId || !sourceMatchesThread(source, registration.threadRef)) {
      registration.resolvedBySource.delete(source);
      return;
    }
    const records = registration.bySource.get(messageId);
    if (!records || records.length === 0) {
      registration.resolvedBySource.delete(source);
      return;
    }
    const ranges = resolveAssistantCitationRanges(
      source,
      records.map((record) => record.citation),
    );
    const resolved: SentResolvedEntry[] = [];
    for (let index = 0; index < records.length; index += 1) {
      const range = ranges[index];
      const record = records[index]!;
      if (!range) continue;
      resolved.push({
        kind: "sent",
        key: `sent:${registration.id}:${record.key}`,
        registration,
        record,
        anchor: { source, range, viewport: registration.viewport },
      });
    }
    if (resolved.length > 0) {
      registration.resolvedBySource.set(source, resolved);
    } else {
      registration.resolvedBySource.delete(source);
    }
  }

  function refreshSentRegistration(registration: SentRegistration) {
    if (registration.bySource.size === 0 || !registration.viewport.isConnected) {
      registration.resolvedBySource.clear();
      registration.dirtySources.clear();
      registration.needsFullScan = false;
      registration.needsPrune = false;
      return;
    }

    if (registration.needsFullScan) {
      registration.needsFullScan = false;
      registration.needsPrune = false;
      registration.dirtySources.clear();
      registration.resolvedBySource.clear();
      const sources = registration.viewport.querySelectorAll<HTMLElement>(SOURCE_SELECTOR);
      for (const source of sources) {
        const messageId = source.dataset.assistantCitationSource as MessageId | undefined;
        if (!messageId || !registration.bySource.has(messageId)) continue;
        resolveSentSource(registration, source);
      }
      return;
    }

    if (registration.needsPrune) {
      registration.needsPrune = false;
      for (const source of registration.resolvedBySource.keys()) {
        if (!source.isConnected || !registration.viewport.contains(source)) {
          registration.resolvedBySource.delete(source);
        }
      }
    }

    if (registration.dirtySources.size > 0) {
      const dirty = [...registration.dirtySources];
      registration.dirtySources.clear();
      for (const source of dirty) {
        if (!source.isConnected || !registration.viewport.contains(source)) {
          registration.resolvedBySource.delete(source);
          continue;
        }
        resolveSentSource(registration, source);
      }
    }
  }

  function paint() {
    if (frame !== null) {
      view.cancelAnimationFrame(frame);
      frame = null;
    }

    const draftAnchors: AssistantCitationSourceAnchor[] = [];
    const nextActiveBySource = new Map<HTMLElement, MatchedEntry[]>();
    const addActive = (source: HTMLElement, match: MatchedEntry) => {
      let list = nextActiveBySource.get(source);
      if (!list) {
        list = [];
        nextActiveBySource.set(source, list);
      }
      list.push(match);
    };

    for (const entry of drafts) {
      const anchor = findAssistantCitationSourceAnchor(document, entry.citation);
      entry.anchor = anchor;
      if (anchor) {
        draftAnchors.push(anchor);
        addActive(anchor.source, { kind: "draft", key: entry.key, entry, anchor });
      }
    }

    const nextDraftSources = new Set(draftAnchors.map((anchor) => anchor.source));
    for (const source of markedDraftSources) {
      if (!nextDraftSources.has(source)) source.removeAttribute(DRAFT_HIGHLIGHT_MARKER);
    }
    for (const source of nextDraftSources) source.setAttribute(DRAFT_HIGHLIGHT_MARKER, "");
    markedDraftSources = nextDraftSources;

    setNamedHighlight(
      view,
      DRAFT_HIGHLIGHT_NAME,
      draftAnchors.map((anchor) => anchor.range),
      DRAFT_HIGHLIGHT_PRIORITY,
    );

    const sentRanges: Range[] = [];
    const nextSentSources = new Set<HTMLElement>();
    const nextLiveSentByKey = new Map<string, SentResolvedEntry>();
    for (const registration of sentRegistrations.values()) {
      refreshSentRegistration(registration);
      for (const [source, entries] of registration.resolvedBySource) {
        if (entries.length === 0) continue;
        nextSentSources.add(source);
        for (const entry of entries) {
          sentRanges.push(entry.anchor.range);
          nextLiveSentByKey.set(entry.key, entry);
          addActive(source, { kind: "sent", key: entry.key, entry, anchor: entry.anchor });
        }
      }
    }

    for (const source of markedSentSources) {
      if (!nextSentSources.has(source)) source.removeAttribute(SENT_HIGHLIGHT_MARKER);
    }
    for (const source of nextSentSources) source.setAttribute(SENT_HIGHLIGHT_MARKER, "");
    markedSentSources = nextSentSources;
    liveSentByKey = nextLiveSentByKey;
    activeEntriesBySource = nextActiveBySource;

    const nextInteractive = new Set<HTMLElement>(nextDraftSources);
    for (const source of nextSentSources) nextInteractive.add(source);
    interactiveSources = nextInteractive;

    setNamedHighlight(view, SENT_HIGHLIGHT_NAME, sentRanges, SENT_HIGHLIGHT_PRIORITY);

    if (hoveredDraftEntries.size > 0 || hoveredSentKeys.size > 0) {
      const stillDrafts = new Set(
        [...hoveredDraftEntries].filter((entry) => entry.anchor !== null),
      );
      const stillSent = new Set([...hoveredSentKeys].filter((key) => liveSentByKey.has(key)));
      if (
        stillDrafts.size !== hoveredDraftEntries.size ||
        stillSent.size !== hoveredSentKeys.size
      ) {
        setHoveredTargets(stillDrafts, stillSent);
        if (stillDrafts.size === 0 && stillSent.size === 0) clearOpenTimer();
      } else {
        syncHoverHighlights();
      }
    }
    pruneBubbleState();
  }

  const isDraftCited = (source: Element | null | undefined) =>
    source != null &&
    draftCitedIds.has(source.getAttribute("data-assistant-citation-source") ?? "");

  // Virtualized rows mount and unmount, and re-renders replace the text nodes a range points into.
  function onDraftMutations(records: MutationRecord[]) {
    if (frame !== null || draftCitedIds.size === 0) return;
    const relevant = records.some(
      (record) =>
        isDraftCited(
          (isElementOfAnyWindow(record.target)
            ? record.target
            : record.target.parentElement
          )?.closest(SOURCE_SELECTOR),
        ) ||
        [...record.addedNodes, ...record.removedNodes].some(
          (node) =>
            isElementOfAnyWindow(node) &&
            (isDraftCited(node.closest(SOURCE_SELECTOR)) ||
              [...node.querySelectorAll(SOURCE_SELECTOR)].some((source) => isDraftCited(source))),
        ),
    );
    if (relevant) schedulePaint();
  }

  function onSentMutations(registration: SentRegistration, records: MutationRecord[]) {
    if (registration.bySource.size === 0) return;
    let relevant = false;
    const markIfCited = (element: Element | null | undefined) => {
      if (!element || !isElementOfAnyWindow(element)) return;
      const source = element as HTMLElement;
      const messageId = source.dataset.assistantCitationSource as MessageId | undefined;
      if (messageId && registration.bySource.has(messageId)) {
        registration.dirtySources.add(source);
        relevant = true;
      }
    };

    let sawExternalRemoval = false;
    for (const record of records) {
      if (record.type === "attributes") {
        if (isElementOfAnyWindow(record.target)) {
          const source = record.target as HTMLElement;
          if (registration.resolvedBySource.has(source)) {
            registration.dirtySources.add(source);
            relevant = true;
          } else {
            markIfCited(source);
          }
        }
        continue;
      }

      const targetElement = isElementOfAnyWindow(record.target)
        ? record.target
        : record.target.parentElement;
      const enclosing = targetElement?.closest<HTMLElement>(SOURCE_SELECTOR);
      if (enclosing) {
        markIfCited(enclosing);
      }

      for (const node of record.addedNodes) {
        if (!isElementOfAnyWindow(node)) continue;
        if (node.matches(SOURCE_SELECTOR)) {
          markIfCited(node);
        } else if (!enclosing) {
          const nested = node.querySelectorAll<HTMLElement>(SOURCE_SELECTOR);
          for (const source of nested) markIfCited(source);
        }
      }

      if (!enclosing && record.removedNodes.length > 0) {
        sawExternalRemoval = true;
      }
    }

    if (sawExternalRemoval && !registration.needsPrune && registration.resolvedBySource.size > 0) {
      for (const source of registration.resolvedBySource.keys()) {
        if (!source.isConnected || !registration.viewport.contains(source)) {
          registration.needsPrune = true;
          relevant = true;
          break;
        }
      }
    }

    if (relevant) schedulePaint();
  }

  function scheduleLeave() {
    clearOpenTimer();
    clearSwitchTimer();
    if (bubbleState === null) {
      clearLeaveTimer();
      setHoveredTargets(new Set(), new Set());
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

  function buildBubbleItem(match: MatchedEntry): CitationHoverBubbleItem {
    if (match.kind === "draft") {
      const { entry, anchor } = match;
      return {
        kind: "draft",
        key: entry.key,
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

    const { record, registration } = match.entry;
    const trimmedComment = record.citation.comment?.trim() ?? "";
    return {
      kind: "sent",
      key: match.key,
      citation: record.citation,
      comment: trimmedComment.length > 0 ? trimmedComment : null,
      replyExcerpt: record.replyExcerpt,
      userCreatedAt: record.userCreatedAt,
      onJumpToReply: () => {
        clearHoverAndBubble();
        registration.onJumpToReply(record);
      },
    };
  }

  function buildBubbleState(
    matches: readonly MatchedEntry[],
    clientX: number,
    clientY: number,
  ): DraftCitationHoverBubbleState {
    const primary = matches[0]!;
    return {
      source: primary.anchor.source,
      anchorRect: resolveAnchorRect(primary.anchor, clientX, clientY),
      items: matches.map((match) => buildBubbleItem(match)),
    };
  }

  function filterLiveBubbleMatches(matches: readonly MatchedEntry[]): MatchedEntry[] {
    const live: MatchedEntry[] = [];
    for (const match of matches) {
      if (match.kind === "draft") {
        if (
          drafts.has(match.entry) &&
          hoveredDraftEntries.has(match.entry) &&
          match.entry.anchor !== null &&
          (match.entry.citation.comment?.trim().length ?? 0) > 0
        ) {
          live.push({
            kind: "draft",
            key: match.key,
            entry: match.entry,
            anchor: match.entry.anchor,
          });
        }
      } else {
        const current = liveSentByKey.get(match.key);
        if (current && hoveredSentKeys.has(match.key)) {
          live.push({ kind: "sent", key: match.key, entry: current, anchor: current.anchor });
        }
      }
    }
    return live;
  }

  function onPointerMove(event: PointerEvent) {
    if (interactiveSources.size === 0) return;
    if (anyDraftEditing()) {
      if (hasHoverOrBubble()) {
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
      if (hasHoverOrBubble()) {
        clearHoverAndBubble();
      }
      return;
    }
    const source = target?.closest<HTMLElement>(SOURCE_SELECTOR) ?? null;
    if (!source || !interactiveSources.has(source)) {
      scheduleLeave();
      return;
    }
    const candidates = activeEntriesBySource.get(source);
    if (!candidates || candidates.length === 0) {
      scheduleLeave();
      return;
    }
    const matches: MatchedEntry[] = [];
    for (const candidate of candidates) {
      if (pointInRangeRects(candidate.anchor.range, event.clientX, event.clientY)) {
        matches.push(candidate);
      }
    }
    if (matches.length === 0) {
      scheduleLeave();
      return;
    }
    matches.sort(compareMatchedEntries);
    clearLeaveTimer();

    const nextDrafts = new Set<DraftEntry>();
    const nextSentKeys = new Set<string>();
    for (const match of matches) {
      if (match.kind === "draft") nextDrafts.add(match.entry);
      else nextSentKeys.add(match.key);
    }
    setHoveredTargets(nextDrafts, nextSentKeys);

    const bubbleMatches = matches.filter(
      (match) => match.kind === "sent" || (match.entry.citation.comment?.trim().length ?? 0) > 0,
    );
    const signature = bubbleMatches.map((match) => match.key).join(",");

    if (bubbleState !== null) {
      clearOpenTimer();
      const currentSignature = bubbleState.items.map((item) => item.key).join(",");
      if (
        bubbleMatches.length > 0 &&
        currentSignature === signature &&
        bubbleState.source === source
      ) {
        clearSwitchTimer();
        return;
      }
      // Grace window lets the cursor cross another line of an enclosing citation on the way to the bubble.
      const pendingKey = bubbleMatches.length === 0 ? "" : signature;
      if (switchSignature === pendingKey) return;
      clearSwitchTimer();
      switchSignature = pendingKey;
      const pointerX = event.clientX;
      const pointerY = event.clientY;
      switchTimer = view.setTimeout(() => {
        switchTimer = null;
        switchSignature = null;
        if (bubbleHovered || anyDraftEditing() || hasActiveSelection()) return;
        const liveMatches = filterLiveBubbleMatches(bubbleMatches);
        if (liveMatches.length === 0) {
          emitBubble(null);
        } else {
          emitBubble(buildBubbleState(liveMatches, pointerX, pointerY));
        }
      }, HOVER_LEAVE_GRACE_MS);
      return;
    }

    if (bubbleMatches.length === 0) {
      clearOpenTimer();
      return;
    }
    if (openSignature === signature) return;
    clearOpenTimer();
    openSignature = signature;
    openEntryKeys = new Set(bubbleMatches.map((match) => match.key));
    const pointerX = event.clientX;
    const pointerY = event.clientY;
    openTimer = view.setTimeout(() => {
      openTimer = null;
      openSignature = null;
      openEntryKeys = null;
      if (anyDraftEditing() || hasActiveSelection()) return;
      const liveMatches = filterLiveBubbleMatches(bubbleMatches);
      if (liveMatches.length > 0) {
        emitBubble(buildBubbleState(liveMatches, pointerX, pointerY));
      }
    }, HOVER_BUBBLE_DELAY_MS);
  }

  function onPointerDown(event: PointerEvent) {
    if (!hasHoverOrBubble()) return;
    const target = isElementOfAnyWindow(event.target) ? event.target : null;
    if (target?.closest(HOVER_BUBBLE_SELECTOR)) return;
    clearHoverAndBubble();
  }

  function onScroll(event: Event) {
    if (!hasHoverOrBubble()) return;
    const target = event.target;
    if (isElementOfAnyWindow(target)) {
      if (target.closest(HOVER_BUBBLE_SELECTOR)) return;
      let affectsSource = false;
      for (const source of interactiveSources) {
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
    if (!hasHoverOrBubble()) return;
    scheduleLeave();
  }

  function onWindowBlur() {
    if (!hasHoverOrBubble()) return;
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

  function detachListenersIfIdle() {
    if (drafts.size > 0 || sentRegistrations.size > 0) return;
    clearHoverAndBubble();
    if (listenersAttached) {
      listenersAttached = false;
      document.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("pointerdown", onPointerDown, { capture: true });
      document.removeEventListener("scroll", onScroll, { capture: true });
      document.removeEventListener("keydown", onKeyDown);
      document.documentElement?.removeEventListener("pointerleave", onDocumentLeave);
      view.removeEventListener("blur", onWindowBlur);
    }
    if (frame !== null) {
      view.cancelAnimationFrame(frame);
      frame = null;
    }
  }

  return {
    retain(citation, options = {}) {
      const id = nextEntryId++;
      const entry: DraftEntry = {
        kind: "draft",
        id,
        key: `draft:${id}`,
        citation,
        options,
        anchor: null,
      };
      drafts.add(entry);
      const messageId = citation.messageId as string;
      draftCitedIds.set(messageId, (draftCitedIds.get(messageId) ?? 0) + 1);
      if (!draftObserver) {
        draftObserver = new view.MutationObserver(onDraftMutations);
        draftObserver.observe(document.body, {
          childList: true,
          characterData: true,
          subtree: true,
        });
      }
      attachListeners();
      paint();
      return () => {
        const wasHovered = hoveredDraftEntries.has(entry);
        drafts.delete(entry);
        const remaining = (draftCitedIds.get(messageId) ?? 1) - 1;
        if (remaining <= 0) draftCitedIds.delete(messageId);
        else draftCitedIds.set(messageId, remaining);

        if (openEntryKeys?.has(entry.key)) {
          clearOpenTimer();
        }
        if (wasHovered) {
          const nextDrafts = new Set(hoveredDraftEntries);
          nextDrafts.delete(entry);
          setHoveredTargets(nextDrafts, hoveredSentKeys);
        }
        pruneBubbleState();
        if (drafts.size === 0) {
          draftObserver?.disconnect();
          draftObserver = null;
        }
        detachListenersIfIdle();
        paint();
      };
    },
    syncSent(viewport, threadRef, bySource, onJumpToReply) {
      const existing = sentRegistrations.get(viewport);
      if (existing) {
        existing.onJumpToReply = onJumpToReply;
        const sameThread =
          existing.threadRef.environmentId === threadRef.environmentId &&
          existing.threadRef.threadId === threadRef.threadId;
        if (sameThread && sentCitationMapsEqual(existing.bySource, bySource)) {
          return;
        }
        existing.threadRef = threadRef;
        existing.bySource = bySource;
        existing.needsFullScan = true;
        paint();
        return;
      }

      const registration: SentRegistration = {
        id: nextRegistrationId++,
        viewport,
        threadRef,
        bySource,
        onJumpToReply,
        observer: null,
        resolvedBySource: new Map(),
        dirtySources: new Set(),
        needsFullScan: true,
        needsPrune: false,
      };
      registration.observer = new view.MutationObserver((records) =>
        onSentMutations(registration, records),
      );
      registration.observer.observe(viewport, {
        childList: true,
        characterData: true,
        subtree: true,
        attributeFilter: ["data-assistant-citation-source"],
      });
      sentRegistrations.set(viewport, registration);
      attachListeners();
      paint();
    },
    unregisterSent(viewport) {
      const existing = sentRegistrations.get(viewport);
      if (!existing) return;
      existing.observer?.disconnect();
      existing.observer = null;
      existing.resolvedBySource.clear();
      existing.dirtySources.clear();
      sentRegistrations.delete(viewport);

      const prefix = `sent:${existing.id}:`;
      if (openEntryKeys && [...openEntryKeys].some((key) => key.startsWith(prefix))) {
        clearOpenTimer();
      }
      if ([...hoveredSentKeys].some((key) => key.startsWith(prefix))) {
        const nextSent = new Set([...hoveredSentKeys].filter((key) => !key.startsWith(prefix)));
        setHoveredTargets(hoveredDraftEntries, nextSent);
      }
      detachListenersIfIdle();
      paint();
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
          const nextDrafts = new Set<DraftEntry>();
          const nextSent = new Set<string>();
          for (const item of bubbleState.items) {
            if (item.kind === "draft") {
              const entry = draftByKey(item.key);
              if (entry) nextDrafts.add(entry);
            } else if (liveSentByKey.has(item.key)) {
              nextSent.add(item.key);
            }
          }
          if (nextDrafts.size > 0 || nextSent.size > 0) {
            setHoveredTargets(nextDrafts, nextSent);
          }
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

/** Syncs sent-citation underlines and hover previews for one mounted timeline viewport. */
export function syncSentCitationHighlights(
  viewport: HTMLElement,
  threadRef: ScopedThreadRef,
  bySource: ReadonlyMap<MessageId, ReadonlyArray<SentCitationRecord>>,
  onJumpToReply: (record: SentCitationRecord) => void,
): void {
  const controller = getOrCreateController(viewport.ownerDocument);
  controller?.syncSent(viewport, threadRef, bySource, onJumpToReply);
}

export function unregisterSentCitationHighlights(viewport: HTMLElement): void {
  controllersByDocument.get(viewport.ownerDocument)?.unregisterSent(viewport);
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
