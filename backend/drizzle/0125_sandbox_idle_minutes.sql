-- fast-deploy: expansion-safe
ALTER TABLE "runs" ADD COLUMN IF NOT EXISTS "sandbox_idle_minutes" integer;
