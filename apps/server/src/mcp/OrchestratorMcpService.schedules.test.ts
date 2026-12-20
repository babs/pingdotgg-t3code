import { expect, it } from "@effect/vitest";
import { CommandId, EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import * as ServerConfig from "../config.ts";
import { descriptorOf } from "../peer/PeerLinks.testkit.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as Schedules from "../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../serverSettings.ts";
import type { McpInvocationScope } from "./McpInvocationContext.ts";
import * as Mcp from "./OrchestratorMcpService.ts";

const environment = descriptorOf("schedule-test", "Schedule test");

const layerCore = McpToolkitSupport.makeMcpTestBaseLayer({
  prefix: "t3-mcp-schedules-test-",
  name: "mcp-schedules-test",
  environmentDescriptor: environment,
});

const client: McpInvocationScope = {
  environmentId: EnvironmentId.make("schedule-test"),
  requestNamespace: "client",
  thread: undefined,
  client: { sessionId: "client", label: "Test", access: "full-access" },
  capabilities: new Set(["orchestration"]),
  issuedAt: 1,
};

const clientWith = (
  access: "auto" | "full-access",
  options?: {
    readonly narrowedTo?: {
      readonly runtimeMode: "auto" | "full-access";
      readonly interactionMode: "default" | "plan";
    };
    readonly runtimeModeCeiling?: "auto" | "full-access";
  },
): McpInvocationScope => ({
  ...client,
  ...(options?.runtimeModeCeiling === undefined
    ? {}
    : { runtimeModeCeiling: options.runtimeModeCeiling }),
  client: {
    sessionId: "client",
    label: "Test",
    access,
    ...(options?.narrowedTo === undefined ? {} : { narrowedTo: options.narrowedTo }),
  },
});

const fixture = Effect.gen(function* () {
  const schedules = yield* Schedules.ScheduledTaskService;
  const { task } = yield* schedules.upsert({
    title: "Scheduled review",
    prompt: "Review",
    projectId: ProjectId.make("project"),
    schedule: { type: "interval", everyMs: 60_000 },
    enabled: true,
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test" },
    runtimeMode: "full-access",
    interactionMode: "default",
  });
  return { schedules, id: task.id };
});

it.effect("an MCP edit cannot recreate a concurrently deleted schedule", () =>
  Effect.gen(function* () {
    const { schedules, id } = yield* fixture;
    const editing = Schedules.ScheduledTaskService.of({
      ...schedules,
      list: () => schedules.list().pipe(Effect.tap(() => schedules.delete({ id }))),
    });
    const result = yield* Mcp.OrchestratorMcpService.pipe(
      Effect.flatMap((mcp) =>
        mcp.updateScheduledTask(client, { scheduledTaskId: id, enabled: false }),
      ),
      Effect.provide(Mcp.layer),
      Effect.provideService(Schedules.ScheduledTaskService, editing),
      Effect.result,
    );
    expect((yield* schedules.list()).tasks).toEqual([]);
    expect(result._tag).toBe("Failure");
  }).pipe(Effect.provide(layerCore)),
);

it.effect("full-access MCP callers can create, list, preserve, update, and clear gateScript", () =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const projects = yield* ProjectService.ProjectService;
    const project = yield* projects.create({
      commandId: CommandId.make("cmd:project-gate-lifecycle"),
      projectId: ProjectId.make("project-gate-lifecycle"),
      workspaceRoot: config.cwd,
      title: "Gate script project",
      defaultModelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test" },
    });
    const mcp = yield* Mcp.OrchestratorMcpService;

    const created = yield* mcp.scheduleTask(client, {
      projectId: project.id,
      prompt: "Check release feed",
      schedule: { type: "interval", everyMs: 3_600_000 },
      gateScript: "  test -f /tmp/ready  ",
    });
    expect(created.gateScript).toBe("test -f /tmp/ready");

    const listed = yield* mcp.listScheduledTasks(clientWith("auto"), { projectId: project.id });
    expect(listed.tasks).toHaveLength(1);
    expect(listed.tasks[0]?.gateScript).toBe("test -f /tmp/ready");

    const single = yield* mcp.listScheduledTasks(clientWith("auto"), {
      projectId: project.id,
      scheduledTaskId: created.scheduledTaskId,
    });
    expect(single.tasks[0]?.gateScript).toBe("test -f /tmp/ready");

    const preserved = yield* mcp.updateScheduledTask(client, {
      scheduledTaskId: created.scheduledTaskId,
      enabled: false,
    });
    expect(preserved.gateScript).toBe("test -f /tmp/ready");

    const updated = yield* mcp.updateScheduledTask(client, {
      scheduledTaskId: created.scheduledTaskId,
      gateScript: "test -s state.json",
    });
    expect(updated.gateScript).toBe("test -s state.json");

    const clearedByEmpty = yield* mcp.updateScheduledTask(client, {
      scheduledTaskId: created.scheduledTaskId,
      gateScript: "   ",
    });
    expect(clearedByEmpty.gateScript).toBeUndefined();

    const reset = yield* mcp.updateScheduledTask(client, {
      scheduledTaskId: created.scheduledTaskId,
      gateScript: "test -f ready-2",
    });
    expect(reset.gateScript).toBe("test -f ready-2");

    const clearedByNull = yield* mcp.updateScheduledTask(client, {
      scheduledTaskId: created.scheduledTaskId,
      gateScript: null,
    });
    expect(clearedByNull.gateScript).toBeUndefined();
  }).pipe(Effect.provide(Mcp.layer.pipe(Layer.provideMerge(layerCore)))),
);

it.effect("refuses gateScript below full-access/default, below ceiling, or on webhooks", () =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const projects = yield* ProjectService.ProjectService;
    const schedules = yield* Schedules.ScheduledTaskService;
    const project = yield* projects.create({
      commandId: CommandId.make("cmd:project-gate-auth"),
      projectId: ProjectId.make("project-gate-auth"),
      workspaceRoot: config.cwd,
      title: "Gate auth project",
      defaultModelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test" },
    });
    const mcp = yield* Mcp.OrchestratorMcpService;

    const autoTask = yield* schedules.upsert({
      title: "Auto task",
      prompt: "Watch",
      projectId: project.id,
      schedule: { type: "interval", everyMs: 60_000 },
      enabled: true,
      workspaceStrategy: { type: "root" },
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test" },
      runtimeMode: "auto",
      interactionMode: "default",
      gateScript: "test -f existing",
    });
    const planTask = yield* schedules.upsert({
      title: "Plan task",
      prompt: "Plan",
      projectId: project.id,
      schedule: { type: "interval", everyMs: 60_000 },
      enabled: true,
      workspaceStrategy: { type: "root" },
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test" },
      runtimeMode: "full-access",
      interactionMode: "plan",
    });

    for (const [caller, targetId] of [
      [clientWith("auto"), autoTask.task.id],
      [
        clientWith("full-access", {
          narrowedTo: { runtimeMode: "full-access", interactionMode: "plan" },
        }),
        planTask.task.id,
      ],
      [clientWith("full-access", { runtimeModeCeiling: "auto" }), autoTask.task.id],
    ] as const) {
      const createErr = yield* mcp
        .scheduleTask(caller, {
          projectId: project.id,
          prompt: "Check",
          schedule: { type: "interval", everyMs: 60_000 },
          gateScript: "test -f ready",
        })
        .pipe(Effect.flip);
      expect(createErr.code).toBe("capability_denied");

      const updateErr = yield* mcp
        .updateScheduledTask(caller, {
          scheduledTaskId: targetId,
          gateScript: "test -f other",
        })
        .pipe(Effect.flip);
      expect(updateErr.code).toBe("capability_denied");
    }

    // Clearing an existing gate does not add host command execution.
    const clearedByAuto = yield* mcp.updateScheduledTask(clientWith("auto"), {
      scheduledTaskId: autoTask.task.id,
      gateScript: null,
    });
    expect(clearedByAuto.gateScript).toBeUndefined();

    // Managed policy maxRuntimeMode below full-access also refuses gateScript.
    const settings = yield* ServerSettings.ServerSettingsService;
    const cappedSettings = ServerSettings.ServerSettingsService.of({
      ...settings,
      managedPolicy: {
        organization: "Test",
        lockedSettings: [],
        limits: { maxRuntimeMode: "auto" },
      },
    });
    const policyErr = yield* Mcp.OrchestratorMcpService.pipe(
      Effect.flatMap((cappedMcp) =>
        cappedMcp.scheduleTask(client, {
          projectId: project.id,
          prompt: "Policy check",
          schedule: { type: "interval", everyMs: 60_000 },
          gateScript: "test -f ready",
        }),
      ),
      Effect.provide(
        Layer.fresh(Mcp.layer).pipe(
          Layer.provide(Layer.succeed(ServerSettings.ServerSettingsService, cappedSettings)),
        ),
      ),
      Effect.flip,
    );
    expect(policyErr.code).toBe("capability_denied");

    // Webhook tasks reject gateScript on both create and update.
    const webhookCreateErr = yield* mcp
      .scheduleTask(client, {
        projectId: project.id,
        prompt: "Hook",
        schedule: { type: "webhook" },
        gateScript: "test -f ready",
      })
      .pipe(Effect.flip);
    expect(webhookCreateErr.code).toBe("invalid_request");

    const webhookUpdateErr = yield* mcp
      .updateScheduledTask(client, {
        scheduledTaskId: autoTask.task.id,
        schedule: { type: "webhook" },
        gateScript: "test -f ready",
      })
      .pipe(Effect.flip);
    expect(webhookUpdateErr.code).toBe("invalid_request");

    // Converting a gated timed task to webhook without clearing gateScript fails; explicit null succeeds.
    const gatedTask = yield* mcp.scheduleTask(client, {
      projectId: project.id,
      prompt: "Gated watch",
      schedule: { type: "interval", everyMs: 60_000 },
      gateScript: "test -f ready",
    });
    const convertWithoutClearErr = yield* mcp
      .updateScheduledTask(client, {
        scheduledTaskId: gatedTask.scheduledTaskId,
        schedule: { type: "webhook" },
      })
      .pipe(Effect.flip);
    expect(convertWithoutClearErr.code).toBe("invalid_request");

    const convertedWithClear = yield* mcp.updateScheduledTask(client, {
      scheduledTaskId: gatedTask.scheduledTaskId,
      schedule: { type: "webhook" },
      gateScript: null,
    });
    expect(convertedWithClear.schedule.type).toBe("webhook");
    expect(convertedWithClear.gateScript).toBeUndefined();
  }).pipe(Effect.provide(Mcp.layer.pipe(Layer.provideMerge(layerCore)))),
);
