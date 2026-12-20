import type { AssistantCitation } from "@t3tools/contracts/assistantCitations";
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  serializeAssistantCitation,
  withAssistantCitationComment,
} from "@t3tools/shared/assistantCitations";
import { createRef, useEffect, useState, type ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type { AssistantCitationSourceAnchor } from "~/lib/assistantTextSelection";
import "~/index.css";
import { act, fakeTimers, render } from "../../../test/render";
import {
  ComposerPromptEditorTiptap,
  type ComposerPromptEditorHandle,
} from "../ComposerPromptEditorTiptap";
import { ComposerContextActionsContext } from "../composerContextActions";
import { chooseAudioDestination } from "../../speech/voiceConsent";
import { HiddenThreadContext } from "./backgroundThread";
import { AssistantSelectionToolbar } from "./AssistantSelectionToolbar";
import { GlobalVoiceInputIndicator } from "./GlobalVoiceInputIndicator";
import {
  syncSentCitationHighlights,
  unregisterSentCitationHighlights,
} from "./assistantCitationDraftHighlights";
import type { SentCitationRecord } from "./sentCitationsIndex";

const mocks = vi.hoisted(() => ({
  observeSource: vi.fn(),
  dispose: vi.fn(),
  transcribeCalls: 0,
  transcript: null as Promise<string> | null,
}));
const environment = vi.hoisted(() => ({
  environmentId: "environment",
  serverConfig: {
    environment: { capabilities: { voiceTranscription: true, cloudVoiceTranscription: false } },
  },
}));
const preparedConnection = vi.hoisted(() => ({
  environmentId: "environment",
  label: "environment",
}));
vi.mock(import("../../state/session"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentScope: () => true,
  usePreparedConnection: ((environmentId: string | null) =>
    environmentId === preparedConnection.environmentId
      ? Option.some(preparedConnection)
      : Option.none()) as never,
}));
vi.mock(import("../../state/environments"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironment: ((environmentId: string | null) =>
    environmentId === environment.environmentId ? environment : null) as never,
}));
vi.mock(import("../../state/presentation"), async (importOriginal) => {
  const actual = await importOriginal();
  const { Atom } = await import("effect/reactivity");
  const envPresentation = Atom.make({
    entry: { target: { label: environment.environmentId } },
    serverConfig: environment.serverConfig,
  });
  const emptyPresentation = Atom.make(null);
  return {
    ...actual,
    environmentPresentations: {
      ...actual.environmentPresentations,
      presentationAtom: ((environmentId: string) =>
        environmentId === environment.environmentId
          ? envPresentation
          : emptyPresentation) as typeof actual.environmentPresentations.presentationAtom,
    },
  };
});
vi.mock(import("../../speech/runEnvironmentSpeech"), () => ({
  runEnvironmentSpeech: Effect.runPromise as never,
}));
vi.mock(import("@t3tools/client-runtime/voice-input"), async (importOriginal) => ({
  ...(await importOriginal()),
  getEnvironmentSpeechStatus: (() =>
    Effect.succeed({
      supported: true,
      state: "ready",
      modelId: "test-model",
      model: "Test",
      size: 1,
      supportsStreaming: false,
      supportsTranslation: false,
      acceleration: "auto",
      benchmarkTier: "accelerated",
      modelUnloadTimeout: "min_15",
      gpuDevices: [],
    })) as never,
}));
vi.mock(import("../../speech/browserVoiceInput"), () => ({
  createAppleSpeechVoiceInputPlatform: vi.fn() as never,
  createBrowserVoiceInputPlatform: (() => ({
    recorder: {
      uri: "blob:recording",
      prepareToRecordAsync: async () => {},
      record() {},
      stop: async () => {},
    },
    transcriber: {
      prepare: async () => ({
        locale: "en",
        transcribe: async () => {
          mocks.transcribeCalls += 1;
          return mocks.transcript ?? "dictated comment";
        },
      }),
    },
    cancelRecording() {},
    deleteRecording() {},
  })) as never,
}));
vi.mock(import("./AssistantCitationSource"), async (importOriginal) => ({
  ...(await importOriginal()),
  observeAssistantCitationCommentSource: mocks.observeSource,
}));
vi.mock(import("@tanstack/react-router"), async (importOriginal) => ({
  ...(await importOriginal()),
  useNavigate: () => vi.fn(),
  Link: (({ children }: { children: ReactNode }) => <a>{children}</a>) as never,
}));

import { AssistantCitationChip } from "./AssistantCitationChip";
import { AssistantCitationHoverBubble } from "./AssistantCitationHoverBubble";

const citation = {
  version: 1 as const,
  environmentId: EnvironmentId.make("environment"),
  threadId: ThreadId.make("thread"),
  messageId: MessageId.make("source"),
  text: "hello",
  start: 0,
  end: 5,
  prefix: "",
  suffix: "",
};

// The mocked source observer is shared, so every test starts by resetting it.
function setup() {
  mocks.observeSource.mockReset().mockReturnValue(mocks.dispose);
  mocks.dispose.mockClear();
  mocks.transcript = null;
  const source = document.createElement("p");
  source.textContent = "hello";
  document.body.append(source);
  const range = document.createRange();
  range.selectNodeContents(source);
  const sourceAnchor = { source, range, viewport: document.body } as AssistantCitationSourceAnchor;
  return { sourceAnchor, [Symbol.dispose]: () => source.remove() };
}

function mount(
  sourceAnchor: AssistantCitationSourceAnchor | undefined,
  onSave: () => boolean,
  chipCitation: AssistantCitation = citation,
) {
  function Composer() {
    const [open, setOpen] = useState(true);
    return (
      <AssistantCitationChip
        citation={chipCitation}
        commentEditor={{ open, sourceAnchor, onOpenChange: setOpen, onSave }}
      />
    );
  }
  return render(
    <>
      <Composer />
      <button type="button">Outside</button>
    </>,
  );
}

const textarea = () =>
  document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Comment on selected text"]');

async function typeComment(value: string) {
  const input = textarea()!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      input,
      value,
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function removeSource() {
  const { onUnavailable } = mocks.observeSource.mock.lastCall![0];
  await act(async () => onUnavailable());
}

async function clickButton(label: string) {
  const button = [...document.querySelectorAll("button")].find(
    (element) => element.textContent?.trim() === label,
  );
  expect(button, `button ${label}`).toBeDefined();
  await act(async () => button!.click());
}

describe("citation comment source disappearance", () => {
  it("keeps a draft open and unsaved when the cited row unmounts mid-typing", async () => {
    using source = setup();
    const onSave = vi.fn(() => true);
    await using _screen = await mount(source.sourceAnchor, onSave);
    await typeComment("if it's a good bug rep");
    await removeSource();

    expect(onSave).not.toHaveBeenCalled();
    expect(textarea()?.value).toBe("if it's a good bug rep");

    await typeComment("if it's a good bug report");
    await clickButton("Save");
    expect(onSave).toHaveBeenCalledExactlyOnceWith("if it's a good bug report");
  });
});

describe("citation comment Enter shortcuts", () => {
  it("does not save on Alt+Enter or Ctrl+Alt+Enter", async () => {
    using source = setup();
    const onSave = vi.fn(() => true);
    await using _screen = await mount(source.sourceAnchor, onSave);
    await typeComment("draft");

    const press = (init: KeyboardEventInit) =>
      act(async () => {
        textarea()!.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init }),
        );
      });
    await press({ altKey: true });
    await press({ altKey: true, ctrlKey: true });
    expect(onSave).not.toHaveBeenCalled();

    await press({});
    expect(onSave).toHaveBeenCalledExactlyOnceWith("draft");
  });
});

describe("citation comment discard confirmation", () => {
  const pressEscape = (target: Element) =>
    act(async () => {
      target.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });

  it("asks before Escape or Cancel discards a typed comment", async () => {
    using source = setup();
    const onSave = vi.fn(() => true);
    await using _screen = await mount(source.sourceAnchor, onSave);
    await typeComment("Check the second source");
    textarea()!.focus();
    textarea()!.setSelectionRange(2, 8);

    await pressEscape(textarea()!);
    expect(textarea()?.value).toBe("Check the second source");
    expect(document.activeElement?.textContent).toBe("Keep editing");

    await pressEscape(document.activeElement!);
    expect(document.activeElement).toBe(textarea());
    expect([textarea()!.selectionStart, textarea()!.selectionEnd]).toEqual([2, 8]);

    await clickButton("Cancel");
    await clickButton("Keep editing");
    expect(document.activeElement).toBe(textarea());

    await clickButton("Cancel");
    await clickButton("Discard");
    expect(textarea()).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe("citation comment voice persistence across thread switches", () => {
  const composerActions = {
    environmentId: EnvironmentId.make("environment"),
    expandImage: () => {},
    expandVideo: () => {},
    openFile: () => {},
    openMention: () => {},
    openPullRequest: () => {},
  };

  function deferTranscript() {
    let resolve = (_text: string) => {};
    const promise = new Promise<string>((next) => {
      resolve = next;
    });
    mocks.transcript = promise;
    return async (text: string) => {
      await act(async () => {
        resolve(text);
        await promise;
      });
    };
  }

  async function startDictation() {
    const start = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Start voice input"]',
    );
    expect(start).not.toBeNull();
    await act(async () => start!.click());
    await vi.waitFor(() =>
      expect(document.querySelector('button[aria-label="Stop voice input"]')).not.toBeNull(),
    );
  }

  async function stopDictation() {
    const finish = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Stop voice input"]',
    );
    expect(finish).not.toBeNull();
    await act(async () => finish!.click());
  }

  function CitationVoiceHarness({
    activeThread,
    hidden = false,
    storedPrompts,
    editorRef,
  }: {
    activeThread: string;
    hidden?: boolean;
    storedPrompts: Record<string, string>;
    editorRef: React.RefObject<ComposerPromptEditorHandle | null>;
  }) {
    const [prompts, setPrompts] = useState(storedPrompts);
    const updatePrompt = (key: string, nextPrompt: string) => {
      storedPrompts[key] = nextPrompt;
      setPrompts((current) => ({ ...current, [key]: nextPrompt }));
    };
    return (
      <>
        <GlobalVoiceInputIndicator />
        <div role="dialog">
          <button type="button">Outside</button>
        </div>
        <HiddenThreadContext value={hidden}>
          <ComposerContextActionsContext value={composerActions}>
            <ComposerPromptEditorTiptap
              draftKey={activeThread}
              editorRef={editorRef}
              value={prompts[activeThread] ?? ""}
              cursor={0}
              contextRecords={new Map()}
              skills={[]}
              disabled={false}
              placeholder=""
              onChange={(next) => updatePrompt(activeThread, next)}
              onCitationDraftSave={(replacedValue, savedValue, savedDraftKey) => {
                if (storedPrompts[savedDraftKey] === replacedValue) {
                  updatePrompt(savedDraftKey, savedValue);
                }
              }}
              citationVoiceDraft={{
                label: "Thread A",
                readPrompt: () => storedPrompts[activeThread] ?? null,
                commitPrompt: (nextPrompt) => updatePrompt(activeThread, nextPrompt),
                open: () => {},
              }}
              onPaste={() => {}}
            />
          </ComposerContextActionsContext>
        </HiddenThreadContext>
      </>
    );
  }

  it("preserves an in-flight citation comment transcript on thread A after switching to thread B", async () => {
    using source = setup();
    chooseAudioDestination({
      kind: "environment",
      environmentId: EnvironmentId.make("environment"),
    });
    const finishTranscript = deferTranscript();
    const storedPrompts: Record<string, string> = {
      "thread-a": `See ${serializeAssistantCitation(citation)} `,
      "thread-b": "Thread B draft",
    };
    const editorRef = createRef<ComposerPromptEditorHandle>();

    await using screen = await render(
      <CitationVoiceHarness
        activeThread="thread-a"
        storedPrompts={storedPrompts}
        editorRef={editorRef}
      />,
    );
    await act(async () =>
      editorRef.current?.requestCitationComment({
        previousValue: "See ",
        value: storedPrompts["thread-a"]!,
        citationStart: "See ".length,
        sourceAnchor: source.sourceAnchor,
        insertedSpaces: { before: false, after: true },
      }),
    );
    await typeComment("Prefix");
    await startDictation();
    await stopDictation();

    // Switch to thread B while transcription is still pending.
    await screen.rerender(
      <CitationVoiceHarness
        activeThread="thread-b"
        storedPrompts={storedPrompts}
        editorRef={editorRef}
      />,
    );
    expect(textarea()).toBeNull();
    await vi.waitFor(() => expect(document.body.textContent).toContain("Thread A"));

    await finishTranscript("dictated comment");
    await vi.waitFor(() =>
      expect(storedPrompts["thread-a"]).toBe(
        `See ${serializeAssistantCitation(withAssistantCitationComment(citation, "Prefix dictated comment"))} `,
      ),
    );
    expect(storedPrompts["thread-b"]).toBe("Thread B draft");
  });

  it("saves typed text and keeps transcribing when a KeepAlive thread hides, while Cancel and Escape discard dictation", async () => {
    using source = setup();
    chooseAudioDestination({
      kind: "environment",
      environmentId: EnvironmentId.make("environment"),
    });
    const finishFirst = deferTranscript();
    const storedPrompts: Record<string, string> = {
      "thread-keepalive": `See ${serializeAssistantCitation(citation)} `,
    };
    const editorRef = createRef<ComposerPromptEditorHandle>();
    const expectedSaved = `See ${serializeAssistantCitation(withAssistantCitationComment(citation, "Prefix saved in background"))} `;

    await using screen = await render(
      <CitationVoiceHarness
        activeThread="thread-keepalive"
        hidden={false}
        storedPrompts={storedPrompts}
        editorRef={editorRef}
      />,
    );
    await act(async () =>
      editorRef.current?.requestCitationComment({
        previousValue: "See ",
        value: storedPrompts["thread-keepalive"]!,
        citationStart: "See ".length,
        sourceAnchor: source.sourceAnchor,
        insertedSpaces: { before: false, after: true },
      }),
    );
    await typeComment("Prefix");
    await startDictation();
    await stopDictation();

    await screen.rerender(
      <CitationVoiceHarness
        activeThread="thread-keepalive"
        hidden
        storedPrompts={storedPrompts}
        editorRef={editorRef}
      />,
    );
    expect(textarea()).toBeNull();
    await finishFirst("saved in background");
    await vi.waitFor(() => expect(storedPrompts["thread-keepalive"]).toBe(expectedSaved));

    // Clicking Cancel while transcribing cancels instead of committing in the background.
    const finishCancelled = deferTranscript();
    await screen.rerender(
      <CitationVoiceHarness
        activeThread="thread-keepalive"
        hidden={false}
        storedPrompts={storedPrompts}
        editorRef={editorRef}
      />,
    );
    const editTrigger = document.querySelector<HTMLButtonElement>(
      'button[data-citation-comment-trigger="true"]',
    )!;
    await act(async () => editTrigger.click());
    expect(textarea()?.value).toBe("Prefix saved in background");
    await startDictation();
    await stopDictation();
    await clickButton("Cancel");
    expect(textarea()).toBeNull();
    await finishCancelled("must not be written");
    expect(storedPrompts["thread-keepalive"]).toBe(expectedSaved);

    // Pressing Escape on the popover after focus leaves the textarea also cancels dictation.
    const finishEscaped = deferTranscript();
    await act(async () => editTrigger.click());
    await startDictation();
    const outsideButton = [...document.querySelectorAll("button")].find(
      (element) => element.textContent?.trim() === "Outside",
    )!;
    await act(async () => {
      outsideButton.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      outsideButton.focus();
    });
    await act(async () => {
      outsideButton.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    expect(textarea()).toBeNull();
    await finishEscaped("must not be written after escape");
    expect(storedPrompts["thread-keepalive"]).toBe(expectedSaved);
  });
});

describe("draft citation source hover feedback", () => {
  function rectCenterForSubstring(source: HTMLElement, needle: string) {
    const node = source.firstChild!;
    const full = node.textContent ?? "";
    const start = full.indexOf(needle);
    expect(start).toBeGreaterThanOrEqual(0);
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, start + needle.length);
    const rect = range.getClientRects().item(0) ?? range.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }

  function HoverHarness({
    citations,
    onEditCalled,
  }: {
    citations: ReadonlyArray<AssistantCitation>;
    onEditCalled?: (
      citation: AssistantCitation,
      anchor: AssistantCitationSourceAnchor | undefined,
    ) => void;
  }) {
    const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
    const [openIndex, setOpenIndex] = useState<number | null>(null);
    const [openAnchor, setOpenAnchor] = useState<AssistantCitationSourceAnchor | undefined>(
      undefined,
    );
    return (
      <div>
        <div ref={setViewport} data-assistant-citation-viewport="true">
          <p
            data-assistant-citation-source={citation.messageId}
            data-assistant-citation-environment={citation.environmentId}
            data-assistant-citation-thread={citation.threadId}
          >
            La cle de reprise utilise le vrai chemin du home Claude.
          </p>
          <AssistantCitationHoverBubble viewport={viewport} />
        </div>
        <div>
          {citations.map((item, index) => (
            <AssistantCitationChip
              key={`${item.start}-${item.end}-${item.text}`}
              citation={item}
              commentEditor={{
                open: openIndex === index,
                sourceAnchor: openIndex === index ? openAnchor : undefined,
                onOpenChange: (open, anchor) => {
                  setOpenIndex(open ? index : null);
                  setOpenAnchor(open ? anchor : undefined);
                  if (open) onEditCalled?.(item, anchor);
                },
                onSave: () => true,
              }}
            />
          ))}
        </div>
      </div>
    );
  }

  it("highlights the chip immediately without a bubble for a comment-less citation, and opens a stacked bubble for overlapping commented citations", async () => {
    mocks.observeSource.mockReset().mockReturnValue(mocks.dispose);
    using _timers = fakeTimers();

    const fullText = "La cle de reprise utilise le vrai chemin du home Claude.";
    const makeCite = (needle: string, comment?: string): AssistantCitation => {
      const start = fullText.indexOf(needle);
      return {
        ...citation,
        text: needle,
        start,
        end: start + needle.length,
        prefix: fullText.slice(Math.max(0, start - 8), start),
        suffix: fullText.slice(start + needle.length, start + needle.length + 8),
        ...(comment ? { comment } : {}),
      };
    };

    const sentenceCite = makeCite(
      "La cle de reprise utilise le vrai chemin",
      "Comment on the full sentence",
    );
    const wordCite = makeCite("reprise", "Comment on reprise only");
    const plainCite = makeCite("home Claude");
    const editCalls: Array<{
      citation: AssistantCitation;
      anchor: AssistantCitationSourceAnchor | undefined;
    }> = [];

    await using screen = await render(
      <HoverHarness
        citations={[sentenceCite, wordCite, plainCite]}
        onEditCalled={(item, anchor) => editCalls.push({ citation: item, anchor })}
      />,
    );

    const source = screen.container.querySelector<HTMLElement>("[data-assistant-citation-source]")!;
    const chips = () => [
      ...screen.container.querySelectorAll<HTMLElement>('[data-assistant-citation-chip="true"]'),
    ];
    const bubble = () => document.querySelector<HTMLElement>('[data-citation-hover-bubble="true"]');

    // 1. Hovering a citation without a comment lights up its chip immediately and never opens a bubble.
    const plainPt = rectCenterForSubstring(source, "home Claude");
    await act(async () => {
      source.dispatchEvent(
        new PointerEvent("pointermove", { bubbles: true, clientX: plainPt.x, clientY: plainPt.y }),
      );
    });
    expect(chips()[2]?.dataset.citationSourceHovered).toBe("true");
    expect(chips()[0]?.dataset.citationSourceHovered).toBeUndefined();
    expect(chips()[1]?.dataset.citationSourceHovered).toBeUndefined();
    await act(async () => {
      vi.advanceTimersByTime(320);
    });
    expect(bubble()).toBeNull();

    // 2. Hovering "reprise" (nested inside the sentence) highlights BOTH chips immediately
    // and stacks the shortest citation first in the bubble after the 120ms delay.
    const wordPt = rectCenterForSubstring(source, "reprise");
    await act(async () => {
      source.dispatchEvent(
        new PointerEvent("pointermove", { bubbles: true, clientX: wordPt.x, clientY: wordPt.y }),
      );
    });
    expect(chips()[0]?.dataset.citationSourceHovered).toBe("true");
    expect(chips()[1]?.dataset.citationSourceHovered).toBe("true");
    expect(chips()[2]?.dataset.citationSourceHovered).toBeUndefined();
    expect(bubble()).toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(110);
    });
    expect(bubble()).toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(20);
    });
    expect(bubble()).not.toBeNull();
    const bubbleText = bubble()!.textContent ?? "";
    expect(bubbleText).toContain("reprise");
    expect(bubbleText).toContain("La cle de reprise utilise le vrai chemin");
    expect(bubbleText.split("Comment on reprise only")).toHaveLength(2);
    expect(bubbleText.split("Comment on the full sentence")).toHaveLength(2);
    expect(bubbleText.indexOf("Comment on reprise only")).toBeGreaterThanOrEqual(0);
    expect(bubbleText.indexOf("Comment on the full sentence")).toBeGreaterThan(
      bubbleText.indexOf("Comment on reprise only"),
    );

    // 3. Moving onto "vrai chemin" (sentence only) drops the word chip highlight and updates the bubble after the switch grace.
    const sentenceOnlyPt = rectCenterForSubstring(source, "vrai chemin");
    await act(async () => {
      source.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          clientX: sentenceOnlyPt.x,
          clientY: sentenceOnlyPt.y,
        }),
      );
    });
    expect(chips()[0]?.dataset.citationSourceHovered).toBe("true");
    expect(chips()[1]?.dataset.citationSourceHovered).toBeUndefined();
    // During the 160ms switch grace, the bubble stays stable so crossing an enclosing line into the bubble does not drop it.
    expect(bubble()?.textContent).toContain("Comment on reprise only");
    await act(async () => {
      vi.advanceTimersByTime(170);
    });
    const updatedText = bubble()?.textContent ?? "";
    expect(updatedText).toContain("Comment on the full sentence");
    expect(updatedText).not.toContain("Comment on reprise only");

    // 4. Scrolling an unrelated container keeps the bubble open; pressing down inside the bubble keeps it open; scrolling an inner element inside the source closes it.
    const unrelatedScrollBox = document.createElement("div");
    unrelatedScrollBox.textContent = "composer selection";
    document.body.append(unrelatedScrollBox);
    await act(async () => {
      unrelatedScrollBox.dispatchEvent(new Event("scroll"));
    });
    expect(bubble()).not.toBeNull();

    // Dragging/nudging with buttons pressed inside the bubble must not dismiss it before click.
    const editBtn = bubble()!.querySelector<HTMLButtonElement>("button")!;
    await act(async () => {
      editBtn.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, buttons: 1 }));
    });
    expect(bubble()).not.toBeNull();

    // 5. Clicking Edit in the bubble dismisses it and opens the comment editor with a fresh source anchor.
    await act(async () => editBtn.click());
    expect(bubble()).toBeNull();
    expect(editCalls).toHaveLength(1);
    expect(editCalls[0]?.citation.text).toBe(sentenceCite.text);
    expect(editCalls[0]?.anchor?.source).toBe(source);
    expect(textarea()?.value).toBe("Comment on the full sentence");

    // Close editor, then verify: selection outside sources still allows hover; viewport and inner-source scroll clear hover; window blur cancels pending timer.
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    const externalRange = document.createRange();
    externalRange.selectNodeContents(unrelatedScrollBox);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(externalRange);
    await act(async () => {
      source.dispatchEvent(
        new PointerEvent("pointermove", { bubbles: true, clientX: plainPt.x, clientY: plainPt.y }),
      );
    });
    expect(chips()[2]?.dataset.citationSourceHovered).toBe("true");
    window.getSelection()?.removeAllRanges();
    unrelatedScrollBox.remove();

    const viewport = screen.container.querySelector<HTMLElement>(
      "[data-assistant-citation-viewport]",
    )!;
    await act(async () => {
      viewport.dispatchEvent(new Event("scroll"));
    });
    expect(chips()[2]?.dataset.citationSourceHovered).toBeUndefined();

    const innerScrollBox = document.createElement("pre");
    source.append(innerScrollBox);
    await act(async () => {
      source.dispatchEvent(
        new PointerEvent("pointermove", { bubbles: true, clientX: plainPt.x, clientY: plainPt.y }),
      );
    });
    expect(chips()[2]?.dataset.citationSourceHovered).toBe("true");
    await act(async () => {
      innerScrollBox.dispatchEvent(new Event("scroll"));
    });
    expect(chips()[2]?.dataset.citationSourceHovered).toBeUndefined();
    innerScrollBox.remove();

    await act(async () => {
      source.dispatchEvent(
        new PointerEvent("pointermove", { bubbles: true, clientX: wordPt.x, clientY: wordPt.y }),
      );
    });
    await act(async () => {
      window.dispatchEvent(new Event("blur"));
      vi.advanceTimersByTime(300);
    });
    expect(bubble()).toBeNull();
    expect(chips()[0]?.dataset.citationSourceHovered).toBeUndefined();

    // 6. Pruning one stacked citation while the pointer is inside the bubble keeps the remaining item open.
    await act(async () => {
      source.dispatchEvent(
        new PointerEvent("pointermove", { bubbles: true, clientX: wordPt.x, clientY: wordPt.y }),
      );
      vi.advanceTimersByTime(130);
    });
    expect(bubble()).not.toBeNull();
    await act(async () => {
      bubble()!.dispatchEvent(new PointerEvent("pointerenter", { bubbles: false }));
    });
    await screen.rerender(
      <HoverHarness
        citations={[sentenceCite, plainCite]}
        onEditCalled={(item, anchor) => editCalls.push({ citation: item, anchor })}
      />,
    );
    await act(async () => {
      vi.advanceTimersByTime(250);
    });
    expect(bubble()).not.toBeNull();
    expect(bubble()?.textContent).toContain("Comment on the full sentence");
  });

  it("highlights sent citations, previews comments or reply excerpts, coexists with drafts, and jumps to the reply", async () => {
    mocks.observeSource.mockReset().mockReturnValue(mocks.dispose);
    using _timers = fakeTimers();

    const fullText = "La cle de reprise utilise le vrai chemin du home Claude.";
    const makeCite = (needle: string, comment?: string): AssistantCitation => {
      const start = fullText.indexOf(needle);
      return {
        ...citation,
        text: needle,
        start,
        end: start + needle.length,
        prefix: fullText.slice(Math.max(0, start - 8), start),
        suffix: fullText.slice(start + needle.length, start + needle.length + 8),
        ...(comment ? { comment } : {}),
      };
    };

    const commentedSent: SentCitationRecord = {
      key: "user-1:0",
      citation: makeCite("reprise", "Saved note on reprise"),
      userMessageId: MessageId.make("user-1"),
      userRowId: "row:user-1",
      userRowIndex: 2,
      userCreatedAt: "2026-12-18T09:15:00.000Z",
      replyExcerpt: "Follow-up reply text",
    };
    const excerptOnlySent: SentCitationRecord = {
      key: "user-2:0",
      citation: makeCite("home Claude"),
      userMessageId: MessageId.make("user-2"),
      userRowId: "row:user-2",
      userRowIndex: 4,
      userCreatedAt: "2026-12-18T09:20:00.000Z",
      replyExcerpt: "Where does this path come from?",
    };
    const draftOnSameWord = makeCite("reprise", "Draft follow-up on reprise");
    const jumpedRecords: SentCitationRecord[] = [];

    function SentAndDraftHarness({
      showSource,
      drafts,
    }: {
      showSource: boolean;
      drafts: ReadonlyArray<AssistantCitation>;
    }) {
      const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
      useEffect(() => {
        if (!viewport) return;
        const bySource = new Map<MessageId, ReadonlyArray<SentCitationRecord>>([
          [citation.messageId, [commentedSent, excerptOnlySent]],
        ]);
        syncSentCitationHighlights(
          viewport,
          { environmentId: citation.environmentId, threadId: citation.threadId },
          bySource,
          (record) => jumpedRecords.push(record),
        );
        return () => unregisterSentCitationHighlights(viewport);
      }, [viewport]);

      return (
        <div>
          <div ref={setViewport} data-assistant-citation-viewport="true">
            {showSource ? (
              <p
                data-assistant-citation-source={citation.messageId}
                data-assistant-citation-environment={citation.environmentId}
                data-assistant-citation-thread={citation.threadId}
              >
                {fullText}
              </p>
            ) : null}
            <AssistantCitationHoverBubble viewport={viewport} />
          </div>
          <div>
            {drafts.map((item) => (
              <AssistantCitationChip
                key={`${item.start}-${item.end}-${item.text}`}
                citation={item}
                commentEditor={{
                  open: false,
                  onOpenChange: () => {},
                  onSave: () => true,
                }}
              />
            ))}
          </div>
        </div>
      );
    }

    await using screen = await render(<SentAndDraftHarness showSource={false} drafts={[]} />);

    // 1. Mounting the source later (e.g. expanding a collapsed plan) paints sent highlights via MutationObserver.
    await screen.rerender(<SentAndDraftHarness showSource={true} drafts={[draftOnSameWord]} />);
    await act(async () => {
      vi.advanceTimersByTime(32);
    });

    const source = document.querySelector<HTMLElement>(
      `[data-assistant-citation-source="${citation.messageId}"]`,
    )!;
    expect(source.hasAttribute("data-citation-sent-highlights")).toBe(true);
    expect(source.hasAttribute("data-citation-draft-highlights")).toBe(true);
    expect(CSS.highlights?.get("t3-assistant-citation-sent")?.priority).toBe(-6);
    expect(CSS.highlights?.get("t3-assistant-citation-draft")?.priority).toBe(-4);

    const bubble = () => document.querySelector<HTMLElement>('[data-citation-hover-bubble="true"]');

    // 2. Hovering an uncommented sent passage previews the user reply excerpt and Jump to reply.
    const homePt = rectCenterForSubstring(source, "home Claude");
    await act(async () => {
      source.dispatchEvent(
        new PointerEvent("pointermove", { bubbles: true, clientX: homePt.x, clientY: homePt.y }),
      );
      vi.advanceTimersByTime(130);
    });
    expect(CSS.highlights?.get("t3-assistant-citation-sent-hover")?.priority).toBe(-5);
    expect(bubble()?.textContent).toContain("Where does this path come from?");
    expect(bubble()?.textContent).toContain("Jump to reply");

    // 3. Clicking Jump to reply closes the bubble and invokes the jump callback with the matching record.
    const jumpBtn = bubble()!.querySelector<HTMLButtonElement>("button")!;
    await act(async () => {
      jumpBtn.click();
    });
    expect(bubble()).toBeNull();
    expect(jumpedRecords).toEqual([excerptOnlySent]);

    // 4. Hovering a passage with BOTH a draft and a sent citation lists Draft first, then sent.
    const reprisePt = rectCenterForSubstring(source, "reprise");
    await act(async () => {
      source.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          clientX: reprisePt.x,
          clientY: reprisePt.y,
        }),
      );
      vi.advanceTimersByTime(130);
    });
    const mixedText = bubble()?.textContent ?? "";
    expect(mixedText).toContain("Draft");
    expect(mixedText).toContain("Draft follow-up on reprise");
    expect(mixedText).toContain("Saved note on reprise");
    expect(mixedText.indexOf("Draft follow-up on reprise")).toBeLessThan(
      mixedText.indexOf("Saved note on reprise"),
    );
  });
});

describe("AssistantSelectionToolbar shift-to-cite", () => {
  function selectSubstring(root: HTMLElement, needle: string) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const value = node.nodeValue ?? "";
      const index = value.indexOf(needle);
      if (index === -1) continue;
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + needle.length);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);
      return range;
    }
    throw new Error(`Substring not found: ${needle}`);
  }

  function SelectionHarness({
    onCite,
  }: {
    onCite: (citation: AssistantCitation, anchor: AssistantCitationSourceAnchor) => boolean;
  }) {
    const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
    return (
      <div
        ref={setViewport}
        data-assistant-selection-viewport="true"
        style={{ width: 640, height: 240, overflow: "auto", padding: "64px 16px 16px" }}
      >
        <p
          data-assistant-citation-source={citation.messageId}
          data-assistant-citation-environment={citation.environmentId}
          data-assistant-citation-thread={citation.threadId}
        >
          <span>alpha</span> middle filler words here <code>inlineToken</code> and{" "}
          <span>omega</span>.
        </p>
        <p data-non-citable-row="true">User message first second third.</p>
        <AssistantSelectionToolbar
          viewport={viewport}
          isWorking={false}
          threadRef={{ environmentId: citation.environmentId, threadId: citation.threadId }}
          onCite={onCite}
        />
      </div>
    );
  }

  it("keeps plain double-click native and cites immediately when Shift is held during selection", async () => {
    using _timers = fakeTimers();
    const cited: string[] = [];
    const onCite = vi.fn((item: AssistantCitation) => {
      cited.push(item.text);
      return true;
    });

    await using screen = await render(<SelectionHarness onCite={onCite} />);
    const source = screen.container.querySelector<HTMLElement>("[data-assistant-citation-source]")!;
    const [alphaEl, omegaEl] = [...source.querySelectorAll<HTMLElement>("span")];
    const codeEl = source.querySelector<HTMLElement>("code")!;
    const userRow = screen.container.querySelector<HTMLElement>("[data-non-citable-row]")!;
    const citeToolbarBtn = () =>
      document.querySelector<HTMLButtonElement>('[data-assistant-cite-action="enabled"]');

    // 1. Plain double-click without Shift keeps native selection and shows the toolbar.
    await userEvent.dblClick(alphaEl!);
    await act(async () => {
      vi.advanceTimersByTime(32);
    });
    expect(cited).toEqual([]);
    expect(window.getSelection()?.toString().trim()).toBe("alpha");
    expect(citeToolbarBtn()).not.toBeNull();

    // 2. Shift+double-click on another word replaces the prior visible selection instead of extending it.
    await userEvent.dblClick(omegaEl!, { modifiers: ["Shift"] });
    await act(async () => {
      vi.advanceTimersByTime(32);
    });
    expect(cited).toEqual(["omega"]);
    expect(window.getSelection()?.isCollapsed).toBe(true);
    expect(citeToolbarBtn()).toBeNull();

    // 3. Shift+double-click inside inline code cites the token at once.
    await userEvent.dblClick(codeEl, { modifiers: ["Shift"] });
    await act(async () => {
      vi.advanceTimersByTime(32);
    });
    expect(cited).toEqual(["omega", "inlineToken"]);

    // 4. Plain drag + holding Shift on release cites immediately.
    const omegaRect = omegaEl!.getBoundingClientRect();
    await act(async () => {
      source.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          button: 0,
          isPrimary: true,
          clientX: omegaRect.left + 1,
          clientY: omegaRect.top + 4,
        }),
      );
      source.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 0,
          detail: 1,
          clientX: omegaRect.left + 1,
          clientY: omegaRect.top + 4,
        }),
      );
      document.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, key: "Shift", shiftKey: true }),
      );
      selectSubstring(source, "middle filler");
      window.dispatchEvent(
        new PointerEvent("pointerup", {
          bubbles: true,
          button: 0,
          isPrimary: true,
          clientX: omegaRect.right - 1,
          clientY: omegaRect.top + 4,
        }),
      );
      window.dispatchEvent(
        new MouseEvent("mouseup", {
          bubbles: true,
          button: 0,
          detail: 1,
          shiftKey: true,
          clientX: omegaRect.right - 1,
          clientY: omegaRect.top + 4,
        }),
      );
      vi.advanceTimersByTime(32);
    });
    expect(cited).toEqual(["omega", "inlineToken", "middle filler"]);

    // 5. Stationary Shift+click after selecting alpha preserves native range extension + toolbar
    // without auto-citing, and keeps the toolbar clear of the pointer so a slower Shift+double-click
    // still lands on the word instead of hitting the Cite button.
    await userEvent.dblClick(alphaEl!);
    await act(async () => {
      vi.advanceTimersByTime(32);
    });
    await userEvent.click(omegaEl!, { modifiers: ["Shift"] });
    await act(async () => {
      vi.advanceTimersByTime(32);
    });
    expect(cited).toEqual(["omega", "inlineToken", "middle filler"]);
    expect(window.getSelection()?.toString()).toContain("alpha");
    expect(citeToolbarBtn()).not.toBeNull();
    const toolbar = document.querySelector<HTMLElement>('[role="toolbar"]')!;
    const toolbarTop = Number.parseFloat(toolbar.style.top);
    expect(toolbarTop + toolbar.offsetHeight).toBeLessThanOrEqual(omegaRect.top);

    // 5b. Stationary Shift+click with an empty selection (rangeCount === 0) does not throw or cite.
    window.getSelection()!.removeAllRanges();
    await act(async () => {
      source.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          button: 0,
          isPrimary: true,
          shiftKey: true,
          clientX: 0,
          clientY: 0,
        }),
      );
      source.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 0,
          detail: 1,
          shiftKey: true,
          clientX: 0,
          clientY: 0,
        }),
      );
      window.getSelection()!.removeAllRanges();
      window.dispatchEvent(
        new PointerEvent("pointerup", {
          bubbles: true,
          button: 0,
          isPrimary: true,
          shiftKey: true,
          clientX: 0,
          clientY: 0,
        }),
      );
      window.dispatchEvent(
        new MouseEvent("mouseup", {
          bubbles: true,
          button: 0,
          detail: 1,
          shiftKey: true,
          clientX: 0,
          clientY: 0,
        }),
      );
      vi.advanceTimersByTime(32);
    });
    expect(cited).toEqual(["omega", "inlineToken", "middle filler"]);

    // 5c. Shift+mousedown with only a collapsed caret followed by a drag (>= 3px) cites immediately
    // even if Shift lifts before mouseup (guards the !isCollapsed distinction).
    window.getSelection()!.collapse(alphaEl!.firstChild!, 0);
    await act(async () => {
      source.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          button: 0,
          isPrimary: true,
          shiftKey: true,
          clientX: omegaRect.left + 1,
          clientY: omegaRect.top + 4,
        }),
      );
      source.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 0,
          detail: 1,
          shiftKey: true,
          clientX: omegaRect.left + 1,
          clientY: omegaRect.top + 4,
        }),
      );
      selectSubstring(source, "words here");
      window.dispatchEvent(
        new PointerEvent("pointerup", {
          bubbles: true,
          button: 0,
          isPrimary: true,
          clientX: omegaRect.right + 10,
          clientY: omegaRect.top + 4,
        }),
      );
      window.dispatchEvent(
        new MouseEvent("mouseup", {
          bubbles: true,
          button: 0,
          detail: 1,
          shiftKey: false,
          clientX: omegaRect.right + 10,
          clientY: omegaRect.top + 4,
        }),
      );
      vi.advanceTimersByTime(32);
    });
    expect(cited).toEqual(["omega", "inlineToken", "middle filler", "words here"]);

    // 5d. With an existing visible selection, Shift+drag keeps native refinement + toolbar without auto-citing.
    await userEvent.dblClick(alphaEl!);
    await act(async () => {
      vi.advanceTimersByTime(32);
    });
    await act(async () => {
      source.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          button: 0,
          isPrimary: true,
          shiftKey: true,
          clientX: omegaRect.left + 1,
          clientY: omegaRect.top + 4,
        }),
      );
      source.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 0,
          detail: 1,
          shiftKey: true,
          clientX: omegaRect.left + 1,
          clientY: omegaRect.top + 4,
        }),
      );
      // Existing visible selection stays intact for native extension.
      expect(window.getSelection()?.isCollapsed).toBe(false);
      window.getSelection()!.setBaseAndExtent(alphaEl!.firstChild!, 0, omegaEl!.firstChild!, 5);
      window.dispatchEvent(
        new PointerEvent("pointerup", {
          bubbles: true,
          button: 0,
          isPrimary: true,
          shiftKey: true,
          clientX: omegaRect.right + 10,
          clientY: omegaRect.top + 4,
        }),
      );
      window.dispatchEvent(
        new MouseEvent("mouseup", {
          bubbles: true,
          button: 0,
          detail: 1,
          shiftKey: true,
          clientX: omegaRect.right + 10,
          clientY: omegaRect.top + 4,
        }),
      );
      vi.advanceTimersByTime(32);
    });
    expect(cited).toEqual(["omega", "inlineToken", "middle filler", "words here"]);
    expect(window.getSelection()?.toString()).toContain("alpha");
    expect(window.getSelection()?.toString()).toContain("omega");
    expect(citeToolbarBtn()).not.toBeNull();

    // 5e. Plain click on unselected text (collapsed caret) followed by stationary Shift+click extends natively + shows toolbar.
    window.getSelection()!.removeAllRanges();
    await userEvent.click(alphaEl!);
    await userEvent.click(omegaEl!, { modifiers: ["Shift"] });
    await act(async () => {
      vi.advanceTimersByTime(32);
    });
    expect(cited).toEqual(["omega", "inlineToken", "middle filler", "words here"]);
    expect(window.getSelection()?.toString()).toContain("middle filler");
    expect(citeToolbarBtn()).not.toBeNull();
    const caretToolbar = document.querySelector<HTMLElement>('[role="toolbar"]')!;
    expect(
      Number.parseFloat(caretToolbar.style.top) + caretToolbar.offsetHeight,
    ).toBeLessThanOrEqual(omegaRect.top);

    // 6. Shift+mousedown inside a non-citable row leaves an existing collapsed caret intact.
    const userCaret = document.createRange();
    userCaret.setStart(userRow.firstChild!, 0);
    userCaret.collapse(true);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(userCaret);
    await act(async () => {
      userRow.dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, button: 0, detail: 1, shiftKey: true }),
      );
    });
    expect(window.getSelection()!.anchorNode).toBe(userRow.firstChild);
    expect(window.getSelection()!.anchorOffset).toBe(0);

    // 7. Non-Shift keydown (e.g. Shift+ArrowRight) disarms an armed Shift gesture and does not auto-cite.
    await act(async () => {
      source.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          button: 0,
          isPrimary: true,
          shiftKey: true,
          clientX: omegaRect.left + 1,
          clientY: omegaRect.top + 4,
        }),
      );
      source.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 0,
          detail: 1,
          shiftKey: true,
          clientX: omegaRect.left + 1,
          clientY: omegaRect.top + 4,
        }),
      );
      document.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, key: "ArrowRight", shiftKey: true }),
      );
      selectSubstring(source, "alpha");
      window.dispatchEvent(
        new PointerEvent("pointerup", {
          bubbles: true,
          button: 0,
          isPrimary: true,
          clientX: omegaRect.right - 1,
          clientY: omegaRect.top + 4,
        }),
      );
      window.dispatchEvent(
        new MouseEvent("mouseup", {
          bubbles: true,
          button: 0,
          detail: 1,
          clientX: omegaRect.right - 1,
          clientY: omegaRect.top + 4,
        }),
      );
      vi.advanceTimersByTime(32);
    });
    expect(cited).toEqual(["omega", "inlineToken", "middle filler", "words here"]);
    expect(citeToolbarBtn()).not.toBeNull();
  });
});
