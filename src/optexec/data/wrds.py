"""Connection to the WRDS PostgreSQL server.

Authentication is libpq's own: the standard PostgreSQL password file (``%APPDATA%\\postgresql\\pgpass.conf`` on
Windows, ``~/.pgpass`` elsewhere) holds the WRDS line, or ``WRDS_USERNAME`` is set and libpq finds the password in
the same file. This module never reads, stores or prints a password, and prints no username.
"""
from __future__ import annotations

import os
from pathlib import Path

HOST, PORT, DB = "wrds-pgdata.wharton.upenn.edu", 9737, "wrds"


def pgpass_path() -> Path:
    if os.name == "nt":
        return Path(os.environ.get("APPDATA", "")) / "postgresql" / "pgpass.conf"
    return Path.home() / ".pgpass"


def wrds_username() -> str | None:
    """Username for the WRDS line of the password file (only the user field is parsed)."""
    if os.environ.get("WRDS_USERNAME"):
        return os.environ["WRDS_USERNAME"]
    p = pgpass_path()
    if not p.exists():
        return None
    prefix = f"{HOST}:{PORT}:{DB}:"
    for line in p.read_text(encoding="utf-8").splitlines():
        if line.startswith(prefix):
            return line[len(prefix):].split(":", 1)[0]
    return None


def engine():
    """SQLAlchemy engine for WRDS, or a clear error when no login is configured."""
    from sqlalchemy import create_engine  # optional dependency (extra "wrds")

    user = wrds_username()
    if not user:
        raise RuntimeError("No WRDS login found. Put the WRDS line in the PostgreSQL password file "
                           f"({pgpass_path()}) or set WRDS_USERNAME; the synthetic mode needs no data.")
    return create_engine(f"postgresql+psycopg2://{user}@{HOST}:{PORT}/{DB}",
                         connect_args={"sslmode": "require", "connect_timeout": 120},
                         pool_pre_ping=True)
