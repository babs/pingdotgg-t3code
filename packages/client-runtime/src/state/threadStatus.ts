import { hasThreadAttentionMarker } from "@t3tools/shared/threadAttention";
import { resolveThreadConnectionStatus, type EnvironmentThreadShell } from "./models.ts";
import { effectiveSnoozed, hasUnseenRunFailure } from "./threadSettled.ts";

export type ThreadListStatus =
  | "connecting"
  | "reconnecting"
  | "offline"
  | "approval"
  | "input"
  | "action"
  | "request"
  | "preparing"
  | "working"
  | "waiting"
  | "failed"
  | "limited"
  | "ready";

export type ThreadListStatusInput = Pick<
  EnvironmentThreadShell,
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "pendingGuestMessageCount"
  | "runtime"
  | "blockedOnThreadWait"
  | "connectionPhase"
  | "remoteWorking"
> & {
  readonly pendingBackgroundTasks?: EnvironmentThreadShell["pendingBackgroundTasks"] | undefined;
  readonly source?: Pick<EnvironmentThreadShell["source"], "pendingRuntimeRequest"> | undefined;
};

export type ThreadUnseenCompletionInput = Pick<EnvironmentThreadShell, "latestRun"> & {
  readonly lastVisitedAt?: string | null | undefined;
  readonly source?: Pick<EnvironmentThreadShell["source"], "latestRunQuiet"> | undefined;
};

export type ThreadListRowStatusInput = ThreadListStatusInput & ThreadUnseenCompletionInput;

export function hasUnseenCompletion(thread: ThreadUnseenCompletionInput): boolean {
  const completedAt = thread.latestRun?.completedAt;
  if (!completedAt) return false;
  if (thread.latestRun?.status === "interrupted" || thread.latestRun?.status === "cancelled") {
    return false;
  }
  // A scheduled check that said nothing has no result to mark Done.
  if (thread.source?.latestRunQuiet === true) return false;
  const completedAtMs = Date.parse(completedAt);
  if (Number.isNaN(completedAtMs)) return false;
  if (!thread.lastVisitedAt) return false;
  const lastVisitedAtMs = Date.parse(thread.lastVisitedAt);
  if (Number.isNaN(lastVisitedAtMs)) return true;
  return completedAtMs > lastVisitedAtMs;
}

/** Input with no question to answer: the agent waits on work only the user can finish. */
export function waitsOnlyOnUserAction(
  thread: Pick<
    ThreadListStatusInput,
    "pendingSubagentRequest" | "source" | "pendingBackgroundTasks"
  >,
): boolean {
  return (
    thread.pendingSubagentRequest !== "user_input" &&
    thread.source?.pendingRuntimeRequest?.kind !== "user_input" &&
    (thread.pendingBackgroundTasks ?? []).some((task) => task.needsUserAction === true)
  );
}

export function resolveThreadRequest(thread: ThreadListStatusInput) {
  if (thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval") {
    return "approval";
  }
  if (thread.hasPendingUserInput || thread.pendingSubagentRequest === "user_input") {
    return waitsOnlyOnUserAction(thread) ? "action" : "input";
  }
  // A guest is waiting on the owner; the agent's own requests come first.
  if ((thread.pendingGuestMessageCount ?? 0) > 0) {
    return "request";
  }
  return null;
}

export function resolveThreadListStatus(thread: ThreadListStatusInput): ThreadListStatus {
  const request = resolveThreadRequest(thread);
  if (request) return request;
  const connectionStatus = resolveThreadConnectionStatus(thread);
  if (connectionStatus !== null) return connectionStatus;
  if (thread.runtime?.status === "running" && thread.blockedOnThreadWait === true) {
    return "waiting";
  }
  if (thread.runtime?.status === "preparing") {
    return "preparing";
  }
  if (
    thread.runtime !== null &&
    ["queued", "starting", "running", "waiting"].includes(thread.runtime.status)
  ) {
    return "working";
  }
  if (thread.runtime?.status === "idle") {
    return "waiting";
  }
  if (thread.remoteWorking) return "working";
  if (thread.runtime?.status === "failed") {
    return thread.runtime.lastErrorClass === "usage_limit" ? "limited" : "failed";
  }
  return "ready";
}

/** Row status: a failure the user has already opened settles to ready, like Done. */
export function resolveThreadListRowStatus(thread: ThreadListRowStatusInput): ThreadListStatus {
  const status = resolveThreadListStatus(thread);
  // A runtime failure without a failed run has nothing to date it, so it stays.
  if (status !== "failed" || thread.latestRun?.status !== "failed") return status;
  return hasUnseenRunFailure(thread) ? status : "ready";
}

export type ThreadAwaitingReplyInput = ThreadListStatusInput & {
  readonly title?: string | undefined;
  readonly interactionMode?: EnvironmentThreadShell["interactionMode"] | undefined;
  readonly hasActionableProposedPlan?: boolean | undefined;
  readonly latestRun?: EnvironmentThreadShell["latestRun"] | undefined;
  readonly settledOverride?: EnvironmentThreadShell["settledOverride"] | undefined;
  readonly snoozedUntil?: EnvironmentThreadShell["snoozedUntil"] | undefined;
  readonly snoozedAt?: EnvironmentThreadShell["snoozedAt"] | undefined;
  readonly pendingUserInputAt?: EnvironmentThreadShell["pendingUserInputAt"] | undefined;
};

/** Whether a thread awaits a reply or user decision (native wait or explicit attention marker). */
export function isThreadAwaitingReply(
  thread: ThreadAwaitingReplyInput,
  options?: { readonly now?: string | undefined },
): boolean {
  if (thread.settledOverride === "settled") return false;
  if (
    options?.now !== undefined &&
    effectiveSnoozed(
      {
        snoozedUntil: thread.snoozedUntil ?? null,
        snoozedAt: thread.snoozedAt ?? null,
        hasPendingApprovals: thread.hasPendingApprovals,
        hasPendingUserInput: thread.hasPendingUserInput,
        pendingSubagentRequest: thread.pendingSubagentRequest ?? null,
        pendingUserInputAt: thread.pendingUserInputAt ?? null,
        pendingGuestMessageCount: thread.pendingGuestMessageCount ?? 0,
      },
      { now: options.now },
    )
  ) {
    return false;
  }
  const status = resolveThreadListStatus(thread);
  if (status === "approval" || status === "input" || status === "action" || status === "request") {
    return true;
  }
  if (thread.title !== undefined && hasThreadAttentionMarker(thread.title)) {
    return true;
  }
  const latestRunActive =
    thread.latestRun != null &&
    (thread.latestRun.status === "queued" ||
      thread.latestRun.status === "preparing" ||
      thread.latestRun.status === "starting" ||
      thread.latestRun.status === "running" ||
      thread.latestRun.status === "waiting");
  return (
    thread.interactionMode === "plan" &&
    thread.hasActionableProposedPlan === true &&
    !latestRunActive &&
    status !== "preparing" &&
    status !== "working" &&
    status !== "waiting"
  );
}

/** Whether a row steps back visually: it is busy, or it is read and has nothing new. */
export function shouldRecedeThreadListRow(input: {
  readonly status: ThreadListStatus;
  readonly isUnread: boolean;
  readonly isWoke: boolean;
  readonly needsReply?: boolean | undefined;
  readonly isActive: boolean;
  readonly isSelected: boolean;
}): boolean {
  if (
    input.isActive ||
    input.isSelected ||
    input.needsReply === true ||
    input.status === "input" ||
    input.status === "action" ||
    input.status === "request"
  ) {
    return false;
  }
  if (input.status === "preparing" || input.status === "working" || input.status === "waiting") {
    return true;
  }
  if (input.status === "ready" || input.status === "approval") {
    return !input.isUnread && !input.isWoke;
  }
  return false;
}
