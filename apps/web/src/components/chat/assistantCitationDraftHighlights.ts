import type { AssistantCitation } from "@t3tools/contracts";
import { findAssistantCitationSourceAnchor } from "~/lib/assistantTextSelection";

const DRAFT_HIGHLIGHT_NAME = "t3-assistant-citation-draft";
/** On each painted source only, so a draft held for long does not restyle the whole page. */
const DRAFT_HIGHLIGHT_MARKER = "data-citation-draft-highlights";
const SOURCE_SELECTOR = "[data-assistant-citation-source]";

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
    CSS.highlights.delete(DRAFT_HIGHLIGHT_NAME);
    return;
  }
  CSS.highlights.set(DRAFT_HIGHLIGHT_NAME, new Highlight(...anchors.map((anchor) => anchor.range)));
}

const isCited = (source: Element | null | undefined, cited: ReadonlySet<string>) =>
  source instanceof HTMLElement && cited.has(source.dataset.assistantCitationSource ?? "");

// Virtualized rows mount and unmount, and re-renders replace the text nodes a range points into.
function onMutations(records: MutationRecord[]) {
  if (frame !== null) return;
  const cited = new Set([...drafts].map(({ citation }) => citation.messageId as string));
  const relevant = records.some(
    (record) =>
      isCited(
        (record.target instanceof Element ? record.target : record.target.parentElement)?.closest(
          SOURCE_SELECTOR,
        ),
        cited,
      ) ||
      [...record.addedNodes, ...record.removedNodes].some(
        (node) =>
          node instanceof Element &&
          (isCited(node.closest(SOURCE_SELECTOR), cited) ||
            [...node.querySelectorAll(SOURCE_SELECTOR)].some((source) => isCited(source, cited))),
      ),
  );
  if (relevant) frame = requestAnimationFrame(paint);
}

/** Keeps a quote softly painted in its source while a draft holds it. */
export function retainDraftCitationHighlight(citation: AssistantCitation): () => void {
  if (typeof CSS === "undefined" || !CSS.highlights || typeof Highlight === "undefined") {
    return () => {};
  }
  const entry = { citation };
  drafts.add(entry);
  if (!observer) {
    observer = new MutationObserver(onMutations);
    observer.observe(document.body, { childList: true, characterData: true, subtree: true });
  }
  paint();
  return () => {
    drafts.delete(entry);
    if (drafts.size === 0) {
      observer?.disconnect();
      observer = null;
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
    }
    paint();
  };
}
