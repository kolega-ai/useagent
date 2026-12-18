-- fast-deploy: expansion-safe
-- Per-sandbox data-plane tokens a provider returns only at creation (Cube's traffic token).
CREATE TABLE IF NOT EXISTS "sandbox_traffic_tokens" (
	"provider" text NOT NULL,
	"sandbox_id" text NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sandbox_traffic_tokens_pk" PRIMARY KEY("provider", "sandbox_id")
);
