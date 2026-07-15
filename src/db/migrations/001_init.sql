CREATE TABLE IF NOT EXISTS flags (
    key                TEXT PRIMARY KEY,
    description        TEXT        NOT NULL DEFAULT '',
    enabled            BOOLEAN     NOT NULL DEFAULT FALSE,
    rollout_percentage INTEGER     NOT NULL DEFAULT 0
        CHECK (rollout_percentage BETWEEN 0 AND 100),
    -- Rules are a list, and order decides which one wins, so this is JSONB rather
    -- than a child table. They are always read and written whole, never queried
    -- into, so a join here would buy nothing and cost the hot path a second query.
    rules              JSONB       NOT NULL DEFAULT '[]'::jsonb,
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by         TEXT        NOT NULL DEFAULT 'unknown'
);

-- Who turned it off, and when, and what it looked like before. The first question
-- after an incident is always "what changed", and a flag service with no answer to
-- that is a liability rather than a tool.
CREATE TABLE IF NOT EXISTS flag_audit (
    id         BIGSERIAL PRIMARY KEY,
    flag_key   TEXT        NOT NULL,
    action     TEXT        NOT NULL,
    before     JSONB,
    after      JSONB,
    actor      TEXT        NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS flag_audit_key_time_idx ON flag_audit (flag_key, created_at DESC);
CREATE INDEX IF NOT EXISTS flag_audit_time_idx ON flag_audit (created_at DESC);
