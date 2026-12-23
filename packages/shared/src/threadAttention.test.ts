import { describe, expect, it } from "vite-plus/test";

import {
  assistantReplyNeedsUserResponse,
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

  it("detects explicit gates and closing questions while ignoring code and URLs", () => {
    expect(
      assistantReplyNeedsUserResponse("Proposed: `git push origin main`. Awaiting your go-ahead."),
    ).toBe(true);
    expect(assistantReplyNeedsUserResponse("En attente de ton accord avant de déployer.")).toBe(
      true,
    );
    expect(
      assistantReplyNeedsUserResponse("Tests pass.\n\nTu veux qu'on déploie maintenant ?"),
    ).toBe(true);
    expect(
      assistantReplyNeedsUserResponse(
        "Which option do you prefer?\n- Option A: fast\n- Option B: safe",
      ),
    ).toBe(true);
    expect(assistantReplyNeedsUserResponse("Done. **Ready to ship?**")).toBe(true);

    expect(assistantReplyNeedsUserResponse("All 12 tests pass. Build is green.")).toBe(false);
    expect(
      assistantReplyNeedsUserResponse("Updated the check:\n```ts\nconst x = ok ? 1 : 2;\n```"),
    ).toBe(false);
    expect(assistantReplyNeedsUserResponse("Checked `isReady?` in the helper.")).toBe(false);
    expect(
      assistantReplyNeedsUserResponse(
        "Updated the check to match `awaiting your go-ahead` in the helper.",
      ),
    ).toBe(false);
    expect(assistantReplyNeedsUserResponse("See https://example.com/search?q=1")).toBe(false);
    expect(assistantReplyNeedsUserResponse("See [docs](https://example.com/docs?)")).toBe(false);
    expect(
      assistantReplyNeedsUserResponse(
        "Why did it fail?\n\nBecause the cache was stale. I cleared it and re-ran the suite; everything passes now.",
      ),
    ).toBe(false);
  });
});
