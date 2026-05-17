-- Comptes bancaires
CREATE TABLE IF NOT EXISTS comptes_bancaires (
    id             UUID         PRIMARY KEY DEFAULT uuid_generate_v4(),
    nom            TEXT         NOT NULL,
    type           TEXT         NOT NULL CHECK (type IN ('courant', 'livret', 'especes', 'autre')),
    solde_initial  NUMERIC(12,2) NOT NULL DEFAULT 0,
    actif          BOOLEAN      NOT NULL DEFAULT TRUE
);

-- Catégories de transactions
CREATE TABLE IF NOT EXISTS categories (
    id      UUID    PRIMARY KEY DEFAULT uuid_generate_v4(),
    nom     TEXT    NOT NULL,
    type    TEXT    NOT NULL CHECK (type IN ('recette', 'depense')),
    couleur TEXT    NOT NULL DEFAULT '#c9a84c',
    actif   BOOLEAN NOT NULL DEFAULT TRUE
);

-- Ensure users table has role and actif columns (idempotent)
ALTER TABLE users ADD COLUMN IF NOT EXISTS role  TEXT    NOT NULL DEFAULT 'lecteur';
ALTER TABLE users ADD COLUMN IF NOT EXISTS actif BOOLEAN NOT NULL DEFAULT TRUE;

-- Link transactions to comptes_bancaires and categories (optional FK)
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS compte_id   UUID REFERENCES comptes_bancaires(id) ON DELETE SET NULL;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS categorie_id UUID REFERENCES categories(id) ON DELETE SET NULL;
