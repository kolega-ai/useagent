import { afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import "../index"; // side-effect: run committed migrations before DB assertions
import { db } from "../db/client";
import { insertCommandWithRun } from "../commands/repo";
import { automationCodeActions, commands, runs, schedules } from "../db/schema";
import { threadSandboxWatched, watchThreadSandbox } from "../engines/sandbox-runtime";
import { AUTOMATION_RUN_ORIGIN } from "../runs/origin";
import { releaseRunSandbox } from "../runs/sandbox-release";
import { withThreadLifecycleLock } from "../runs/thread-lifecycle-lock";
import { deleteExpiredSandboxes, pauseIdleSandboxes } from "./idle-sandboxes";
import { idleRetainedSandboxes } from "./lease-repo";

const orgId = `org-idle-${crypto.randomUUID()}`;
const originalDeleteMin = process.env.SANDBOX_AUTO_DELETE_MIN;

afterEach(async () => {
  await db.delete(schedules).where(eq(schedules.orgId, orgId));
  await db.delete(commands).where(eq(commands.orgId, orgId));
  await db.delete(runs).where(eq(runs.orgId, orgId));
  if (originalDeleteMin === undefined) delete process.env.SANDBOX_AUTO_DELETE_MIN;
  else process.env.SANDBOX_AUTO_DELETE_MIN = originalDeleteMin;
});

/** A thread whose last turn settled `minutesAgo` on a retained sandbox, optionally with a new turn queued. */
async function settledThread(
  name: string,
  minutesAgo: number,
  options: { readonly queued?: boolean; readonly origin?: typeof AUTOMATION_RUN_ORIGIN; readonly webConversation?: true } = {},
) {
  const threadId = `${name}-${crypto.randomUUID()}`;
  const sandboxId = `sandbox-${threadId}`;
  const at = new Date(Date.now() - minutesAgo * 60_000);
  const base = { orgId, userId: "user-idle", prompt: "p", model: "gpt-5", engine: "codex" as const, threadId };
  if (options.origin || options.webConversation) {
    await insertCommandWithRun({
      commandId: `command-${threadId}`,
      idempotencyKey: `identity-${threadId}`,
      orgId,
      actorId: base.userId,
      payloadFingerprint: threadId,
      payload: "{}",
      run: {
        ...base,
        id: threadId,
        parentRunId: null,
        repos: [],
        memoryScope: "org",
        skillId: null,
        skillVersion: null,
        skillContentHash: null,
        commandName: null,
        commandProvider: null,
        commandSessionId: null,
        commandCatalogRevision: null,
      },
      origin: options.origin ?? null,
      webConversation: options.webConversation,
      priority: 0,
    });
    await db.update(runs).set({
      status: "completed", sandboxId, sandboxCredential: "env", createdAt: at, updatedAt: at, settledAt: at,
    }).where(eq(runs.id, threadId));
  } else {
    await db.insert(runs).values({
      ...base, id: threadId, status: "completed", threadSeq: 0, sandboxId, sandboxCredential: "env",
      createdAt: at, updatedAt: at, settledAt: at,
    });
  }
  if (options.queued) {
    await db.insert(runs).values({ ...base, id: `${threadId}-next`, status: "queued", threadSeq: 1 });
  }
  return { threadId, sandboxId, runId: threadId };
}

describe("idle thread sandboxes", () => {
  test("pauses a settled thread's sandbox after two minutes, once, unless a turn or a viewer holds it", async () => {
    const idle = await settledThread("idle", 3);
    const fresh = await settledThread("fresh", 1);
    const busy = await settledThread("busy", 3, { queued: true });
    const watched = await settledThread("watched", 3);
    const pausedItself = await settledThread("paused-itself", 120);
    const mine = new Set([idle, fresh, busy, watched, pausedItself].map((thread) => thread.sandboxId));
    const pausedIds: string[] = [];
    const deps = {
      candidates: idleRetainedSandboxes,
      binding: async (sandboxId: string) => {
        if (!mine.has(sandboxId)) throw new Error("not this test's sandbox");
        return { provider: { pause: async (id: string) => { pausedIds.push(id); } } } as never;
      },
      watched: threadSandboxWatched,
      withLock: withThreadLifecycleLock,
    };

    const unwatch = watchThreadSandbox(watched.threadId);
    try {
      await pauseIdleSandboxes(deps);
      await pauseIdleSandboxes(deps);
    } finally {
      unwatch();
    }
    expect(pausedIds).toEqual([idle.sandboxId]);
  });

  test("keeps automation workspaces for five idle minutes and web conversations for an idle hour", async () => {
    const automation = await settledThread("automation", 6, { origin: AUTOMATION_RUN_ORIGIN });
    const freshAutomation = await settledThread("automation-recent", 4, { origin: AUTOMATION_RUN_ORIGIN });
    const runningFollowup = await settledThread("automation-with-followup", 61, {
      origin: AUTOMATION_RUN_ORIGIN, queued: true,
    });
    const youngConversation = await settledThread("web-recent", 59, { webConversation: true });
    const oldConversation = await settledThread("web-idle", 61, { webConversation: true });
    const legacyConversation = await settledThread("legacy", 120);
    const mine = new Set([automation, freshAutomation, runningFollowup, youngConversation, oldConversation, legacyConversation]
      .map((thread) => thread.runId));
    const released: string[] = [];
    const deps = {
      candidates: idleRetainedSandboxes,
      release: async (releaseOrgId: string, runId: string) => {
        if (mine.has(runId)) released.push(`${releaseOrgId}:${runId}`);
        return { ok: true, released: true, sandboxId: "released" } as const;
      },
    };

    await deleteExpiredSandboxes(deps);
    expect(released.sort()).toEqual([automation, oldConversation].map((thread) => `${orgId}:${thread.runId}`).sort());
  });

  test("retains an automation workspace while a selected or attached code action needs it", async () => {
    const automation = await settledThread("automation-with-delivery", 6, { origin: AUTOMATION_RUN_ORIGIN });
    const [schedule] = await db.insert(schedules).values({
      orgId, userId: "user-idle", name: "Deliver change", prompt: "p", model: "gpt-5", engine: "codex",
      cron: "0 * * * *", timezone: "UTC",
    }).returning();
    if (!schedule) throw new Error("Expected the schedule fixture to be inserted");
    await db.insert(automationCodeActions).values({
      idempotencyKey: `identity-${automation.runId}`, scheduleId: schedule.id,
      orgId, ownerUserId: "user-idle", state: "selected",
      policy: { version: 1, mode: "publish", repository: "owner/repo", draft: false, allowSandboxActions: false },
      scheduleUpdatedAt: schedule.updatedAt, scheduleGeneration: 1, scheduleConfigHash: "fixture",
    });
    const candidates = () => idleRetainedSandboxes({ idleForMs: 0, reuseMs: 4_320 * 60_000, limit: 500 });

    expect((await candidates()).some((row) => row.runId === automation.runId)).toBe(false);
    await db.update(automationCodeActions).set({ runId: automation.runId, state: "pending" })
      .where(eq(automationCodeActions.scheduleId, schedule.id));
    expect((await candidates()).some((row) => row.runId === automation.runId)).toBe(false);
    await db.update(automationCodeActions).set({ state: "done" })
      .where(eq(automationCodeActions.scheduleId, schedule.id));
    expect((await candidates()).some((row) => row.runId === automation.runId)).toBe(true);
  });

  test("rechecks the latest turn before deleting a workspace that was reused during the sweep", async () => {
    const thread = await settledThread("web-reused", 61, { webConversation: true });
    await db.insert(runs).values({
      orgId, userId: "user-idle", id: `${thread.runId}-next`, threadId: thread.threadId,
      prompt: "follow-up", model: "gpt-5", engine: "codex", status: "completed", threadSeq: 2,
      sandboxId: thread.sandboxId, sandboxCredential: "env", settledAt: new Date(),
    });
    expect(await releaseRunSandbox(orgId, thread.runId, {
      expectedSandboxId: thread.sandboxId,
      requireLatestBoundRun: true,
    })).toEqual({ ok: false, reason: "expected_sandbox_mismatch" });
  });

  test("deletes a sandbox idle past SANDBOX_AUTO_DELETE_MIN through the release path, never under a queued turn", async () => {
    process.env.SANDBOX_AUTO_DELETE_MIN = "60";
    // Settled far in the past so these sort ahead of any other suite's rows.
    const expired = await settledThread("expired", 10_000_000);
    const expiredBusy = await settledThread("expired-busy", 10_000_000, { queued: true });
    const recent = await settledThread("recent", 30);
    const mine = new Set([expired, expiredBusy, recent].map((thread) => thread.runId));
    const released: string[] = [];

    await deleteExpiredSandboxes({
      candidates: idleRetainedSandboxes,
      release: async (releaseOrgId, runId) => {
        if (mine.has(runId)) released.push(`${releaseOrgId}:${runId}`);
        return { ok: true, released: true, sandboxId: "released" };
      },
    });
    expect(released).toEqual([`${orgId}:${expired.runId}`]);
  });
});
