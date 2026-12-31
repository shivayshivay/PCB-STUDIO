import copy, hashlib, json, re, secrets, time, os, urllib.request, urllib.error
from pathlib import Path
import bcrypt
from fastapi import FastAPI, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select, delete
from .db import Base, engine, Session, User, Login, Project

Base.metadata.create_all(engine)
app = FastAPI(title="PCB Design Studio API")
TTL = 7 * 86400
sha = lambda t: hashlib.sha256(t.encode()).hexdigest()

def db():
    with Session() as s:
        yield s

class Credentials(BaseModel):
    email: str = Field(pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$", max_length=254)
    password: str = Field(min_length=8, max_length=72)

class Register(Credentials):
    name: str = Field(min_length=1, max_length=80)

class Profile(BaseModel):
    name: str = Field(min_length=1, max_length=80)

class NewProject(BaseModel):
    name: str = Field(min_length=1, max_length=80, pattern=r"\S")
    width_mm: float = Field(100, gt=0, le=500)
    height_mm: float = Field(80, gt=0, le=500)

class Patch(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=80, pattern=r"\S")
    saved: bool | None = None

def current(req: Request, s=Depends(db)) -> User:
    row = s.get(Login, sha(req.cookies.get("sid", "")))
    if not row or row.expires < time.time():
        raise HTTPException(401, "Sign in required")
    return s.get(User, row.user_id)

def me_out(u): return {"name": u.name, "email": u.email}

def out(p):
    return {"id": p.id, "name": p.name, "saved": p.saved, **p.data["board"],
            "created_at": p.created_at.isoformat()[:19] + "Z",
            "updated_at": p.updated_at.isoformat()[:19] + "Z"}

def sign_in(s, res, u):
    token = secrets.token_urlsafe(32)
    s.add(Login(token_hash=sha(token), user_id=u.id, expires=time.time() + TTL))
    s.commit()
    res.set_cookie("sid", token, max_age=TTL, httponly=True, samesite="lax")
    return me_out(u)

@app.post("/api/auth/register", status_code=201)
def register(b: Register, res: Response, s=Depends(db)):
    email = b.email.lower()
    if s.scalar(select(User).where(User.email == email)):
        raise HTTPException(409, "Email already registered")
    u = User(email=email, name=b.name,
             password_hash=bcrypt.hashpw(b.password.encode()[:72], bcrypt.gensalt()).decode())
    s.add(u); s.flush()
    return sign_in(s, res, u)

@app.post("/api/auth/login")
def login(b: Credentials, res: Response, s=Depends(db)):
    u = s.scalar(select(User).where(User.email == b.email.lower()))
    if not u or not bcrypt.checkpw(b.password.encode()[:72], u.password_hash.encode()):
        raise HTTPException(401, "Wrong email or password")
    return sign_in(s, res, u)

@app.post("/api/auth/logout", status_code=204)
def logout(req: Request, res: Response, s=Depends(db)):
    s.execute(delete(Login).where(Login.token_hash == sha(req.cookies.get("sid", ""))))
    s.commit()
    res.delete_cookie("sid")

@app.get("/api/me")
def me(u=Depends(current)): return me_out(u)

@app.patch("/api/me")
def rename_me(b: Profile, u=Depends(current), s=Depends(db)):
    row = s.get(User, u.id); row.name = b.name; s.commit()
    return me_out(row)

def owned(pid: str, u=Depends(current), s=Depends(db)) -> Project:
    p = s.get(Project, pid)
    if not p or p.user_id != u.id:
        raise HTTPException(404, "Project not found")
    return p

@app.get("/api/projects")
def projects(u=Depends(current), s=Depends(db)):
    q = select(Project).where(Project.user_id == u.id).order_by(Project.updated_at.desc())
    return [out(p) for p in s.scalars(q)]

@app.post("/api/projects", status_code=201)
def create(b: NewProject, u=Depends(current), s=Depends(db)):
    p = Project(user_id=u.id, name=b.name.strip(), data={
        "schema": 1, "board": {"width_mm": b.width_mm, "height_mm": b.height_mm},
        "components": [], "nets": []})
    s.add(p); s.commit()
    return out(p)

@app.patch("/api/projects/{pid}")
def update(b: Patch, p=Depends(owned), s=Depends(db)):
    for k, v in b.model_dump(exclude_none=True).items():
        setattr(p, k, v.strip() if k == "name" else v)
    s.commit()
    return out(p)

@app.post("/api/projects/{pid}/duplicate", status_code=201)
def duplicate(p=Depends(owned), s=Depends(db)):
    c = Project(user_id=p.user_id, name=f"{p.name[:73]} (copy)", data=copy.deepcopy(p.data))
    s.add(c); s.commit()
    return out(c)

@app.delete("/api/projects/{pid}", status_code=204)
def remove(p=Depends(owned), s=Depends(db)):
    s.delete(p); s.commit()

PARTS = {c["id"]: c for c in json.loads(Path(__file__).with_name("components.json").read_text("utf-8"))}


class AIDesignRequest(BaseModel):
    idea: str = Field(min_length=12, max_length=6000)

@app.post("/api/projects/{pid}/ai-design")
def ai_design(b: AIDesignRequest, p=Depends(owned)):
    """Generate a reviewable PCB draft from a plain-language idea using Groq."""
    api_key = os.getenv("GROQ_API_KEY", "").strip()
    if not api_key:
        raise HTTPException(503, "AI design is not configured. Add GROQ_API_KEY to the backend .env file.")
    board = p.data.get("board", {})
    width = float(board.get("width_mm", 100))
    height = float(board.get("height_mm", 80))
    catalog = [{
        "id": c["id"], "name": c["name"], "description": c["description"],
        "footprint": c.get("footprint", {}).get("ref"),
        "pins": [{"number": pin["number"], "name": pin["name"], "type": pin["type"]} for pin in c["pins"]]
    } for c in PARTS.values() if c.get("footprint")]
    prompt = f"""You are an electronics design assistant. Convert the user's idea into a conservative, reviewable PCB design draft.
Use ONLY the exact component IDs and pin numbers in the supplied catalog. Do not invent components, pin numbers, footprints, electrical ratings, or connections.
Return one JSON object only with keys:
"summary" (string), "assumptions" (array of strings), "warnings" (array of strings),
"components" (array of objects: component_id, x_mm, y_mm, rot_deg),
"nets" (array of objects: name, pins; pins are strings like "U1:1").
Use reference prefixes based on catalog component IDs: MCU/ESP32 -> U, connectors -> J, resistors -> R, capacitors -> C, LEDs -> D, transistors -> Q, diodes -> D, switches -> SW, regulators -> U, other ICs -> U, relay -> K.
Place components within a {width} mm by {height} mm board with at least 3 mm edge clearance. Keep related parts close, avoid overlap, put connectors near edges, and place decoupling capacitors near IC power pins.
Use reasonable default circuit topology. If required components or electrical details are missing, state that in warnings/assumptions and do not fabricate. Connect only pins whose relationship is clear. Include power and ground nets only when pin names/types support them. Do not claim the board is electrically verified or routed.
Limit to 60 components and 80 nets.
Available component catalog:
{json.dumps(catalog, separators=(',',':'))}
User idea:
{b.idea}"""
    payload = {
        "model": os.getenv("GROQ_MODEL", "llama-3.3-70b-versatile"),
        "temperature": 0.15,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": "Return valid JSON only. Follow the allowed catalog strictly."},
            {"role": "user", "content": prompt}
        ]
    }
    req = urllib.request.Request(
        "https://api.groq.com/openai/v1/chat/completions",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
        method="POST"
    )
    try:
        with urllib.request.urlopen(req, timeout=90) as response:
            raw = json.loads(response.read().decode("utf-8"))
        content = raw["choices"][0]["message"]["content"]
        generated = json.loads(content)
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", "replace")[:500]
        raise HTTPException(502, f"AI provider error ({e.code}): {detail}")
    except (urllib.error.URLError, TimeoutError):
        raise HTTPException(502, "Could not reach the AI provider. Check backend internet access.")
    except (KeyError, IndexError, TypeError, json.JSONDecodeError):
        raise HTTPException(502, "AI returned an invalid design response. Please try a more specific idea.")

    proposed = generated.get("components")
    proposed_nets = generated.get("nets")
    if not isinstance(proposed, list) or not proposed or len(proposed) > 60 or not isinstance(proposed_nets, list) or len(proposed_nets) > 80:
        raise HTTPException(422, "AI did not return a usable component and net list. Please refine the idea.")

    components, refs, ref_to_comp, ref_to_part = [], set(), {}, {}
    prefix_counts = {}
    margin = min(3.0, width / 10, height / 10)
    for item in proposed:
        if not isinstance(item, dict) or item.get("component_id") not in PARTS:
            raise HTTPException(422, "AI selected a component outside the available library.")
        part = PARTS[item["component_id"]]
        if not part.get("footprint"):
            raise HTTPException(422, f"{part['name']} has no PCB footprint.")
        prefix = part["reference"]
        prefix_counts[prefix] = prefix_counts.get(prefix, 0) + 1
        ref = f"{prefix}{prefix_counts[prefix]}"
        x = float(item.get("x_mm", width / 2))
        y = float(item.get("y_mm", height / 2))
        if not (margin <= x <= width - margin and margin <= y <= height - margin):
            raise HTTPException(422, f"AI placed {ref} outside the board safe area. Increase board size or retry.")
        uid = secrets.token_hex(16)
        component = {
            "uuid": uid, "ref": ref, "component_id": part["id"],
            "x_mm": round(x, 3), "y_mm": round(y, 3),
            "rot_deg": int(item.get("rot_deg", 0)) % 360,
            "side": "front", "sx": round(x, 3), "sy": round(y, 3)
        }
        components.append(component)
        refs.add(ref); ref_to_comp[ref] = uid; ref_to_part[ref] = part

    nets, claimed = [], set()
    for net in proposed_nets:
        if not isinstance(net, dict) or not isinstance(net.get("pins"), list):
            continue
        pins = []
        for token in net["pins"]:
            if not isinstance(token, str) or ":" not in token:
                continue
            ref, number = token.split(":", 1)
            if ref not in ref_to_comp or number not in {x["number"] for x in ref_to_part[ref]["pins"]}:
                raise HTTPException(422, f"AI connected an unknown pin ({token}). Please retry.")
            key = f"{ref_to_comp[ref]}:{number}"
            if key in claimed:
                raise HTTPException(422, f"AI assigned pin {token} to more than one net. Please retry.")
            pins.append(key)
        if len(pins) >= 2:
            claimed.update(pins)
            nets.append({"name": str(net.get("name", f"N{len(nets)+1}"))[:40], "pins": pins})

    return {
        "summary": str(generated.get("summary", "AI generated a PCB draft."))[:1200],
        "assumptions": generated.get("assumptions", [])[:20] if isinstance(generated.get("assumptions", []), list) else [],
        "warnings": generated.get("warnings", [])[:20] if isinstance(generated.get("warnings", []), list) else [],
        "design": {
            "revision": full(p.data)["revision"],
            "board": {"width_mm": width, "height_mm": height},
            "components": components, "nets": nets, "tracks": [], "vias": [], "texts": []
        }
    }


class Placement(BaseModel):
    component_id: str
    x_mm: float = Field(ge=0, le=500)
    y_mm: float = Field(ge=0, le=500)

@app.get("/api/components")
def components(q: str = "", category: str = "", u=Depends(current)):
    words = q.lower().split()
    def text(c):
        return " ".join([c["id"], c["description"], c["keywords"]] + [p["name"] for p in c["pins"]]).lower()
    return [c for c in PARTS.values()
            if (not category or c["category"] == category) and all(w in text(c) for w in words)]

@app.get("/api/projects/{pid}/components")
def placed(p=Depends(owned)):
    return p.data["components"]

@app.post("/api/projects/{pid}/components", status_code=201)
def place(b: Placement, p=Depends(owned), s=Depends(db)):
    part = PARTS.get(b.component_id)
    if not part:
        raise HTTPException(404, "Component not found")
    if not part["footprint"]:
        raise HTTPException(422, "Component has no footprint")
    board, items = p.data["board"], p.data["components"]
    if b.x_mm > board["width_mm"] or b.y_mm > board["height_mm"]:
        raise HTTPException(422, "Position is outside the board")
    prefix = part["reference"]
    used = [int(c["ref"][len(prefix):]) for c in items if re.fullmatch(re.escape(prefix) + r"\d+", c["ref"])]
    item = {"uuid": secrets.token_hex(16), "ref": f"{prefix}{max(used, default=0) + 1}",
            "component_id": part["id"], "x_mm": b.x_mm, "y_mm": b.y_mm, "rot_deg": 0, "side": "front"}
    p.data = {**p.data, "components": items + [item]}
    s.commit()
    return item

@app.delete("/api/projects/{pid}/components/{cid}", status_code=204)
def unplace(cid: str, p=Depends(owned), s=Depends(db)):
    rest = [c for c in p.data["components"] if c["uuid"] != cid]
    if len(rest) == len(p.data["components"]):
        raise HTTPException(404, "Component not in project")
    p.data = {**p.data, "components": rest}
    s.commit()

class Comp(BaseModel):
    uuid: str
    ref: str = Field(min_length=1, max_length=16)
    component_id: str
    x_mm: float
    y_mm: float
    rot_deg: int = 0
    side: str = Field("front", pattern="^(front|back)$")
    sx: float = 0
    sy: float = 0

class Net(BaseModel):
    name: str
    pins: list[str]

class Track(BaseModel):
    uuid: str
    layer: str = Field(pattern=r"^[FB]\.Cu$")
    width_mm: float = Field(gt=0, le=10)
    pin: str
    points: list[tuple[float, float]] = Field(min_length=2, max_length=500)

class Via(BaseModel):
    uuid: str
    x_mm: float
    y_mm: float
    size_mm: float = Field(gt=0, le=10)
    drill_mm: float = Field(gt=0, le=10)

class Text(BaseModel):
    uuid: str
    x_mm: float
    y_mm: float
    layer: str = Field(pattern=r"^[FB]\.SilkS$")
    text: str = Field(min_length=1, max_length=80)

class Outline(BaseModel):
    width_mm: float = Field(gt=0, le=500)
    height_mm: float = Field(gt=0, le=500)

class Design(BaseModel):
    revision: int
    board: Outline
    components: list[Comp] = Field(max_length=1000)
    nets: list[Net] = []
    tracks: list[Track] = []
    vias: list[Via] = []
    texts: list[Text] = []

def full(data):
    return {"revision": 0, "nets": [], "tracks": [], "vias": [], "texts": [], **data}

@app.get("/api/projects/{pid}/design")
def get_design(p=Depends(owned)):
    d = full(p.data)
    d["components"] = [{"sx": 30 + 40 * (i % 5), "sy": 30 + 40 * (i // 5), **c} for i, c in enumerate(d["components"])]
    return d

@app.put("/api/projects/{pid}/design")
def put_design(b: Design, p=Depends(owned), s=Depends(db)):
    if b.revision != full(p.data)["revision"]:
        raise HTTPException(409, "Design changed elsewhere. Reload before saving.")
    pins, refs, ids = set(), set(), set()
    for c in b.components:
        if c.component_id not in PARTS or c.ref in refs or c.uuid in ids:
            raise HTTPException(422, f"Invalid or duplicate component {c.ref}")
        refs.add(c.ref); ids.add(c.uuid)
        pins |= {f"{c.uuid}:{x['number']}" for x in PARTS[c.component_id]["pins"]}
    used = [x for n in b.nets for x in n.pins]
    if len(used) != len(set(used)) or not set(used) <= pins:
        raise HTTPException(422, "Invalid net connections")
    if not all(t.pin in used for t in b.tracks):
        raise HTTPException(422, "Track has no net")
    p.data = {**p.data, **b.model_dump(mode="json"), "revision": b.revision + 1}
    s.commit()
    return {"revision": b.revision + 1}
