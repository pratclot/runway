import socket
from fastapi.testclient import TestClient

from backend.app import db
from backend.app.main import app


def _pick_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def test_dolt_config_file_and_env_override(tmp_path, monkeypatch):
    cfg_path = tmp_path / ".dolt_config.json"
    monkeypatch.setattr(db, "DOLT_CONFIG_PATH", cfg_path)
    for key in ("DOLT_MODE", "DOLT_HOST", "DOLT_PORT", "DOLT_USER", "DOLT_PASSWORD", "DOLT_DATABASE"):
        monkeypatch.delenv(key, raising=False)

    db.save_dolt_config_file(
        {
            "mode": "remote",
            "host": "10.0.0.5",
            "port": 3308,
            "user": "alice",
            "password": "secret",
            "database": "my_runway",
        }
    )

    loaded = db.get_dolt_config()
    assert loaded == {
        "mode": "remote",
        "host": "10.0.0.5",
        "port": 3308,
        "user": "alice",
        "password": "secret",
        "database": "my_runway",
    }

    monkeypatch.setenv("DOLT_PORT", "3399")
    assert db.get_dolt_config()["port"] == 3399


def test_dolt_backend_endpoints_with_local_binary(tmp_path, monkeypatch):
    if db.find_dolt_binary() is None:
        return

    cfg_path = tmp_path / ".dolt_config.json"
    data_dir = tmp_path / "dolt"
    branch_state = tmp_path / ".active_branch.json"
    monkeypatch.setattr(db, "DOLT_CONFIG_PATH", cfg_path)
    monkeypatch.setattr(db, "DOLT_DATA_DIR", data_dir)
    monkeypatch.setattr(db, "ACTIVE_BRANCH_STATE_PATH", branch_state)
    monkeypatch.setenv("DOLT_SKIP_SQLITE_MIGRATION", "1")
    for key in ("DOLT_MODE", "DOLT_HOST", "DOLT_PORT", "DOLT_USER", "DOLT_PASSWORD", "DOLT_DATABASE"):
        monkeypatch.delenv(key, raising=False)

    port = _pick_free_port()
    db.save_dolt_config_file(
        {
            "mode": "remote",
            "host": "127.0.0.1",
            "port": port,
            "user": "root",
            "password": "",
            "database": "runway_test_local",
        }
    )

    try:
        with TestClient(app) as client:
            r_get = client.get("/api/settings/dolt-backend")
            assert r_get.status_code == 200
            assert r_get.json()["connected"] is False
            assert r_get.json()["local_dolt_available"] is True

            r_put = client.put(
                "/api/settings/dolt-backend",
                json={
                    "mode": "local",
                    "host": "127.0.0.1",
                    "port": port,
                    "user": "root",
                    "password": "",
                    "database": "runway_test_local",
                },
            )
            assert r_put.status_code == 200, r_put.text
            body = r_put.json()
            assert body["connected"] is True
            assert body["mode"] == "local"
            assert body["port"] == port

            r_settings = client.get("/api/settings")
            assert r_settings.status_code == 200
            assert r_settings.json()["base_currency"] == "EUR"
    finally:
        db._cleanup_managed_dolt()
