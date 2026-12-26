import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import { describe, expect, it } from "vite-plus/test";

import type { ChatMessage } from "../../types";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";
import { deriveSentCitationsBySource } from "./sentCitationsIndex";

const ENV_ID = EnvironmentId.make("env-1");
const THREAD_ID = ThreadId.make("thread-1");
const OTHER_THREAD_ID = ThreadId.make("thread-2");
const THREAD_REF = { environmentId: ENV_ID, threadId: THREAD_ID };

function makeUserRow(
  id: string,
  text: string,
  createdAt = "2026-12-18T09:00:00.000Z",
): MessagesTimelineRow {
  const message: ChatMessage = {
    id: MessageId.make(id),
    role: "user",
    text,
    runId: null,
    createdAt,
    updatedAt: createdAt,
    streaming: false,
  };
  return {
    kind: "message",
    id: `row:${id}`,
    createdAt,
    message,
    showAssistantMeta: false,
    showAssistantCopyButton: false,
    assistantCopyStreaming: false,
  };
}

function makeCitation(overrides: Partial<Parameters<typeof serializeAssistantCitation>[0]> = {}) {
  return {
    version: 1 as const,
    environmentId: ENV_ID,
    threadId: THREAD_ID,
    messageId: MessageId.make("assistant-1"),
    text: "Reads the manifest first",
    start: 10,
    end: 34,
    prefix: "- ",
    suffix: "\n- Asks",
    ...overrides,
  };
}

describe("deriveSentCitationsBySource", () => {
  it("groups inline sent citations by source message, extracts cleaned reply excerpts, and deduplicates within one turn", () => {
    const firstCite = makeCitation({ comment: "Check TTL" });
    const duplicateCite = makeCitation({ comment: "Check TTL" });
    const secondTurnCite = makeCitation({ text: "Streams a terminal result", start: 60, end: 85 });
    const otherThreadCite = makeCitation({ threadId: OTHER_THREAD_ID });

    const rows: MessagesTimelineRow[] = [
      makeUserRow(
        "user-1",
        `${serializeAssistantCitation(firstCite)} ${serializeAssistantCitation(duplicateCite)} Please double check the cache rules.`,
        "2026-12-18T09:01:00.000Z",
      ),
      makeUserRow(
        "user-2",
        `${serializeAssistantCitation(secondTurnCite)} ${serializeAssistantCitation(otherThreadCite)}`,
        "2026-12-18T09:02:00.000Z",
      ),
      makeUserRow("user-3", "Plain follow-up without any citation links."),
    ];

    const bySource = deriveSentCitationsBySource(rows, THREAD_REF);
    const records = bySource.get(MessageId.make("assistant-1"));
    expect(records).toHaveLength(2);
    expect(records?.[0]).toMatchObject({
      key: "user-1:0",
      userMessageId: MessageId.make("user-1"),
      userRowId: "row:user-1",
      userRowIndex: 0,
      replyExcerpt: "Please double check the cache rules.",
    });
    expect(records?.[0]?.citation.comment).toBe("Check TTL");
    expect(records?.[1]).toMatchObject({
      key: "user-2:0",
      userMessageId: MessageId.make("user-2"),
      userRowId: "row:user-2",
      userRowIndex: 1,
      replyExcerpt: null,
    });
  });

  it("keeps citations to the same passage across different user turns in chronological order", () => {
    const cite = makeCitation();
    const rows: MessagesTimelineRow[] = [
      makeUserRow(
        "user-1",
        `${serializeAssistantCitation(cite)} First note`,
        "2026-12-18T09:01:00.000Z",
      ),
      makeUserRow(
        "user-2",
        `${serializeAssistantCitation(cite)} Second note`,
        "2026-12-18T09:05:00.000Z",
      ),
    ];

    const records = deriveSentCitationsBySource(rows, THREAD_REF).get(
      MessageId.make("assistant-1"),
    );
    expect(records?.map((record) => record.replyExcerpt)).toEqual(["First note", "Second note"]);
    expect(records?.map((record) => record.userRowIndex)).toEqual([0, 1]);
  });

  it("truncates long reply excerpts cleanly without splitting surrogate pairs", () => {
    const cite = makeCitation();
    const longReply = `${"a".repeat(179)}😀trailing`;
    const rows: MessagesTimelineRow[] = [
      makeUserRow("user-1", `${serializeAssistantCitation(cite)} ${longReply}`),
    ];

    const excerpt = deriveSentCitationsBySource(rows, THREAD_REF).get(
      MessageId.make("assistant-1"),
    )?.[0]?.replyExcerpt;
    expect(excerpt).toBe(`${"a".repeat(179)}…`);
  });

  it("cleans composer file links in reply excerpts", () => {
    const cite = makeCitation();
    const rows: MessagesTimelineRow[] = [
      makeUserRow("user-1", `${serializeAssistantCitation(cite)} Check [app.ts](src/app.ts) too.`),
    ];

    const excerpt = deriveSentCitationsBySource(rows, THREAD_REF).get(
      MessageId.make("assistant-1"),
    )?.[0]?.replyExcerpt;
    expect(excerpt).toBe("Check app.ts too.");
  });

  it("returns an empty map when threadRef is null or no inline citations exist", () => {
    const rows: MessagesTimelineRow[] = [makeUserRow("user-1", "No citations here")];
    expect(deriveSentCitationsBySource(rows, THREAD_REF).size).toBe(0);
    expect(deriveSentCitationsBySource(rows, null).size).toBe(0);
  });
});
