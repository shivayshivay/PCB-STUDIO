"""Downloads built from the saved design."""
import csv, io, json, math, subprocess, tempfile, zipfile
from pathlib import Path
from urllib.parse import urlparse
from . import kicad

class Blocked(Exception): pass

def bom_rows(d, parts):
    groups = {}
    for c in d["components"]:
        part = parts[c["component_id"]]
        value = c.get("value")
        value = "Not specified" if value is None or value == "" else str(value)
        footprint_data = part.get("footprint") or {}
        key = (c["component_id"], value, footprint_data.get("ref", "Not specified"))
        groups.setdefault(key, []).append(c)

    rows = []
    for (component_id, value, footprint), components in sorted(groups.items()):
        part = parts[component_id]
        price = part.get("price")
        price_verified = (part.get("price_verified") is True and bool(part.get("price_source"))
                          and isinstance(price, (int, float)) and not isinstance(price, bool)
                          and math.isfinite(price) and price >= 0 and bool(part.get("currency")))
        purchase_url = part.get("purchase_url") or part.get("verified_purchase_url")
        parsed_url = urlparse(purchase_url) if isinstance(purchase_url, str) else None
        purchase_verified = (part.get("purchase_verified") is True and parsed_url
                             and parsed_url.scheme == "https" and bool(parsed_url.netloc))
        rows.append({
            "references": " ".join(sorted(c["ref"] for c in components)),
            "quantity": len(components),
            "component_id": component_id,
            "name": part.get("name") or component_id.split(":")[-1],
            "type": part.get("category") or "Not specified",
            "value": value,
            "footprint": footprint,
            "description": part.get("description") or "",
            "specifications": part.get("technical_specifications") or "Not specified",
            "manufacturer": part.get("manufacturer") or "Not specified",
            "mpn": part.get("manufacturer_part_number") or part.get("mpn") or "Not specified",
            "purchase_url": purchase_url if purchase_verified else "",
            "price_source": part.get("price_source") if price_verified else "",
            "unit_price": price if price_verified else None,
            "currency": part.get("currency") if price_verified else "",
            "extended_price": price * len(components) if price_verified else None,
        })
    return rows


def total_bom_cost(rows):
    if not rows or any(row["extended_price"] is None for row in rows):
        return None, ""
    currencies = {row["currency"] for row in rows}
    if len(currencies) != 1:
        return None, ""
    return sum(row["extended_price"] for row in rows), next(iter(currencies))


def bom(d, parts):
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(["References", "Qty", "Component", "Component name", "Type", "Value", "Footprint", "Description",
                "Technical specifications", "Manufacturer", "Manufacturer part number", "Verified purchase URL",
                "Estimated unit price", "Currency", "Price source", "Estimated extended price"])
    def safe(value):
        text = str(value)
        return "'" + text if text and text[0] in "=+-@\t\r" else text
    for row in bom_rows(d, parts):
        w.writerow([safe(row["references"]), row["quantity"], safe(row["component_id"]), safe(row["name"]), safe(row["type"]),
                    safe(row["value"]), safe(row["footprint"]), safe(row["description"]), safe(row["specifications"]),
                    safe(row["manufacturer"]), safe(row["mpn"]), safe(row["purchase_url"]),
                    "" if row["unit_price"] is None else row["unit_price"], row["currency"], safe(row["price_source"]),
                    "" if row["extended_price"] is None else row["extended_price"]])
    return out.getvalue().encode("utf-8-sig")

def zipped(files):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in files: z.writestr(name, data)
    return buf.getvalue()

def kicad_zip(d, name):
    return zipped([(f"{name}.kicad_pcb", kicad.pcb(d, {})), (f"{name}.kicad_sch", kicad.schematic(d, {})),
                   (f"{name}.kicad_pro", json.dumps(kicad.PROJECT, indent=1))])

def gerber_files(d, name, validation=None):
    if not d["components"]:
        raise Blocked("Add components before exporting Gerbers")
    validation = validation or kicad.check(d)
    if not validation["fabrication_ready"]:
        failed = [item["name"] for item in validation["readiness"] if not item["passed"]]
        raise Blocked("Manufacturing export blocked: " + "; ".join(failed))
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp); out = folder / "out"; out.mkdir()
        board = folder / f"{name}.kicad_pcb"
        board.write_text(kicad.pcb(d, {}), "utf-8")
        (folder / f"{name}.kicad_pro").write_text(json.dumps(kicad.PROJECT), "utf-8")
        cli_path, version = kicad.cli_info()
        for args in (["gerbers", "-l", "F.Cu,B.Cu,F.Mask,B.Mask,F.SilkS,B.SilkS,Edge.Cuts"], ["drill", "--format", "excellon"]):
            try:
                r = subprocess.run([cli_path, "pcb", "export", *args, "-o", str(out) + "/", str(board)], capture_output=True, text=True, timeout=90)
            except (OSError, subprocess.TimeoutExpired) as e:
                raise kicad.Unavailable(f"KiCad fabrication export could not run: {e}")
            if r.returncode: raise kicad.Unavailable("KiCad export failed: " + (r.stderr or r.stdout)[-300:])
        generated = sorted(out.iterdir())
        if not generated:
            raise kicad.Unavailable("KiCad export completed without creating fabrication files.")
        files = [(f.name, f.read_bytes()) for f in generated if f.is_file() and f.stat().st_size]
        gerbers = [(name, data) for name, data in files if b"%FSL" in data[:4096] or b"%TF.FileFunction" in data[:4096]]
        drill = [(name, data) for name, data in files if name.lower().endswith((".drl", ".xln")) and data.startswith(b"M48")]
        required = {
            "F.Cu": ("f_cu", "copper,l1,top"),
            "B.Cu": ("b_cu", "copper,l2,bot", "copper,l2,bottom"),
            "F.Mask": ("f_mask", "soldermask,top"),
            "B.Mask": ("b_mask", "soldermask,bot", "soldermask,bottom"),
            "F.SilkS": ("f_silkscreen", "legend,top"),
            "B.SilkS": ("b_silkscreen", "legend,bot", "legend,bottom"),
            "Edge.Cuts": ("edge_cuts", "profile"),
        }
        missing = []
        for layer, markers in required.items():
            if not any(any(marker in (filename + data[:4096].decode("ascii", "ignore")).lower() for marker in markers)
                       for filename, data in gerbers):
                missing.append(layer)
        if missing:
            raise kicad.Unavailable("KiCad did not produce valid required Gerber layers: " + ", ".join(missing))
        if not drill:
            raise kicad.Unavailable("KiCad did not produce a valid Excellon drill file.")
        notes = (f"Generated by KiCad {version} from the saved PCB Design Studio board.\n"
                 f"Board outline: {d['board']['width_mm']} x {d['board']['height_mm']} mm (Studio rectangular Edge.Cuts outline).\n"
                 "Copper stack: 2 layers (F.Cu and B.Cu); solder mask and silkscreen are included on both sides, plus Edge.Cuts and Excellon drill.\n"
                 f"ERC and DRC were run with KiCad. DRC errors: {sum(i['source'] == 'DRC' and i['severity'] == 'error' for i in validation['issues'])}; "
                 f"ERC errors: {sum(i['source'] == 'ERC' and i['severity'] == 'error' for i in validation['issues'])}.\n"
                 "Review the files in a Gerber viewer and confirm your fabricator's requirements before ordering.\n")
        return files + [("FABRICATION_README.txt", notes.encode("utf-8"))]


def gerber_zip(d, name, validation=None):
    return zipped(gerber_files(d, name, validation))


def project_package(d, name, project_name, parts, project_meta=None):
    if not d["components"]:
        raise Blocked("Add components before creating the complete project package")
    validation = kicad.check(d)
    if not validation["fabrication_ready"]:
        failed = [item["name"] for item in validation["readiness"] if not item["passed"]]
        raise Blocked("Complete package blocked until manufacturing readiness passes: " + "; ".join(failed))

    from . import manual
    assets = manual.generate(d, project_name, parts, project_meta=project_meta, validation=validation)
    gerbers = gerber_files(d, name, validation)
    files = [
        ("Documentation/Complete_PCB_Manual.pdf", assets["manual_pdf"]),
        ("Documentation/Bill_of_Materials.pdf", assets["bom_pdf"]),
        ("Documentation/Bill_of_Materials.csv", assets["bom_csv"]),
        ("Documentation/Schematic.pdf", assets["schematic_pdf"]),
        ("Documentation/Wiring_Diagram.pdf", assets["wiring_pdf"]),
        ("Documentation/Assembly_Diagram.pdf", assets["assembly_pdf"]),
        ("Documentation/PCB_Top_Layout.pdf", assets["top_pdf"]),
        ("Documentation/PCB_Bottom_Layout.pdf", assets["bottom_pdf"]),
        ("Design_Files/Project.json", json.dumps({"name": project_name, "design": d}, indent=2).encode("utf-8")),
        ("Design_Files/Schematic.kicad_sch", kicad.schematic(d, {}).encode("utf-8")),
        ("Design_Files/PCB.kicad_pcb", kicad.pcb(d, {}).encode("utf-8")),
        ("Design_Files/Project.kicad_pro", json.dumps(kicad.PROJECT, indent=2).encode("utf-8")),
    ]
    if assets["kicad_schematic_pdf"]:
        files.append(("Documentation/KiCad_Native_Schematic.pdf", assets["kicad_schematic_pdf"]))
    for filename, body in gerbers:
        if filename == "FABRICATION_README.txt":
            files.append(("Manufacturing/Fabrication_README.txt", body))
        elif filename.lower().endswith((".drl", ".xln")):
            files.append((f"Manufacturing/Drill/{filename}", body))
        else:
            files.append((f"Manufacturing/Gerber/{filename}", body))
    readme = (f"{project_name}\nComplete PCB Design Studio project package.\n\n"
              "Documentation includes the engineering manual, BOM, schematic, wiring, assembly, and PCB layer diagrams.\n"
              "Manufacturing files were generated by KiCad after ERC/DRC ran and the manufacturing readiness gates passed; warnings may remain and are listed in the manual. "
              "Review FABRICATION_README.txt and inspect the fabrication output in a CAM viewer before ordering.\n"
              "The board model currently exports two copper layers. Values, purchasing data, power limits, and mechanical "
              "features not present in the source design are marked as unspecified in the documentation.\n")
    files.append(("README.txt", readme.encode("utf-8")))
    return zipped(files)
