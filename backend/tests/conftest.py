import os
import tempfile
from pathlib import Path

import pytest


_TEST_DATABASE_DIRECTORY = tempfile.TemporaryDirectory(prefix="pcb-design-studio-tests-")
_TEST_DATABASE_PATH = Path(_TEST_DATABASE_DIRECTORY.name) / "tests.sqlite3"
_TEST_DATABASE_URL = f"sqlite:///{_TEST_DATABASE_PATH.as_posix()}"

# Set this while pytest loads conftest.py, before application modules create
# their SQLAlchemy engine. The test process must never target a .env database.
os.environ["DATABASE_URL"] = _TEST_DATABASE_URL


@pytest.fixture(autouse=True)
def isolated_database():
    from app import kicad, main
    from app.db import Base, engine

    if engine.url.drivername != "sqlite" or Path(engine.url.database).resolve() != _TEST_DATABASE_PATH.resolve():
        raise RuntimeError("Tests are not using the dedicated temporary SQLite database")

    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    main.HITS.clear()
    main.BUSY.clear()
    kicad._configured_cli = ""
    try:
        yield
    finally:
        Base.metadata.drop_all(bind=engine)
        main.HITS.clear()
        main.BUSY.clear()
        kicad._configured_cli = ""


def pytest_sessionfinish(session, exitstatus):
    from app.db import engine

    engine.dispose()
    _TEST_DATABASE_DIRECTORY.cleanup()
