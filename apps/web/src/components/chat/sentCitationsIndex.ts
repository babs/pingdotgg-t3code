import type { AssistantCitation } from "@t3tools/contracts/assistantCitations";
import type { MessageId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { collectAssistantCitations, splitsSurrogatePair } from "@t3tools/shared/assistantCitations";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { composerFileLinksToPlainText } from "@t3tools/shared/composerInlineTokens";

import type { ChatMessage } from "../../types";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";

const CITATION_HREF_MARKER = "t3-citation://v1/";
const MAX_REPLY_EXCERPT_LENGTH = 180;

export interface SentCitationRecord {
  readonly key: string;
  readonly citation: AssistantCitation;
  readonly userMessageId: MessageId;
  readonly userRowId: string;
  readonly userRowIndex: number;
  readonly userCreatedAt: string;
  readonly replyExcerpt: string | null;
}

interface ParsedUserMessageCitations {
  readonly text: string;
  readonly citations: ReadonlyArray<AssistantCitation>;
  readonly replyExcerpt: string | null;
}

const EMPTY_SENT_CITATIONS_BY_SOURCE: ReadonlyMap<
  MessageId,
  ReadonlyArray<SentCitationRecord>
> = new Map();

const parsedByMessage = new WeakMap<ChatMessage, ParsedUserMessageCitations>();

function extractReplyExcerpt(
  text: string,
  matches: ReadonlyArray<{ readonly start: number; readonly end: number }>,
): string | null {
  let cursor = 0;
  let stripped = "";
  for (const match of matches) {
    if (match.start > cursor) stripped += text.slice(cursor, match.start);
    stripped += " ";
    cursor = match.end;
  }
  if (cursor < text.length) stripped += text.slice(cursor);
  const cleaned = composerFileLinksToPlainText(
    replaceComposerContextReferences(stripped, (reference) => reference.label),
  )
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length === 0) return null;
  if (cleaned.length <= MAX_REPLY_EXCERPT_LENGTH) return cleaned;
  const end = splitsSurrogatePair(cleaned, MAX_REPLY_EXCERPT_LENGTH)
    ? MAX_REPLY_EXCERPT_LENGTH - 1
    : MAX_REPLY_EXCERPT_LENGTH;
  return `${cleaned.slice(0, end).trimEnd()}…`;
}

function parseUserMessageCitations(message: ChatMessage): ParsedUserMessageCitations {
  const cached = parsedByMessage.get(message);
  if (cached && cached.text === message.text) return cached;

  const matches = collectAssistantCitations(message.text);
  const deduped: AssistantCitation[] = [];
  const seen = new Set<string>();
  for (const match of matches) {
    const { citation } = match;
    const dedupeKey = `${citation.environmentId}\0${citation.threadId}\0${citation.messageId}\0${citation.start}\0${citation.end}\0${citation.text}\0${citation.comment?.trim() ?? ""}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    deduped.push(citation);
  }
  const parsed: ParsedUserMessageCitations = {
    text: message.text,
    citations: deduped,
    replyExcerpt: deduped.length > 0 ? extractReplyExcerpt(message.text, matches) : null,
  };
  parsedByMessage.set(message, parsed);
  return parsed;
}

export function deriveSentCitationsBySource(
  rows: ReadonlyArray<MessagesTimelineRow>,
  threadRef: ScopedThreadRef | null,
): ReadonlyMap<MessageId, ReadonlyArray<SentCitationRecord>> {
  if (!threadRef) return EMPTY_SENT_CITATIONS_BY_SOURCE;

  let bySource: Map<MessageId, SentCitationRecord[]> | null = null;
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex];
    if (row?.kind !== "message" || row.message.role !== "user") continue;
    if (!row.message.text.includes(CITATION_HREF_MARKER)) continue;

    const parsed = parseUserMessageCitations(row.message);
    if (parsed.citations.length === 0) continue;

    for (let occurrence = 0; occurrence < parsed.citations.length; occurrence += 1) {
      const citation = parsed.citations[occurrence]!;
      if (
        citation.environmentId !== threadRef.environmentId ||
        citation.threadId !== threadRef.threadId
      ) {
        continue;
      }
      bySource ??= new Map();
      let list = bySource.get(citation.messageId);
      if (!list) {
        list = [];
        bySource.set(citation.messageId, list);
      }
      list.push({
        key: `${row.message.id}:${occurrence}`,
        citation,
        userMessageId: row.message.id,
        userRowId: row.id,
        userRowIndex: rowIndex,
        userCreatedAt: row.message.createdAt,
        replyExcerpt: parsed.replyExcerpt,
      });
    }
  }

  return bySource ?? EMPTY_SENT_CITATIONS_BY_SOURCE;
}
