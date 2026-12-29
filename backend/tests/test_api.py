from fastapi.testclient import TestClient
from app.main import app

def user(email):
    c = TestClient(app)
    assert c.post("/api/auth/register", json={"email": email, "password": "password123", "name": "T"}).status_code == 201
    return c

def test_auth():
    c = user("a@x.com")
    assert c.get("/api/me").json()["email"] == "a@x.com"
    c.post("/api/auth/logout")
    assert c.get("/api/me").status_code == 401
    assert c.post("/api/auth/login", json={"email": "a@x.com", "password": "wrongpass1"}).status_code == 401
    assert c.post("/api/auth/login", json={"email": "A@x.com", "password": "password123"}).status_code == 200

def test_projects_and_isolation():
    a, b = user("b@x.com"), user("c@x.com")
    pid = a.post("/api/projects", json={"name": "Sensor", "width_mm": 50, "height_mm": 40}).json()["id"]
    assert a.patch(f"/api/projects/{pid}", json={"name": "Sensor v2", "saved": True}).json()["saved"]
    assert a.post(f"/api/projects/{pid}/duplicate").json()["width_mm"] == 50
    assert b.get("/api/projects").json() == []
    assert b.delete(f"/api/projects/{pid}").status_code == 404
    assert a.delete(f"/api/projects/{pid}").status_code == 204
    assert len(a.get("/api/projects").json()) == 1
    assert a.post("/api/projects", json={"name": "  "}).status_code == 422

def test_library_and_placement():
    a, b = user("d@x.com"), user("e@x.com")
    assert [c["id"] for c in a.get("/api/components?q=ne555").json()] == ["Timer:NE555P"]
    assert all(c["category"] == "Sensors" for c in a.get("/api/components?category=Sensors").json())
    pid = a.post("/api/projects", json={"name": "P", "width_mm": 50, "height_mm": 40}).json()["id"]
    url = f"/api/projects/{pid}/components"
    body = {"component_id": "Device:R", "x_mm": 10, "y_mm": 10}
    first = a.post(url, json=body).json()
    assert [first["ref"], a.post(url, json=body).json()["ref"]] == ["R1", "R2"]
    assert a.post(url, json={**body, "x_mm": 60}).status_code == 422
    assert b.get(url).status_code == 404
    assert a.delete(f"{url}/{first['uuid']}").status_code == 204
    assert [c["ref"] for c in a.get(url).json()] == ["R2"]

def test_design_save():
    a = user("f@x.com")
    pid = a.post("/api/projects", json={"name": "D"}).json()["id"]
    url = f"/api/projects/{pid}/design"
    d = a.get(url).json()
    part = {"uuid": "u1", "ref": "R1", "component_id": "Device:R", "x_mm": 5, "y_mm": 5}
    d.update(components=[part], nets=[{"name": "N1", "pins": ["u1:1", "u1:2"]}])
    assert a.put(url, json=d).json() == {"revision": 1}
    assert a.get(url).json()["nets"] == d["nets"]
    assert a.put(url, json=d).status_code == 409
    d.update(revision=1, nets=[{"name": "N1", "pins": ["u1:9"]}])
    assert a.put(url, json=d).status_code == 422
