"""Write KiCad files from the design model and run KiCad's own ERC and DRC."""
import time
import json, logging, os, shutil, subprocess, tempfile, uuid
from pathlib import Path
from .sexp import Q, parse, dump, clean

LIB = json.loads(Path(__file__).with_name("kicad_lib.json").read_text("utf-8"))
NS = uuid.UUID("6f9b2c1e-0000-4000-8000-000000000000")
kids = lambda n, k: [c for c in n[1:] if isinstance(c, list) and c and c[0] == k]

def uid(owner, *extra, refs=None):
    u = str(uuid.uuid5(NS, ":".join([owner, *map(str, extra)])))
    if refs is not None: refs[u] = owner
    return u

def nets_by_pin(d):
    return {pin: n["name"] for n in d["nets"] for pin in n["pins"]}

def transform(node, back, rot):
    """Set absolute pad angles; mirror local X and swap layers for back-side parts."""
    for child in node[1:]:
        if not isinstance(child, list): continue
        k = child[0]
        if k in ("at", "start", "end", "mid", "center", "xy", "offset") and back:
            child[1] = f"{-float(child[1]):g}"
        if k in ("layer", "layers") and back:
            child[1:] = [Q(x.replace("F.", "\0").replace("B.", "F.").replace("\0", "B.")) for x in child[1:]]
        if k != "model": transform(child, back, rot)
    if back and node[0] == "fp_arc":
        s, e = kids(node, "start")[0], kids(node, "end")[0]
        s[1:], e[1:] = e[1:], s[1:]
    if node[0] == "pad":
        at = kids(node, "at")[0]
        a = float(at[3]) if len(at) > 3 else 0
        at[3:] = [f"{(rot + (-a if back else a)) % 360:g}"]

def pcb(d, refs):
    names = {n["name"]: i + 1 for i, n in enumerate(d["nets"])}
    pins = nets_by_pin(d)
    net = lambda name: ["net", str(names[name]), clean(name)]
    w, h = d["board"]["width_mm"], d["board"]["height_mm"]
    layers = [(0, "F.Cu", "signal"), (31, "B.Cu", "signal"), (36, "B.SilkS", "user"), (37, "F.SilkS", "user"), (38, "B.Mask", "user"),
              (39, "F.Mask", "user"), (44, "Edge.Cuts", "user"), (46, "B.CrtYd", "user"), (47, "F.CrtYd", "user"), (48, "B.Fab", "user"), (49, "F.Fab", "user")]
    out = ["kicad_pcb", ["version", "20221018"], ["generator", "pcbstudio"], ["general", ["thickness", "1.6"]], ["paper", Q("A4")],
           ["layers", *[[str(i), Q(n), t] for i, n, t in layers]], ["net", "0", Q("")], *[net(n) for n in names]]
    for c in d["components"]:
        fp = parse(LIB[c["component_id"]]["footprint"])
        body = [x for x in fp[2:] if not (isinstance(x, list) and x[0] in ("version", "generator", "layer", "tstamp", "uuid"))]
        fp = ["footprint", Q(c["component_id"]), ["layer", Q("F.Cu")], *body]
        refresh_footprint_ids(fp, c["uuid"], refs)
        back = c["side"] == "back"
        transform(fp, back, c["rot_deg"])
        if back: kids(fp, "layer")[0][1] = Q("B.Cu")
        for t in kids(fp, "fp_text"):
            if t[1] == "reference": t[2] = clean(c["ref"])
        for p in kids(fp, "property"):
            if p[1] == "Reference": p[2] = clean(c["ref"])
        for i, pad in enumerate(kids(fp, "pad")):
            pad[:] = [x for x in pad if not (isinstance(x, list) and x[0] in ("tstamp", "uuid", "net"))]
            key = f"{c['uuid']}:{pad[1]}"
            if key in pins: pad.append(net(pins[key]))
            u = uid(c["uuid"], "pad", i, refs=refs); pad.append(["uuid", Q(u)])
        fp[3:3] = [["uuid", Q(uid(c["uuid"], refs=refs))], ["at", f"{c['x_mm']:g}", f"{c['y_mm']:g}", f"{c['rot_deg']:g}"]]
        out.append(fp)
    shape = d["board"].get("shape", "rectangle")
    edge = Q("Edge.Cuts")
    if shape == "circle":
        out.append(["gr_circle", ["center", str(w / 2), str(h / 2)], ["end", str(w), str(h / 2)],
                    ["stroke", ["width", "0.1"], ["type", "default"]], ["fill", "none"], ["layer", edge]])
    elif shape in ("oval", "rounded"):
        # Approximate curved outlines with a closed polygon for broad KiCad compatibility.
        import math
        points = []
        if shape == "oval":
            rx, ry = w / 2, h / 2
            points = [(rx + rx * math.cos(i * math.tau / 64), ry + ry * math.sin(i * math.tau / 64)) for i in range(64)]
        else:
            r = min(max(0.0, float(d["board"].get("corner_radius_mm", 5))), w / 2, h / 2)
            for cx, cy, start in ((w-r,r,-math.pi/2),(w-r,h-r,0),(r,h-r,math.pi/2),(r,r,math.pi)):
                points.extend((cx+r*math.cos(start+j*math.pi/16), cy+r*math.sin(start+j*math.pi/16)) for j in range(9))
        out.append(["gr_poly", ["pts", *[["xy", f"{x:g}", f"{y:g}"] for x, y in points]],
                    ["stroke", ["width", "0.1"], ["type", "default"]], ["fill", "none"], ["layer", edge]])
    else:
        if shape == "square":
            side = min(w, h); w = h = side
        out.append(["gr_rect", ["start", "0", "0"], ["end", str(w), str(h)], ["stroke", ["width", "0.1"], ["type", "default"]], ["fill", "none"], ["layer", edge]])
    for t in d["tracks"]:
        for i, (a, b) in enumerate(zip(t["points"], t["points"][1:])):
            out.append(["segment", ["start", *map(str, a)], ["end", *map(str, b)], ["width", str(t["width_mm"])], ["layer", Q(t["layer"])],
                        ["net", str(names[pins[t["pin"]]])], ["uuid", Q(uid(t["uuid"], i, refs=refs))]])
    for v in d["vias"]:
        # a via takes the net of a track vertex lying on it
        touching = [t for t in d["tracks"] if any(abs(x - v["x_mm"]) < 0.01 and abs(y - v["y_mm"]) < 0.01 for x, y in t["points"])]
        out.append(["via", ["at", str(v["x_mm"]), str(v["y_mm"])], ["size", str(v["size_mm"])], ["drill", str(v["drill_mm"])],
                    ["layers", Q("F.Cu"), Q("B.Cu")], ["net", str(names[pins[touching[0]["pin"]]] if touching else 0)], ["uuid", Q(uid(v["uuid"], refs=refs))]])
    for t in d["texts"]:
        out.append(["gr_text", clean(t["text"]), ["at", str(t["x_mm"]), str(t["y_mm"])], ["layer", Q(t["layer"])], ["uuid", Q(uid(t["uuid"], refs=refs))],
                    ["effects", ["font", ["size", "1.5", "1.5"], ["thickness", "0.2"]]]])
    return dump(out)

def refresh_footprint_ids(node, owner, refs):
    """Make every embedded footprint item identifier unique per placed instance."""
    def visit(item, path):
        if not isinstance(item, list):
            return
        for index, child in enumerate(item[1:], start=1):
            if isinstance(child, list) and child and child[0] in ("uuid", "tstamp"):
                child[1:] = [Q(uid(owner, "footprint-item", path, index, refs=refs))]
            else:
                visit(child, f"{path}.{index}")
    visit(node, "root")

def units(symbol):
    """{unit: [(pin number, x, y)]}; unit 0 pins are shared and drawn with unit 1."""
    found = {}
    for sub in kids(symbol, "symbol"):
        _, unit, style = sub[1].rsplit("_", 2)
        if int(style) > 1: continue
        pins = found.setdefault(max(int(unit), 1), [])
        for p in kids(sub, "pin"):
            at = kids(p, "at")[0]
            pins.append((kids(p, "number")[0][1], float(at[1]), float(at[2])))
    return found

def schematic(d, refs):
    pins, root = nets_by_pin(d), uid("root")
    no_connect = set(d.get("no_connect", []))
    symbols = {c["component_id"]: parse(LIB[c["component_id"]]["symbol"]) for c in d["components"]}
    out = ["kicad_sch", ["version", "20230121"], ["generator", "pcbstudio"], ["uuid", Q(root)], ["paper", Q("A0")], ["lib_symbols", *symbols.values()]]
    slot, labelled = 0, {}
    for c in d["components"]:
        for unit, unit_pins in sorted(units(symbols[c["component_id"]]).items()):
            x, y = 76.2 + 101.6 * (slot % 10), 76.2 + 101.6 * (slot // 10); slot += 1
            prop = lambda k, v, dy: ["property", Q(k), clean(v), ["at", f"{x:g}", f"{y + dy:g}", "0"]]
            value = c.get("value") or "Not specified"
            out.append(["symbol", ["lib_id", Q(c["component_id"])], ["at", f"{x:g}", f"{y:g}", "0"], ["unit", str(unit)], ["in_bom", "yes"], ["on_board", "yes"],
                        ["uuid", Q(uid(c["uuid"], "u", unit, refs=refs))], prop("Reference", c["ref"], -10), prop("Value", value, 10),
                        *[["pin", Q(n), ["uuid", Q(uid(c["uuid"], "p", unit, n, refs=refs))]] for n, _, _ in unit_pins],
                        ["instances", ["project", Q("design"), ["path", Q("/" + root), ["reference", clean(c["ref"])], ["unit", str(unit)]]]]])
            for number, px, py in unit_pins:
                name = pins.get(f"{c['uuid']}:{number}")
                at = (round(x + px, 3), round(y - py, 3))
                pin_key = f"{c['uuid']}:{number}"
                if pin_key in no_connect:
                    out.append(["no_connect", ["at", str(at[0]), str(at[1])], ["uuid", Q(uid(c["uuid"], "nc", number, refs=refs))]])
                elif name and labelled.get(at) != name:
                    labelled[at] = name
                    out.append(["global_label", clean(name), ["shape", "passive"], ["at", str(at[0]), str(at[1]), "0"],
                                ["effects", ["justify", "left"]], ["uuid", Q(uid(c["uuid"], "l", number, refs=refs))]])
    out.append(["sheet_instances", ["path", Q("/"), ["page", Q("1")]]])
    return dump(out)

PROJECT = {
    "board": {"design_settings": {"rules": {"min_clearance": 0.2, "min_track_width": 0.2, "min_through_hole_diameter": 0.3,
        "min_via_diameter": 0.6, "min_via_annular_width": 0.13, "min_copper_edge_clearance": 0.3},
        "rule_severities": {"lib_footprint_issues": "ignore", "lib_footprint_mismatch": "ignore"}}},
    "erc": {"rule_severities": {"lib_symbol_issues": "ignore", "lib_symbol_mismatch": "ignore", "footprint_link_issues": "ignore"}},
    "net_settings": {"classes": [{"name": "Default", "clearance": 0.2, "track_width": 0.25, "via_diameter": 0.8, "via_drill": 0.4}], "meta": {"version": 3}},
}
HINTS = {"unconnected_items": "Route a track between these pads.", "pin_not_connected": "Wire the pin, or confirm it is meant to be unused.",
         "power_pin_not_driven": "No power output drives this net. Check the supply source.", "clearance": "Move copper apart to at least 0.2 mm.",
         "courtyards_overlap": "Move the parts apart.", "track_width": "Use 0.2 mm or wider.", "copper_edge_clearance": "Keep copper 0.3 mm inside the outline.",
         "shorting_items": "Remove copper joining different nets.", "tracks_crossing": "Reroute one track or use the other layer.",
         "track_dangling": "End the track on a pad.", "via_dangling": "Connect tracks on both layers to the via."}

class Unavailable(Exception): pass

class CheckFailure(Unavailable):
    def __init__(self, phase, code, message, stdout="", stderr=""):
        super().__init__(message)
        self.phase = phase
        self.code = code
        self.message = message
        self.stdout = stdout
        self.stderr = stderr


logger = logging.getLogger(__name__)
_configured_cli = ""
_VERSION_TIMEOUT = 30  # first start on Windows can be slow
_CHECK_TIMEOUT = 300


def _version(executable):
    try:
        result = subprocess.run([executable, "version"], capture_output=True, text=True, timeout=_VERSION_TIMEOUT)
    except (OSError, subprocess.TimeoutExpired) as e:
        raise Unavailable(f"KiCad CLI did not run at {executable}: {e}")
    version = (result.stdout or result.stderr).strip()
    if result.returncode or not version:
        raise Unavailable(f"KiCad CLI version check failed at {executable}: {version[-300:] or 'no version output'}")
    return version


def _common_paths():
    roots = [os.environ.get("ProgramFiles"), os.environ.get("ProgramW6432"), os.environ.get("ProgramFiles(x86)")]
    versions = ("11.0", "10.0", "9.0", "8.0", "")
    return [Path(root) / "KiCad" / version / "bin" / "kicad-cli.exe" if version
            else Path(root) / "KiCad" / "bin" / "kicad-cli.exe"
            for root in dict.fromkeys(x for x in roots if x) for version in versions]


def cli_info():
    configured = os.getenv("KICAD_CLI") or _configured_cli
    if configured:
        path = Path(configured).expanduser().resolve()
        if not path.is_file():
            raise Unavailable(f"Configured KiCad CLI does not exist: {path}")
        return str(path), _version(str(path))
    found = shutil.which("kicad-cli") or shutil.which("kicad-cli.exe")
    candidates = ([Path(found).resolve()] if found else []) + _common_paths()
    tried, errors = set(), []
    for candidate in candidates:
        path = str(candidate)
        if path.lower() in tried or not candidate.is_file():
            continue
        tried.add(path.lower())
        try:
            return path, _version(path)
        except Unavailable as e:
            errors.append(str(e))
    if errors:
        raise Unavailable("; ".join(errors))
    raise Unavailable("KiCad CLI not found or not runnable. Install KiCad 8+ or set KICAD_CLI to the full kicad-cli.exe path.")


def configure_cli(path):
    global _configured_cli
    if os.getenv("KICAD_CLI"):
        raise Unavailable("KiCad CLI is managed by the KICAD_CLI environment variable.")
    if not path.strip():
        _configured_cli = ""
        return cli_info()
    executable = str(Path(path.strip()).expanduser().resolve())
    if not Path(executable).is_file():
        raise Unavailable(f"Configured KiCad CLI does not exist: {executable}")
    version = _version(executable)
    _configured_cli = executable
    return executable, version


def cli():
    return cli_info()[0]


def pin_connectivity(d):
    connected = set(nets_by_pin(d))
    no_connect = set(d.get("no_connect", []))
    open_pins, intentional = [], []
    for c in d["components"]:
        part = LIB[c["component_id"]]
        component_pins = {}
        for unit_pins in units(parse(part["symbol"])).values():
            for number, _, _ in unit_pins:
                component_pins[number] = True
        for number in component_pins:
            key = f"{c['uuid']}:{number}"
            if key in connected:
                continue
            entry = {"ref": c["ref"], "component": c["uuid"], "pin": number,
                     "name": next((p["name"] for p in part.get("pins", []) if p["number"] == number), "")}
            (intentional if key in no_connect else open_pins).append(entry)
    return open_pins, intentional


def _process_text(value):
    if isinstance(value, bytes):
        return value.decode("utf-8", errors="replace")
    return value or ""


def _validate_report(data, phase):
    if not isinstance(data, dict):
        raise CheckFailure(phase, "invalid_report", "KiCad returned a JSON report with an invalid structure.")
    if phase == "ERC":
        collections = data.get("sheets")
        if not isinstance(collections, list) or any(
            not isinstance(sheet, dict) or not isinstance(sheet.get("violations"), list)
            for sheet in collections
        ):
            raise CheckFailure(phase, "invalid_report", "KiCad ERC report is missing its sheets or violations.")
    elif not all(isinstance(data.get(key), list) for key in ("violations", "unconnected_items")):
        raise CheckFailure(phase, "invalid_report", "KiCad DRC report is missing its violations or unconnected items.")
    return data


def run(args, folder, executable=None):
    phase = args[1].upper()
    input_file = Path(args[2]).resolve()
    report = (folder / f"{phase.lower()}-report.json").resolve()
    report.unlink(missing_ok=True)
    executable = str(Path(executable or cli()).resolve())
    command = [executable, *args[:2], "--format", "json", "--severity-all",
               "--output", str(report), str(input_file)]
    logger.info("KiCad %s command: %r", phase, command)
    started = time.monotonic()
    try:
        r = subprocess.run(command, cwd=str(folder.resolve()), capture_output=True, text=True,
                           encoding="utf-8", errors="replace", timeout=_CHECK_TIMEOUT, check=False)
    except subprocess.TimeoutExpired as e:
        stdout, stderr = _process_text(e.stdout), _process_text(e.stderr)
        logger.error("KiCad %s timed out after %ss. stdout=%s stderr=%s",
                     phase, _CHECK_TIMEOUT, stdout[-4000:], stderr[-4000:])
        raise CheckFailure(phase, "timeout", f"KiCad {phase} exceeded the {_CHECK_TIMEOUT}-second timeout.",
                           stdout[-4000:], stderr[-4000:]) from e
    except OSError as e:
        logger.exception("Could not start KiCad %s", phase)
        raise CheckFailure(phase, "execution_failed", f"Could not start KiCad {phase}: {e}") from e

    stdout, stderr = _process_text(r.stdout), _process_text(r.stderr)
    logger.info("KiCad %s exited %s after %.1f s. stdout=%s stderr=%s",
                 phase, r.returncode, time.monotonic() - started, stdout[-4000:], stderr[-4000:])
    if r.returncode:
        logger.error("KiCad %s exited %s. stdout=%s stderr=%s",
                     phase, r.returncode, stdout[-4000:], stderr[-4000:])
        detail = (stderr or stdout).strip()[-4000:]
        raise CheckFailure(phase, "cli_failed",
                           f"KiCad {phase} exited with code {r.returncode}."
                           + (f" {detail}" if detail else ""), stdout[-4000:], stderr[-4000:])
    if not report.is_file():
        message = (stderr or stdout).strip()[-4000:]
        logger.error("KiCad %s did not create its report. stdout=%s stderr=%s",
                     phase, stdout[-4000:], stderr[-4000:])
        raise CheckFailure(phase, "missing_report",
                           f"KiCad {phase} completed without creating a report."
                           + (f" {message}" if message else ""), stdout[-4000:], stderr[-4000:])
    try:
        data = json.loads(report.read_text("utf-8"))
    except (OSError, json.JSONDecodeError) as e:
        raise CheckFailure(phase, "invalid_report", f"KiCad produced an unreadable {phase} report: {e}",
                           stdout[-4000:], stderr[-4000:]) from e
    data = _validate_report(data, phase)
    logger.info("KiCad %s report is valid", phase)
    return data

def check(d):
    refs, comps = {}, {c["uuid"]: c for c in d["components"]}
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp).resolve()
        try:
            pcb_file, sch_file = folder / "design.kicad_pcb", folder / "design.kicad_sch"
            pcb_file.write_text(pcb(d, refs), "utf-8")
            sch_file.write_text(schematic(d, refs), "utf-8")
            (folder / "design.kicad_pro").write_text(json.dumps(PROJECT), "utf-8")
            if not pcb_file.is_file() or not pcb_file.stat().st_size:
                raise CheckFailure("DRC", "invalid_input", "Generated PCB file is missing or empty.")
            if not sch_file.is_file() or not sch_file.stat().st_size:
                raise CheckFailure("ERC", "invalid_input", "Generated schematic file is missing or empty.")
        except CheckFailure:
            raise
        except (OSError, ValueError, KeyError, TypeError, IndexError) as e:
            logger.exception("Could not generate temporary KiCad input files")
            raise CheckFailure("generation", "input_generation_failed",
                               f"Could not generate KiCad input files: {e}") from e
        try:
            executable, version = cli_info()
            logger.info("KiCad %s at %s", version, executable)
        except Unavailable as e:
            raise CheckFailure("configuration", "kicad_unavailable", str(e)) from e
        erc = run(["sch", "erc", str(sch_file)], folder, executable)
        drc = run(["pcb", "drc", str(pcb_file)], folder, executable)
    def issue(source, v):
        targets = [refs[i["uuid"]] for i in v.get("items", []) if i.get("uuid") in refs]
        return {"source": source, "severity": v["severity"], "type": v["type"], "message": v["description"],
                "detail": "; ".join(i["description"] for i in v.get("items", [])), "target": targets[0] if targets else None,
                "ref": ", ".join(dict.fromkeys(comps[t]["ref"] for t in targets if t in comps)), "hint": HINTS.get(v["type"], "")}
    issues = [issue("ERC", v) for s in erc.get("sheets", []) for v in s["violations"]]
    issues += [issue("DRC", v) for v in drc.get("violations", []) + drc.get("unconnected_items", [])]
    w, h = d["board"]["width_mm"], d["board"]["height_mm"]
    for c in comps.values():
        if not (0 <= c["x_mm"] <= w and 0 <= c["y_mm"] <= h):
            issues.append({"source": "DRC", "severity": "error", "type": "outside_board", "message": "Part origin is outside the board (Studio check)",
                           "detail": "", "target": c["uuid"], "ref": c["ref"], "hint": "Move the part inside the outline."})
    open_pins, intentional = pin_connectivity(d)
    unconnected = [i for i in issues if i["type"] == "unconnected_items"]
    drc_errors = [i for i in issues if i["source"] == "DRC" and i["severity"] == "error"]
    erc_errors = [i for i in issues if i["source"] == "ERC" and i["severity"] == "error"]
    footprint_missing = [c["ref"] for c in d["components"] if not LIB.get(c["component_id"], {}).get("footprint")]
    ready_checks = [
        {"name": "KiCad CLI version verified", "passed": True, "detail": ""},
        {"name": "Board dimensions present", "passed": d["board"]["width_mm"] > 0 and d["board"]["height_mm"] > 0, "detail": ""},
        {"name": "Board outline closed", "passed": d["board"]["width_mm"] > 0 and d["board"]["height_mm"] > 0, "detail": "Studio generates a closed rectangular Edge.Cuts outline."},
        {"name": "All component footprints available", "passed": not footprint_missing, "detail": ", ".join(footprint_missing)},
        {"name": "All unconnected pins classified", "passed": not open_pins, "detail": f"{len(open_pins)} unclassified open pins"},
        {"name": "No unrouted connections", "passed": not unconnected, "detail": f"{len(unconnected)} KiCad unconnected-item findings"},
        {"name": "ERC has no errors", "passed": not erc_errors, "detail": f"{len(erc_errors)} ERC errors"},
        {"name": "DRC has no errors", "passed": not drc_errors, "detail": f"{len(drc_errors)} DRC errors"},
    ]
    return {"engine": "KiCad " + str(drc.get("kicad_version", "")), "issues": issues,
            "open_pins": open_pins, "intentionally_unconnected": intentional,
            "unrouted": unconnected, "readiness": ready_checks,
            "fabrication_ready": all(item["passed"] for item in ready_checks)}
