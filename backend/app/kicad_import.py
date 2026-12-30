"""Import parts from KiCad 7+ libraries.
python -m app.kicad_import SYMBOL_DIR FOOTPRINT_DIR Lib:Name[=FpLib:Fp][@Category] ...
"""
import json, re, sys
from functools import lru_cache
from pathlib import Path

OUT = Path(__file__).with_name("components.json")

def parse(text):
    stack = [[]]
    for tok in re.findall(r'"(?:\\.|[^"\\])*"|[()]|[^\s()"]+', text):
        if tok == "(": stack.append([])
        elif tok == ")": node = stack.pop(); stack[-1].append(node)
        else: stack[-1].append(tok[1:-1].replace('\\"', '"') if tok[0] == '"' else tok)
    return stack[0][0]

def kids(node, key): return [c for c in node[1:] if isinstance(c, list) and c and c[0] == key]
def one(node, key, default=None):
    found = kids(node, key)
    return found[0][1] if found else default
def walk(node, key):
    for c in node:
        if isinstance(c, list):
            if c and c[0] == key: yield c
            yield from walk(c, key)

def footprint(fp_dir, ref):
    lib, name = ref.split(":")
    mod = parse((Path(fp_dir) / f"{lib}.pretty" / f"{name}.kicad_mod").read_text("utf-8"))
    pads = []
    for p in kids(mod, "pad"):
        at, size = kids(p, "at")[0], kids(p, "size")[0]
        pads.append({"n": p[1], "shape": p[3], "x": float(at[1]), "y": float(at[2]),
                     "rot": float(at[3]) if len(at) > 3 else 0, "w": float(size[1]), "h": float(size[2]), "thru": "thru_hole" in p[2],
                     "drill": next((float(v) for v in (kids(p, "drill") or [[]])[0][1:] if isinstance(v, str) and v != "oval"), 0)})
    return {"ref": ref, "pads": pads, "model": one(mod, "model")}

@lru_cache(maxsize=None)
def library(path):  # parse each big library file only once
    return {s[1]: s for s in kids(parse(Path(path).read_text("utf-8")), "symbol")}

def component(sym_dir, fp_dir, spec):
    spec, _, category = spec.partition("@")
    spec, _, fp = spec.partition("=")
    lib, name = spec.split(":")
    print("Reading", spec, flush=True)
    symbols = library(str(Path(sym_dir) / f"{lib}.kicad_sym"))
    sym = symbols[name]
    base = symbols[one(sym, "extends")] if kids(sym, "extends") else sym
    props = {p[1]: p[2] for s in (base, sym) for p in kids(s, "property")}
    pins = {one(p, "number"): {"number": one(p, "number"), "name": one(p, "name"), "type": p[1]}
            for p in walk(base, "pin")}
    fp = fp or props.get("Footprint", "")
    return {"id": spec, "name": name, "category": category or lib,
            "reference": props.get("Reference", "U"),
            "description": props.get("Description") or props.get("ki_description", ""),
            "keywords": props.get("ki_keywords", ""), "datasheet": props.get("Datasheet", ""),
            "manufacturer": None, "pins": list(pins.values()),
            "footprint": footprint(fp_dir, fp) if fp else None,
            "source": "KiCad library"}

if __name__ == "__main__":
    sym_dir, fp_dir, *specs = sys.argv[1:]
    parts = {c["id"]: c for c in json.loads(OUT.read_text("utf-8"))} if OUT.exists() else {}
    for spec in specs:
        try:
            c = component(sym_dir, fp_dir, spec); parts[c["id"]] = c
        except (KeyError, FileNotFoundError, ValueError) as e:
            print("SKIPPED", spec, repr(e))
    OUT.write_text(json.dumps(list(parts.values()), separators=(",", ":")), "utf-8")
    print(len(parts), "components")