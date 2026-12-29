import copy, hashlib, json, logging, re, secrets, time
from pathlib import Path
import bcrypt
from fastapi import FastAPI, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select, delete
from dotenv import load_dotenv
load_dotenv(Path(__file__).parents[1] / ".env")  # real environment variables win
from .db import Base, engine, Session, User, Login, Project, Version
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool
from . import kicad, exporter, ai, manual
from datetime import timezone

Base.metadata.create_all(engine)
app = FastAPI(title="PCB Design Studio API")

@app.get("/health")
def health():
    return {
        "status": "ok",
        "service": "PCB Studio Backend"
    }
logger = logging.getLogger(__name__)
# uvicorn's --log-level does not configure application loggers, so attach a handler here
_app_log = logging.getLogger(__package__)
if not _app_log.handlers:
    _handler = logging.StreamHandler()
    _handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s"))
    _app_log.addHandler(_handler)
    _app_log.setLevel(logging.INFO)
HITS: dict = {}
def limit(key, n, seconds):  # in-memory: per server process
    recent = [t for t in HITS.get(key, []) if t > time.time() - seconds]
    if len(recent) >= n:
        raise HTTPException(429, "Too many attempts. Wait and try again.")
    HITS[key] = recent + [time.time()]

@app.exception_handler(RequestValidationError)
def invalid(request, exc):
    return JSONResponse({"detail": [{"msg": e["msg"]} for e in exc.errors()]}, status_code=422)

@app.exception_handler(Exception)
def crashed(request, exc):  # show the real cause on screen instead of "Internal Server Error"
    logger.exception("Request failed: %s", request.url.path)
    return JSONResponse({"detail": f"Server error: {type(exc).__name__}: {exc}"[:400]}, status_code=500)

@app.middleware("http")
async def size_limit(request, call_next):
    if request.method in ("POST", "PUT", "PATCH"):
        if len(await request.body()) > 2_000_000:
            return JSONResponse({"detail": "Request too large"}, status_code=413)
    return await call_next(request)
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
    model_config = {"allow_inf_nan": False}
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
    limit("login:" + b.email.lower(), 8, 300)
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
    s.execute(delete(Version).where(Version.project_id == p.id))
    s.delete(p); s.commit()

PARTS = {c["id"]: c for c in json.loads(Path(__file__).with_name("components.json").read_text("utf-8"))}

class Placement(BaseModel):
    model_config = {"allow_inf_nan": False}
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
    model_config = {"allow_inf_nan": False}
    uuid: str
    ref: str = Field(min_length=1, max_length=16)
    component_id: str
    value: str = Field("", max_length=80)
    x_mm: float
    y_mm: float
    rot_deg: int = 0
    side: str = Field("front", pattern="^(front|back)$")
    sx: float = 0
    sy: float = 0

class Net(BaseModel):
    name: str
    pins: list[str] = Field(max_length=2000)

class Track(BaseModel):
    model_config = {"allow_inf_nan": False}
    uuid: str
    layer: str = Field(pattern=r"^[FB]\.Cu$")
    width_mm: float = Field(gt=0, le=10)
    pin: str
    points: list[tuple[float, float]] = Field(min_length=2, max_length=500)

class Via(BaseModel):
    model_config = {"allow_inf_nan": False}
    uuid: str
    x_mm: float
    y_mm: float
    size_mm: float = Field(gt=0, le=10)
    drill_mm: float = Field(gt=0, le=10)

class Text(BaseModel):
    model_config = {"allow_inf_nan": False}
    uuid: str
    x_mm: float
    y_mm: float
    layer: str = Field(pattern=r"^[FB]\.SilkS$")
    text: str = Field(min_length=1, max_length=80)

class Outline(BaseModel):
    model_config = {"allow_inf_nan": False}
    width_mm: float = Field(gt=0, le=500)
    height_mm: float = Field(gt=0, le=500)
    radius_mm: float = Field(0, ge=0, le=250)

class Design(BaseModel):
    model_config = {"allow_inf_nan": False}
    revision: int
    board: Outline
    components: list[Comp] = Field(max_length=1000)
    nets: list[Net] = Field([], max_length=2000)
    no_connect: list[str] = Field([], max_length=2000)
    tracks: list[Track] = Field([], max_length=5000)
    vias: list[Via] = Field([], max_length=2000)
    texts: list[Text] = Field([], max_length=500)

def full(data):
    return {"revision": 0, "nets": [], "no_connect": [], "tracks": [], "vias": [], "texts": [], **data}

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
    if len(b.no_connect) != len(set(b.no_connect)) or not set(b.no_connect) <= pins or set(b.no_connect) & set(used):
        raise HTTPException(422, "Invalid intentional no-connect pin list")
    if not all(t.pin in used for t in b.tracks):
        raise HTTPException(422, "Track has no net")
    last = s.scalar(select(Version).where(Version.project_id == p.id).order_by(Version.created_at.desc()).limit(1))
    if p.data.get("components") and (not last or time.time() - last.created_at.replace(tzinfo=timezone.utc).timestamp() > 300):
        snapshot(s, p)
    p.data = {**p.data, **b.model_dump(mode="json"), "revision": b.revision + 1}
    s.commit()
    return {"revision": b.revision + 1}

@app.post("/api/projects/{pid}/check")
async def run_checks(p=Depends(owned)):
    d = full(p.data)
    if not d["components"]:
        raise HTTPException(422, "Add components before running checks")
    try:
        started = time.monotonic()
        logger.info("Check started: project=%s revision=%s", p.id, d["revision"])
        result = await run_in_threadpool(kicad.check, d)
        logger.info("Check finished: project=%s findings=%s in %.1f s", p.id, len(result["issues"]), time.monotonic() - started)
        return {**result, "revision": d["revision"]}
    except kicad.CheckFailure as e:
        raise HTTPException(503, {
            "code": e.code, "phase": e.phase, "message": e.message,
            "stdout": e.stdout, "stderr": e.stderr,
        })
    except kicad.Unavailable as e:
        raise HTTPException(503, {
            "code": "kicad_unavailable", "phase": "configuration", "message": str(e),
            "stdout": "", "stderr": "",
        })
    except Exception as e:
        logger.exception("Unexpected failure during ERC/DRC for project %s", p.id)
        raise HTTPException(500, {
            "code": "check_failed", "phase": "internal",
            "message": f"Unexpected error while running KiCad checks: {e}",
            "stdout": "", "stderr": "",
        })


@app.get("/api/settings/kicad")
def get_kicad_settings(u=Depends(current)):
    try:
        path, version = kicad.cli_info()
        return {"available": True, "path": path, "version": version, "error": ""}
    except kicad.Unavailable as e:
        return {"available": False, "path": "", "version": "", "error": str(e)}


class KiCadSetting(BaseModel):
    path: str = Field("", max_length=1024)


@app.put("/api/settings/kicad")
def set_kicad_settings(b: KiCadSetting, u=Depends(current)):
    try:
        path, version = kicad.configure_cli(b.path)
        return {"available": True, "path": path, "version": version, "error": ""}
    except kicad.Unavailable as e:
        raise HTTPException(422, str(e))

def safe_name(name):
    return re.sub(r"[^A-Za-z0-9_-]+", "_", name).strip("_")[:60] or "project"

class Import(BaseModel):
    name: str = Field(min_length=1, max_length=80, pattern=r"\S")
    design: Design

@app.post("/api/projects/import", status_code=201)
def import_project(b: Import, u=Depends(current), s=Depends(db)):
    p = Project(user_id=u.id, name=b.name.strip(), data={"schema": 1, "board": b.design.board.model_dump(), "components": []})
    s.add(p); s.flush()
    put_design(b.design.model_copy(update={"revision": 0}), p, s)
    return out(p)

@app.get("/api/projects/{pid}/export/{kind}")
def export(kind: str, p=Depends(owned)):
    d, name = full(p.data), safe_name(p.name)
    try:
        if kind == "json":
            body, ext, media = json.dumps({"name": p.name, "design": d}, indent=1).encode(), "pcbstudio.json", "application/json"
        elif kind == "bom":
            body, ext, media = exporter.bom(d, PARTS), "bom.csv", "text/csv"
        elif kind == "bom-pdf":
            body, ext, media = manual.bom_pdf(d, p.name, PARTS), "bom.pdf", "application/pdf"
        elif kind == "manual":
            meta = {**{key: p.data.get(key) for key in ("description", "purpose", "design_date", "version")},
                    "created_at": p.created_at.isoformat() if p.created_at else ""}
            body, ext, media = manual.manual(d, p.name, PARTS, project_meta=meta), "manual.pdf", "application/pdf"
        elif kind == "kicad":
            body, ext, media = exporter.kicad_zip(d, name), "kicad.zip", "application/zip"
        elif kind == "gerbers":
            body, ext, media = exporter.gerber_zip(d, name), "gerbers.zip", "application/zip"
        elif kind == "package":
            meta = {**{key: p.data.get(key) for key in ("description", "purpose", "design_date", "version")},
                    "created_at": p.created_at.isoformat() if p.created_at else ""}
            body, ext, media = exporter.project_package(d, name, p.name, PARTS, project_meta=meta), "project-package.zip", "application/zip"
        else:
            raise HTTPException(404, "Unknown export format")
    except kicad.Unavailable as e:
        raise HTTPException(503, f"Export not created. {e}")
    except exporter.Blocked as e:
        raise HTTPException(422, str(e))
    return Response(body, media_type=media, headers={"Content-Disposition": f'attachment; filename="{name}.{ext}"'})

def snapshot(s, p):
    s.add(Version(project_id=p.id, data=full(p.data)))
    s.flush()
    old = s.scalars(select(Version).where(Version.project_id == p.id).order_by(Version.created_at.desc()).offset(50))
    for v in old: s.delete(v)

@app.get("/api/projects/{pid}/versions")
def versions(p=Depends(owned), s=Depends(db)):
    q = select(Version).where(Version.project_id == p.id).order_by(Version.created_at.desc())
    return [{"id": v.id, "created_at": v.created_at.isoformat()[:19] + "Z", "components": len(v.data["components"])} for v in s.scalars(q)]

@app.post("/api/projects/{pid}/versions/{vid}/restore")
def restore(vid: str, p=Depends(owned), s=Depends(db)):
    v = s.get(Version, vid)
    if not v or v.project_id != p.id:
        raise HTTPException(404, "Version not found")
    snapshot(s, p)
    p.data = {**v.data, "revision": full(p.data)["revision"] + 1}
    s.commit()
    return full(p.data)

class Prompt(BaseModel):
    prompt: str = Field(min_length=10, max_length=2000)

BUSY: set = set()

def ask_ai(user_id, call):
    if user_id in BUSY:
        raise HTTPException(409, "An AI request is already running.")
    try:
        ai.settings()
        limit("ai:" + user_id, 10, 3600)
        BUSY.add(user_id)
        try:
            return call()
        finally:
            BUSY.discard(user_id)
    except ai.AIError as e:
        raise HTTPException(e.status, str(e))

@app.post("/api/projects/{pid}/smart")
def smart(b: Prompt, p=Depends(owned)):
    d = full(p.data)
    return ask_ai(p.user_id, lambda: ai.validate(ai.propose(b.prompt, PARTS, d), PARTS, d))

class Finding(BaseModel):
    source: str = Field(max_length=10)
    type: str = Field(max_length=80)
    message: str = Field(max_length=300)
    detail: str = Field("", max_length=600)

@app.post("/api/projects/{pid}/explain")
def explain(b: Finding, p=Depends(owned)):
    return ask_ai(p.user_id, lambda: ai.explain(b.model_dump()))