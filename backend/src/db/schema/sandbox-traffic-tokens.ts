import type { SandboxProviderKind } from "@useagent/sandbox-contract";
import { pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

/**
 * Per-sandbox data-plane tokens a provider must keep because its API returns
 * them only when the sandbox is created (Cube's traffic token). Written only by
 * the backend; the sandbox itself cannot reach this table.
 */
export const sandboxTrafficTokens = pgTable(
  "sandbox_traffic_tokens",
  {
    provider: text("provider").$type<SandboxProviderKind>().notNull(),
    sandboxId: text("sandbox_id").notNull(),
    token: text("token").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: "sandbox_traffic_tokens_pk", columns: [t.provider, t.sandboxId] })],
);
