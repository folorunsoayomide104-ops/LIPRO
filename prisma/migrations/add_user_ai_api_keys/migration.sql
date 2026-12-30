-- Bring the production User table in line with the API-key fields in schema.prisma.
-- Additive and safe for existing user records; existing values are preserved.
BEGIN;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "nvidiaApiKey" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "geminiApiKey" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "openaiApiKey" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "anthropicApiKey" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "xaiApiKey" TEXT;
COMMIT;
