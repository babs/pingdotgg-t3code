import { describe, expect, it } from "vite-plus/test";

import {
  displayThreadTitle,
  hasThreadAttentionMarker,
  setThreadAttentionMarker,
  stripThreadAttentionMarker,
  THREAD_ATTENTION_MARKER,
} from "./threadAttention.ts";

describe("threadAttention", () => {
  it("detects leading interrobang markers with or without variation selector", () => {
    expect(hasThreadAttentionMarker("⁉️ Fix login")).toBe(true);
    expect(hasThreadAttentionMarker("⁉ Fix login")).toBe(true);
    expect(hasThreadAttentionMarker("⁉️")).toBe(true);
    expect(hasThreadAttentionMarker("Fix ⁉️ login")).toBe(false);
    expect(hasThreadAttentionMarker("Fix login")).toBe(false);
  });

  it("strips repeated leading markers and spaces while keeping mid-title markers", () => {
    expect(stripThreadAttentionMarker("⁉️ Fix login")).toBe("Fix login");
    expect(stripThreadAttentionMarker("⁉  ⁉️  Fix ⁉️ login")).toBe("Fix ⁉️ login");
    expect(stripThreadAttentionMarker("⁉️")).toBe("");
    expect(stripThreadAttentionMarker("Fix login")).toBe("Fix login");
  });

  it("keeps a marker-only title non-empty for display", () => {
    expect(displayThreadTitle("⁉️ Fix login")).toBe("Fix login");
    expect(displayThreadTitle("⁉️")).toBe("⁉️");
  });

  it("sets and clears the marker idempotently", () => {
    expect(setThreadAttentionMarker("Fix login", true)).toBe(
      `${THREAD_ATTENTION_MARKER} Fix login`,
    );
    expect(setThreadAttentionMarker("⁉️ Fix login", true)).toBe(
      `${THREAD_ATTENTION_MARKER} Fix login`,
    );
    expect(setThreadAttentionMarker("⁉️ Fix login", false)).toBe("Fix login");
    expect(setThreadAttentionMarker("", true)).toBe(THREAD_ATTENTION_MARKER);
    expect(setThreadAttentionMarker("⁉️", false)).toBe("");
  });
});
