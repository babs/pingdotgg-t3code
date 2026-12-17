import { T, useGT } from "gt-react";
import { PencilIcon, QuoteIcon } from "lucide-react";
import { use, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import { useOwnerWindow } from "~/lib/ownerWindow";
import { textDirection } from "~/textDirection";
import { Button } from "../ui/button";
import { usePortalContainer } from "../ui/portal-container";
import {
  getDraftCitationHoverBubbleState,
  setDraftCitationHoverBubbleHovered,
  subscribeDraftCitationHoverBubble,
  type DraftCitationHoverBubbleState,
} from "./assistantCitationDraftHighlights";
import { HiddenThreadContext } from "./backgroundThread";

const VIEWPORT_MARGIN_PX = 8;
const ANCHOR_GAP_PX = 6;

function computeBubblePosition(
  anchorRect: DOMRect,
  bubbleWidth: number,
  bubbleHeight: number,
  viewportWidth: number,
  viewportHeight: number,
): { readonly left: number; readonly top: number } {
  const maxLeft = Math.max(VIEWPORT_MARGIN_PX, viewportWidth - bubbleWidth - VIEWPORT_MARGIN_PX);
  const left = Math.min(Math.max(anchorRect.left, VIEWPORT_MARGIN_PX), maxLeft);
  const belowTop = anchorRect.bottom + ANCHOR_GAP_PX;
  const aboveTop = anchorRect.top - bubbleHeight - ANCHOR_GAP_PX;
  const top =
    belowTop + bubbleHeight <= viewportHeight - VIEWPORT_MARGIN_PX || aboveTop < VIEWPORT_MARGIN_PX
      ? Math.min(
          belowTop,
          Math.max(VIEWPORT_MARGIN_PX, viewportHeight - bubbleHeight - VIEWPORT_MARGIN_PX),
        )
      : aboveTop;
  return { left, top };
}

export function AssistantCitationHoverBubble({ viewport }: { viewport: HTMLElement | null }) {
  const hiddenThread = use(HiddenThreadContext);
  const view = useOwnerWindow();
  const portalContainer = usePortalContainer();
  const gt = useGT();
  const bubbleRef = useRef<HTMLDivElement>(null);
  const pointerInsideRef = useRef(false);
  const [position, setPosition] = useState<{ readonly left: number; readonly top: number } | null>(
    null,
  );

  const bubble: DraftCitationHoverBubbleState | null = useSyncExternalStore(
    (onStoreChange) => subscribeDraftCitationHoverBubble(view.document, onStoreChange),
    () => getDraftCitationHoverBubbleState(view.document),
    () => null,
  );

  const activeBubble =
    !hiddenThread &&
    viewport !== null &&
    bubble !== null &&
    bubble.items.length > 0 &&
    viewport.contains(bubble.source)
      ? bubble
      : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the portaled bubble to clamp and flip it inside the viewport
  useLayoutEffect(() => {
    if (!activeBubble || !bubbleRef.current) {
      setPosition(null);
      return;
    }
    const { width, height } = bubbleRef.current.getBoundingClientRect();
    setPosition(
      computeBubblePosition(
        activeBubble.anchorRect,
        width,
        height,
        view.innerWidth,
        view.innerHeight,
      ),
    );
  }, [activeBubble, view]);

  const bubbleVisible = activeBubble !== null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears hovered flag in the document controller if this bubble hides or unmounts under the pointer
  useEffect(() => {
    if (!bubbleVisible) return;
    return () => {
      if (pointerInsideRef.current) {
        pointerInsideRef.current = false;
        setDraftCitationHoverBubbleHovered(view.document, false);
      }
    };
  }, [bubbleVisible, view]);

  if (!activeBubble) return null;

  const fallbackLeft = Math.max(VIEWPORT_MARGIN_PX, activeBubble.anchorRect.left);
  const fallbackTop = activeBubble.anchorRect.bottom + ANCHOR_GAP_PX;
  const multi = activeBubble.items.length > 1;

  return createPortal(
    <div
      ref={bubbleRef}
      role="region"
      aria-label={gt`Citation comments`}
      data-citation-hover-bubble="true"
      className="dropdown-glass fixed z-40 w-max max-w-[min(20rem,calc(100vw-1rem))] rounded-lg border border-border/80 px-2.5 py-2 text-popover-foreground shadow-lg"
      style={{
        left: `${position?.left ?? fallbackLeft}px`,
        top: `${position?.top ?? fallbackTop}px`,
        visibility: position ? "visible" : "hidden",
      }}
      onPointerEnter={() => {
        pointerInsideRef.current = true;
        setDraftCitationHoverBubbleHovered(view.document, true);
      }}
      onPointerLeave={() => {
        pointerInsideRef.current = false;
        setDraftCitationHoverBubbleHovered(view.document, false);
      }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="flex max-h-60 flex-col gap-2 overflow-y-auto">
        {activeBubble.items.map((item, index) => {
          const quoteLabel = item.citation.text.replace(/\s+/g, " ").trim();
          return (
            <div
              key={item.key}
              className={index > 0 ? "border-t border-border/60 pt-2" : undefined}
            >
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="inline-flex min-w-0 items-center gap-1 text-2xs font-medium text-muted-foreground">
                  <QuoteIcon aria-hidden="true" className="size-3 shrink-0 text-primary" />
                  <span className="truncate" dir={multi ? textDirection(quoteLabel) : undefined}>
                    {multi ? quoteLabel : <T>Comment</T>}
                  </span>
                </span>
                <Button
                  type="button"
                  size="micro"
                  variant="ghost-muted"
                  aria-label={
                    multi
                      ? gt`Edit comment for ${{ quote: quoteLabel }}`
                      : gt`Edit citation comment`
                  }
                  onClick={() => item.onEdit()}
                >
                  <PencilIcon aria-hidden="true" />
                  <T>Edit</T>
                </Button>
              </div>
              <p
                className="whitespace-pre-wrap wrap-break-word text-xs leading-relaxed text-foreground"
                dir={textDirection(item.comment)}
              >
                {item.comment}
              </p>
            </div>
          );
        })}
      </div>
    </div>,
    portalContainer ?? view.document.body,
  );
}
