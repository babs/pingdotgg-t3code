export const THREAD_ATTENTION_MARKER = "⁉️";

const LEADING_ATTENTION_MARKER_RE = /^\u2049\uFE0F?/;
const STRIP_LEADING_ATTENTION_MARKERS_RE = /^(?:\u2049\uFE0F?\s*)+/;
const FENCED_CODE_BLOCK_RE =
  /(?:^|\n)[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n[ \t]*\1[ \t]*(?=\n|$)|$)/g;
const EXPLICIT_WAIT_GATE_RE =
  /\b(?:awaiting\s+your\s+(?:go(?:-ahead)?|approval|confirmation|input|reply|decision|answer)|waiting\s+(?:on|for)\s+your\s+(?:go(?:-ahead)?|approval|confirmation|input|reply|decision|answer)|en\s+attente\s+de\s+(?:ton|votre)\s+(?:go|accord|validation|confirmation|r[eé]ponse|feu\s+vert))\b/i;
const MARKDOWN_LINK_RE = /\[([^\]]*)\]\([^)\n]*\)/g;
const BARE_URL_RE = /https?:\/\/\S+/gi;
const INLINE_CODE_RE = /`[^`\n]*`/g;
const LIST_ITEM_LINE_RE = /^(?:[-*•+]|\d+[.)])\s+/;
const TRAILING_CLOSERS_RE = /[\s*_"'”’»)\]}]+$/;
const CLOSING_QUESTION_RE = /[\p{L}\p{N}][^\n]*\?$/u;

export function hasThreadAttentionMarker(title: string): boolean {
  return LEADING_ATTENTION_MARKER_RE.test(title);
}

export function stripThreadAttentionMarker(title: string): string {
  return title.replace(STRIP_LEADING_ATTENTION_MARKERS_RE, "");
}

export function displayThreadTitle(title: string): string {
  const cleaned = stripThreadAttentionMarker(title);
  return cleaned.length > 0 ? cleaned : title;
}

export function setThreadAttentionMarker(title: string, needsReply: boolean): string {
  const cleaned = stripThreadAttentionMarker(title);
  if (!needsReply) {
    return cleaned;
  }
  return cleaned.length > 0 ? `${THREAD_ATTENTION_MARKER} ${cleaned}` : THREAD_ATTENTION_MARKER;
}

function lineEndsWithQuestion(rawLine: string): boolean {
  const cleaned = rawLine
    .replace(/^\s*(?:>\s*)+/, "")
    .replace(INLINE_CODE_RE, " ")
    .replace(MARKDOWN_LINK_RE, "$1")
    .replace(BARE_URL_RE, " ")
    .replace(TRAILING_CLOSERS_RE, "");
  return CLOSING_QUESTION_RE.test(cleaned);
}

/** Whether a completed assistant reply ends with a user gate or direct question. */
export function assistantReplyNeedsUserResponse(text: string): boolean {
  const withoutCode = text.replace(FENCED_CODE_BLOCK_RE, "\n").trim();
  if (withoutCode.length === 0) return false;
  if (EXPLICIT_WAIT_GATE_RE.test(withoutCode.replace(INLINE_CODE_RE, " "))) return true;

  const lines = withoutCode
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:>\s*)+/, "").trimEnd())
    .filter((line) => line.trim().length > 0);
  if (lines.length === 0) return false;

  const lastIndex = lines.length - 1;
  if (lineEndsWithQuestion(lines[lastIndex]!)) return true;

  // A question followed immediately by a closing list of options still awaits a pick.
  let idx = lastIndex;
  let sawListItem = false;
  while (idx >= 0) {
    const line = lines[idx]!;
    if (LIST_ITEM_LINE_RE.test(line.trimStart())) {
      sawListItem = true;
      idx -= 1;
      continue;
    }
    if (sawListItem && /^\s{2,}\S/.test(line)) {
      idx -= 1;
      continue;
    }
    break;
  }
  return sawListItem && idx >= 0 && lineEndsWithQuestion(lines[idx]!);
}
