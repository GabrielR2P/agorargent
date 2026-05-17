-- Run this script once on the database before starting the server.

-- Corbeille (trash): stores a full JSON copy before hard/soft-delete.
CREATE TABLE IF NOT EXISTS corbeille (
    id                UUID        PRIMARY KEY DEFAULT uuid_generate_v4(),
    table_source      TEXT        NOT NULL
                                    CHECK (table_source IN ('transactions','membres','evenements','subventions')),
    enregistrement_id UUID        NOT NULL,
    donnees           JSONB       NOT NULL,
    supprime_par      UUID,
    supprime_le       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expire_le         TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days')
);

CREATE INDEX IF NOT EXISTS idx_corbeille_expire ON corbeille (expire_le);
CREATE INDEX IF NOT EXISTS idx_corbeille_table  ON corbeille (table_source);

-- M2M: subvention <-> événement
CREATE TABLE IF NOT EXISTS subvention_evenements (
    subvention_id UUID NOT NULL REFERENCES subventions(id) ON DELETE CASCADE,
    evenement_id  UUID NOT NULL REFERENCES evenements(id)  ON DELETE CASCADE,
    PRIMARY KEY (subvention_id, evenement_id)
);

-- M2M: subvention <-> transaction (complément au FK déjà présent sur transactions)
CREATE TABLE IF NOT EXISTS subvention_transactions (
    subvention_id  UUID NOT NULL REFERENCES subventions(id)   ON DELETE CASCADE,
    transaction_id UUID NOT NULL REFERENCES transactions(id)  ON DELETE CASCADE,
    PRIMARY KEY (subvention_id, transaction_id)
);

-- Optional: also add justificatif_url if not yet present
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS justificatif_url TEXT;
