-- Add type_special column to transactions (identifies virement legs)
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS type_special TEXT;

-- Virements table (links two transaction legs together)
CREATE TABLE IF NOT EXISTS virements (
    id                    UUID         PRIMARY KEY DEFAULT uuid_generate_v4(),
    compte_source_id      UUID         NOT NULL REFERENCES comptes_bancaires(id),
    compte_destination_id UUID         NOT NULL REFERENCES comptes_bancaires(id),
    montant               NUMERIC(12,2) NOT NULL,
    date                  DATE         NOT NULL,
    description           TEXT         NOT NULL,
    tx_source_id          UUID         REFERENCES transactions(id) ON DELETE SET NULL,
    tx_destination_id     UUID         REFERENCES transactions(id) ON DELETE SET NULL,
    cree_le               TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_virements_source ON virements (compte_source_id);
CREATE INDEX IF NOT EXISTS idx_virements_dest   ON virements (compte_destination_id);
