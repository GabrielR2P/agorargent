-- Run after 001_corbeille_et_liaisons.sql

CREATE TABLE IF NOT EXISTS justificatifs (
    id             UUID        PRIMARY KEY DEFAULT uuid_generate_v4(),
    transaction_id UUID        NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
    filename       TEXT        NOT NULL,   -- original filename shown in UI
    r2_key         TEXT        NOT NULL,   -- key used to delete from R2
    url            TEXT        NOT NULL,   -- public URL
    content_type   TEXT        NOT NULL,
    uploaded_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_justificatifs_tx ON justificatifs (transaction_id);

-- Drop the old single-file column if it exists
ALTER TABLE transactions DROP COLUMN IF EXISTS justificatif_url;
