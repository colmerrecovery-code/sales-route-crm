-- Ask GoMichi (Dec 29 2026): typed questions to the AI assistant get their own
-- daily count, apart from AI emails, so asking questions never uses up drafts.
ALTER TABLE ai_usage ADD COLUMN IF NOT EXISTS questions INTEGER NOT NULL DEFAULT 0;
