import type { AssistantCitation } from "@t3tools/contracts";
import { isElementOfAnyWindow } from "~/lib/ownerWindow";
import { findAssistantCitationSourceAnchor } from "~/lib/assistantTextSelection";

const DRAFT_HIGHLIGHT_NAME = "t3-assistant-citation-draft";
/** On each painted source only, so a draft held for long does not restyle the whole page. */
const DRAFT_HIGHLIGHT_MARKER = "data-citation-draft-highlights";
const SOURCE_SELECTOR = "[data-assistant-citation-source]";

const highlightsByDocument = new WeakMap<
  Document,
  ReturnType<typeof createDraftCitationHighlights>
>();

// Pop-outs share the React tree, but each document has its own highlight registry and timeline.
function createDraftCitationHighlights(view: Window & typeof globalThis) {
  const document = view.document;
  const drafts = new Set<{ citation: AssistantCitation }>();
  let markedSources = new Set<HTMLElement>();
  let observer: MutationObserver | null = null;
  let frame: number | null = null;

  function paint() {
    frame = null;
    const anchors = [...drafts].flatMap(
      ({ citation }) => findAssistantCitationSourceAnchor(document, citation) ?? [],
    );
    const sources = new Set(anchors.map((anchor) => anchor.source));
    for (const source of markedSources) {
      if (!sources.has(source)) source.removeAttribute(DRAFT_HIGHLIGHT_MARKER);
    }
    for (const source of sources) source.setAttribute(DRAFT_HIGHLIGHT_MARKER, "");
    markedSources = sources;
    if (anchors.length === 0) {
      view.CSS.highlights.delete(DRAFT_HIGHLIGHT_NAME);
      return;
    }
    view.CSS.highlights.set(
      DRAFT_HIGHLIGHT_NAME,
      new view.Highlight(...anchors.map((anchor) => anchor.range)),
    );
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

  return (citation: AssistantCitation): (() => void) => {
    const entry = { citation };
    drafts.add(entry);
    if (!observer) {
      observer = new view.MutationObserver(onMutations);
      observer.observe(document.body, { childList: true, characterData: true, subtree: true });
    }
    paint();
    return () => {
      drafts.delete(entry);
      if (drafts.size === 0) {
        observer?.disconnect();
        observer = null;
        if (frame !== null) view.cancelAnimationFrame(frame);
        frame = null;
      }
      paint();
    };
  };
}

/** Keeps a quote softly painted in its source while a draft holds it. */
export function retainDraftCitationHighlight(
  citation: AssistantCitation,
  document: Document,
): () => void {
  const view = document.defaultView;
  if (!view?.CSS?.highlights || !view.Highlight) return () => {};
  let retain = highlightsByDocument.get(document);
  if (!retain) {
    retain = createDraftCitationHighlights(view);
    highlightsByDocument.set(document, retain);
  }
  return retain(citation);
}
