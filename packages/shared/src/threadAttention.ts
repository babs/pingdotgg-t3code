export const THREAD_ATTENTION_MARKER = "⁉️";

const LEADING_ATTENTION_MARKER_RE = /^\u2049\uFE0F?/;
const STRIP_LEADING_ATTENTION_MARKERS_RE = /^(?:\u2049\uFE0F?\s*)+/;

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
