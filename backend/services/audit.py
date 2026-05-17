import json


def log_action(cur, user_id, action: str, table_name: str, record_id=None, details=None):
    """Insert an audit log entry. Uses a savepoint so a missing table never aborts the caller's transaction."""
    try:
        cur.execute("SAVEPOINT audit_sp")
        cur.execute(
            """
            INSERT INTO audit_log (id, user_id, action, table_name, record_id, details)
            VALUES (uuid_generate_v4(), %s, %s, %s, %s, %s)
            """,
            (
                user_id,
                action,
                table_name,
                str(record_id) if record_id else None,
                json.dumps(details) if details is not None else None,
            ),
        )
        cur.execute("RELEASE SAVEPOINT audit_sp")
    except Exception:
        try:
            cur.execute("ROLLBACK TO SAVEPOINT audit_sp")
        except Exception:
            pass
