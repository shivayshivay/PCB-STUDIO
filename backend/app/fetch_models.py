"""Copy KiCad VRML models for every library part into the frontend.
python -m app.fetch_models FOOTPRINT_DIR MODEL_DIR   (run from backend)
"""
import json, shutil, sys
from pathlib import Path
from .kicad_import import OUT, parse, kids, footprint

fp_dir, model_dir = map(Path, sys.argv[1:])
dest = OUT.parents[2] / "frontend" / "public" / "models"
dest.mkdir(parents=True, exist_ok=True)
parts = json.loads(OUT.read_text("utf-8"))
for c in parts:
    lib, name = c["footprint"]["ref"].split(":")
    c["footprint"], c["model3d"] = footprint(fp_dir, c["footprint"]["ref"]), None
    for m in kids(parse((fp_dir / f"{lib}.pretty" / f"{name}.kicad_mod").read_text("utf-8")), "model")[:1]:
        stem = Path(m[1]).stem
        found = next(model_dir.rglob(stem + ".wrl"), None)
        if not found:
            print("NO MODEL", c["id"]); continue
        shutil.copy(found, dest / f"{stem}.wrl")
        xyz = lambda k: [float(v) for v in kids(m, k)[0][1][1:]]
        c["model3d"] = {"url": f"/models/{stem}.wrl", "offset": xyz("offset"), "scale": xyz("scale"), "rotate": xyz("rotate")}
OUT.write_text(json.dumps(parts, separators=(",", ":")), "utf-8")
