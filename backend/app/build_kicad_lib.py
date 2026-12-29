"""Snapshot the real KiCad symbol and footprint of every part into kicad_lib.json.
python -m app.build_kicad_lib SYMBOL_DIR FOOTPRINT_DIR   (run from backend)
"""
import json, sys
from pathlib import Path
from .sexp import Q, parse, dump

here = Path(__file__).parent
sym_dir, fp_dir = map(Path, sys.argv[1:])
kids = lambda n, k: [c for c in n[1:] if isinstance(c, list) and c[0] == k]
out, libs = {}, {}
for part in json.loads((here / "components.json").read_text("utf-8")):
    lib, name = part["id"].split(":")
    if lib not in libs:
        libs[lib] = {s[1]: s for s in kids(parse((sym_dir / f"{lib}.kicad_sym").read_text("utf-8")), "symbol")}
    sym = libs[lib][name]
    if kids(sym, "extends"):
        base = libs[lib][kids(sym, "extends")[0][1]]
        own = {p[1]: p for p in kids(sym, "property")}
        body = []
        for c in base[2:]:
            if isinstance(c, list) and c[0] == "property": c = own.pop(c[1], c)
            if isinstance(c, list) and c[0] == "symbol": c = [c[0], Q(c[1].replace(base[1], name, 1)), *c[2:]]
            body.append(c)
        sym = ["symbol", Q(name), *body, *own.values()]
    sym = ["symbol", Q(part["id"]), *sym[2:]]
    fp_lib, fp = part["footprint"]["ref"].split(":")
    out[part["id"]] = {"symbol": dump(sym), "footprint": (fp_dir / f"{fp_lib}.pretty" / f"{fp}.kicad_mod").read_text("utf-8")}
(here / "kicad_lib.json").write_text(json.dumps(out, separators=(",", ":")), "utf-8")
print(len(out), "parts")
