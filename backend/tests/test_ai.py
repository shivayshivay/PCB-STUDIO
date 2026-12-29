import json, threading
from http.server import BaseHTTPRequestHandler, HTTPServer
import pytest
from app import ai, main
from tests.test_kicad import signed_in

SEEN, REPLY = [], {"status": 200, "content": "{}"}

class Fake(BaseHTTPRequestHandler):  # stands in for Groq; the real openai client talks to it
    def do_POST(self):
        SEEN.append((self.path, self.headers["Authorization"], json.loads(self.rfile.read(int(self.headers["Content-Length"])))))
        body = {"id": "x", "object": "chat.completion", "created": 0, "model": "m",
                "choices": [{"index": 0, "finish_reason": "stop", "message": {"role": "assistant", "content": REPLY["content"]}}]}
        if REPLY["status"] != 200: body = {"error": {"message": "nope"}}
        self.send_response(REPLY["status"]); self.send_header("retry-after", "7"); self.send_header("content-type", "application/json")
        self.end_headers(); self.wfile.write(json.dumps(body).encode())
    def log_message(self, *a): pass

@pytest.fixture
def groq(monkeypatch):
    server = HTTPServer(("127.0.0.1", 0), Fake); threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setattr(ai, "BASE_URL", f"http://127.0.0.1:{server.server_port}")
    monkeypatch.setenv("GROQ_API_KEY", "test-key"); monkeypatch.setenv("GROQ_MODEL", "test-model")
    SEEN.clear(); main.HITS.clear(); REPLY.update(status=200, content="{}")
    yield
    server.shutdown()

def project(email):
    c = signed_in(email)
    return c, f"/api/projects/{c.post('/api/projects', json={'name': 'A'}).json()['id']}"

def test_missing_configuration(groq, monkeypatch):
    c, url = project("g1@x.com")
    monkeypatch.setenv("GROQ_API_KEY", "your_groq_api_key_here")
    r = c.post(url + "/smart", json={"prompt": "blink an LED please"})
    assert r.status_code == 503 and "GROQ_API_KEY" in r.json()["detail"] and not SEEN

@pytest.mark.parametrize("status,code,text", [(401, 503, "API key"), (429, 429, "7 s"), (404, 503, "model"), (500, 503, "HTTP 500")])
def test_provider_errors_no_retry(groq, status, code, text):
    c, url = project(f"g{status}@x.com"); REPLY["status"] = status
    r = c.post(url + "/smart", json={"prompt": "blink an LED please"})
    assert r.status_code == code and text in r.json()["detail"] and "test-key" not in r.text and len(SEEN) == 1

def test_request_and_validation(groq):
    c, url = project("g2@x.com")
    REPLY["content"] = json.dumps({"components": [{"key": "R", "component_id": "Device:R", "x_mm": 9999, "y_mm": 1}, {"key": "Z", "component_id": "Fake:Z"}, "junk"],
                                   "nets": [{"name": "A", "pins": ["R.1", "R.2", "R.9", "U9.1"]}], "moves": [{"ref": "R1", "x_mm": 1, "y_mm": 1}]})
    got = c.post(url + "/smart", json={"prompt": "add a resistor"}).json()
    assert len(got["components"]) == 1 and got["components"][0]["x_mm"] <= 100 and len(got["nets"][0]["pins"]) == 2 and got["moves"] == []
    path, auth, body = SEEN[0]
    assert path == "/chat/completions" and auth == "Bearer test-key" and body["model"] == "test-model" and body["max_completion_tokens"] == 3000
    assert c.get(url + "/design").json()["components"] == []  # proposal only
    for bad in ["not json", "[1]"]:
        REPLY["content"] = bad
        assert c.post(url + "/smart", json={"prompt": "add a resistor"}).status_code == 503

def test_cannot_merge_existing_nets():
    part = lambda u, r: {"uuid": u, "ref": r, "component_id": "Device:R"}
    d = {"board": {"width_mm": 50, "height_mm": 50}, "components": [part("a", "R1"), part("b", "R2")],
         "nets": [{"name": "VCC", "pins": ["a:1", "b:1"]}, {"name": "GND", "pins": ["a:2", "b:2"]}]}
    assert ai.validate({"nets": [{"name": "X", "pins": ["R1.1", "R2.2"]}]}, main.PARTS, d)["nets"] == []

def test_explain_and_editor_makes_no_ai_calls(groq):
    c, url = project("g3@x.com")
    d = c.get(url + "/design").json()
    d["components"] = [{"uuid": "a", "ref": "R1", "component_id": "Device:R", "x_mm": 5, "y_mm": 5}]
    c.put(url + "/design", json=d); c.post(url + "/check"); c.get(url + "/export/bom")
    assert not SEEN
    REPLY["content"] = '{"explanation":"Pin open.","fix":"Wire it."}'
    assert c.post(url + "/explain", json={"source": "ERC", "type": "pin_not_connected", "message": "Pin not connected"}).json()["fix"] == "Wire it."
    assert len(SEEN) == 1
