import type { SandboxProviderKind, SandboxSecretStore } from "@useagent/sandbox-contract";
import { and, eq } from "drizzle-orm";
import { db } from "../db/client";
import { sandboxTrafficTokens } from "../db/schema";

/**
 * The control plane's durable store for provider data-plane tokens (table
 * sandbox_traffic_tokens), keyed by provider and sandbox. Like
 * dbSandboxLabelStore (./sandbox-labels.ts), only the backend writes it.
 */
export function dbSandboxTrafficTokenStore(provider: SandboxProviderKind): SandboxSecretStore {
  return {
    async read(sandboxId) {
      const [row] = await db
        .select({ token: sandboxTrafficTokens.token })
        .from(sandboxTrafficTokens)
        .where(and(eq(sandboxTrafficTokens.provider, provider), eq(sandboxTrafficTokens.sandboxId, sandboxId)))
        .limit(1);
      return row?.token ?? null;
    },
    async write(sandboxId, token) {
      await db
        .insert(sandboxTrafficTokens)
        .values({ provider, sandboxId, token })
        .onConflictDoUpdate({ target: [sandboxTrafficTokens.provider, sandboxTrafficTokens.sandboxId], set: { token } });
    },
    async remove(sandboxId) {
      await db
        .delete(sandboxTrafficTokens)
        .where(and(eq(sandboxTrafficTokens.provider, provider), eq(sandboxTrafficTokens.sandboxId, sandboxId)));
    },
  };
}
