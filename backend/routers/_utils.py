"""Shared utilities for router modules."""
import json
from datetime import date, datetime
from decimal import Decimal

_SAFE_TABLES = frozenset({"transactions", "membres", "evenements", "subventions"})


def _json_default(obj):
    if isinstance(obj, (date, datetime)):
        return obj.isoformat()
    if isinstance(obj, Decimal):
        return float(obj)
    return str(obj)


def insert_corbeille(cur, table_source: str, row: dict, user_id: str | None) -> None:
    """Archive a row dict into the corbeille table before deletion."""
    if table_source not in _SAFE_TABLES:
        raise ValueError(f"Table source invalide : {table_source!r}")
    donnees_json = json.dumps(row, default=_json_default)
    cur.execute(
        """
        INSERT INTO corbeille (table_source, enregistrement_id, donnees, supprime_par)
        VALUES (%s, %s, %s::jsonb, %s)
        """,
        (table_source, str(row["id"]), donnees_json, user_id),
    )
