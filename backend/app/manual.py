"""A4 engineering documentation generated from a saved PCB Studio design."""
import io
import math
import subprocess
import tempfile
from datetime import datetime
from pathlib import Path
from xml.sax.saxutils import escape

from reportlab.graphics.shapes import Circle, Drawing, Group, Line, PolyLine, Rect, String
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.platypus import (
    BaseDocTemplate, Frame, LongTable, PageBreak, PageTemplate,
    Paragraph, SimpleDocTemplate, Spacer, TableStyle,
)
from reportlab.platypus.tableofcontents import TableOfContents
from pypdf import PdfReader
from pypdf.errors import PdfReadError

from . import kicad

PAGE_W, PAGE_H = A4
LEFT, RIGHT, TOP, BOTTOM = 42, 42, 48, 42
CONTENT_W = PAGE_W - LEFT - RIGHT
INK = colors.HexColor("#202632")
MUTED = colors.HexColor("#5D6673")
GRID = colors.HexColor("#AEB6C2")
SIGNAL = colors.HexColor("#236B8E")
POWER = colors.HexColor("#A33A32")
GROUND = colors.HexColor("#48536B")


def _styles():
    base = getSampleStyleSheet()
    base.add(ParagraphStyle(name="CoverTitle", parent=base["Title"], fontName="Helvetica-Bold",
                            fontSize=25, leading=31, textColor=INK, spaceAfter=12))
    base.add(ParagraphStyle(name="CoverSub", parent=base["Normal"], fontSize=11, leading=16, textColor=MUTED))
    base.add(ParagraphStyle(name="Section", parent=base["Heading1"], fontName="Helvetica-Bold",
                            fontSize=15, leading=19, textColor=INK, spaceBefore=8, spaceAfter=9, keepWithNext=True))
    base.add(ParagraphStyle(name="Subsection", parent=base["Heading2"], fontName="Helvetica-Bold",
                            fontSize=10.5, leading=13, textColor=INK, spaceBefore=7, spaceAfter=5, keepWithNext=True))
    base.add(ParagraphStyle(name="BodySmall", parent=base["BodyText"], fontSize=8.5, leading=11, textColor=INK, spaceAfter=5))
    base.add(ParagraphStyle(name="Cell", parent=base["BodyText"], fontSize=7.1, leading=8.8, textColor=INK, wordWrap="CJK"))
    base.add(ParagraphStyle(name="CellHead", parent=base["BodyText"], fontName="Helvetica-Bold",
                            fontSize=7, leading=8.2, textColor=colors.white))
    base.add(ParagraphStyle(name="TOCLevel", parent=base["BodyText"], fontSize=9, leading=13, leftIndent=8))
    return base


def _paragraph(value, style):
    text = "" if value is None else str(value)
    return Paragraph(escape(text).replace("\n", "<br/>"), style)


def _table(rows, widths, styles, compact=False):
    data = [[_paragraph(value, styles["CellHead"] if r == 0 else styles["Cell"])
             for value in row] for r, row in enumerate(rows)]
    return LongTable(data, colWidths=widths, repeatRows=1, splitByRow=1, style=TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), INK),
        ("GRID", (0, 0), (-1, -1), 0.35, GRID),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 3 if compact else 5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 3 if compact else 5),
        ("TOPPADDING", (0, 0), (-1, -1), 3 if compact else 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3 if compact else 4),
    ]))


def _header_footer(canvas, doc, project_name):
    canvas.saveState()
    canvas.setStrokeColor(GRID)
    canvas.setLineWidth(0.45)
    canvas.line(LEFT, PAGE_H - 31, PAGE_W - RIGHT, PAGE_H - 31)
    canvas.setFont("Helvetica", 7.5)
    canvas.setFillColor(MUTED)
    canvas.drawString(LEFT, PAGE_H - 24, project_name[:70])
    canvas.drawRightString(PAGE_W - RIGHT, PAGE_H - 24, "PCB Design Studio | Engineering documentation")
    canvas.line(LEFT, 29, PAGE_W - RIGHT, 29)
    canvas.drawString(LEFT, 18, "Generated from saved project data. Verify fabrication outputs with your board house.")
    canvas.drawRightString(PAGE_W - RIGHT, 18, f"Page {doc.page}")
    canvas.restoreState()


class _ReportDoc(BaseDocTemplate):
    def __init__(self, target, project_name):
        super().__init__(target, pagesize=A4, leftMargin=LEFT, rightMargin=RIGHT,
                         topMargin=TOP, bottomMargin=BOTTOM, title=project_name)
        frame = Frame(LEFT, BOTTOM, CONTENT_W, PAGE_H - TOP - BOTTOM, id="body", leftPadding=0,
                      rightPadding=0, topPadding=0, bottomPadding=0)
        self.addPageTemplates([PageTemplate("A4", [frame], onPage=lambda c, d: _header_footer(c, d, project_name))])

    def afterFlowable(self, flowable):
        if isinstance(flowable, Paragraph) and flowable.style.name == "Section":
            self.notify("TOCEntry", (0, flowable.getPlainText(), self.page))


def _component_pin_map(d, parts):
    refs = {c["uuid"]: c for c in d["components"]}
    nets = kicad.nets_by_pin(d)
    no_connect = set(d.get("no_connect", []))
    rows = []
    for c in sorted(d["components"], key=lambda item: item["ref"]):
        part = parts[c["component_id"]]
        value = c.get("value")
        component_label = f"{part.get('name', c['component_id'])} / value: {value if value not in (None, '') else 'Not specified'}"
        for pin in part.get("pins", []):
            key = f"{c['uuid']}:{pin['number']}"
            net = nets.get(key)
            status = net if net else "Intentionally unconnected" if key in no_connect else "Not assigned to a net"
            rows.append((c["ref"], component_label, pin["number"], pin.get("name", ""), status))
    return rows, refs


def _pin_text(key, refs, parts):
    component_id, number = key.split(":", 1)
    component = refs[component_id]
    pin = next((p for p in parts[component["component_id"]].get("pins", []) if p["number"] == number), {})
    name = pin.get("name", "")
    return f"{component['ref']}.{number}" + (f" ({name})" if name else "")


def _connection_rows(d, parts):
    refs = {c["uuid"]: c for c in d["components"]}
    rows = []
    for net in d["nets"]:
        members = net["pins"]
        if len(members) < 2:
            if members:
                rows.append([_pin_text(members[0], refs, parts), "", "", "", net["name"] + " (single assigned pin)"])
            continue
        first = members[0]
        for other in members[1:]:
            from_component, from_pin = _pin_text(first, refs, parts).split(".", 1)
            to_component, to_pin = _pin_text(other, refs, parts).split(".", 1)
            rows.append([from_component, from_pin, to_component, to_pin, net["name"]])
    return rows


def _net_color(name):
    normalized = name.strip().upper()
    if normalized in {"GND", "GROUND", "AGND", "DGND", "PGND"} or normalized.endswith("_GND"):
        return GROUND
    if normalized.startswith("+") or normalized in {"VCC", "VDD", "VBAT", "VIN", "VUSB", "5V", "3V3", "12V"}:
        return POWER
    return SIGNAL


def _wiring_drawings(d, parts):
    refs = {c["uuid"]: c for c in d["components"]}
    data = []
    for net in d["nets"]:
        members = [_pin_text(pin, refs, parts) for pin in net["pins"]]
        chunks = [members[i:i + 80] for i in range(0, len(members), 80)] or [[]]
        for index, chunk in enumerate(chunks):
            line_count = max(1, math.ceil(len(chunk) / 4))
            label = net["name"]
            if len(chunks) > 1:
                first = index * 80 + 1
                label += f" ({first}-{first + len(chunk) - 1} of {len(members)})"
            data.append((label, chunk, line_count, _net_color(net["name"])))
    if not data:
        data = [("No nets defined", ["No pin-to-pin connections are present in the saved design."], 1, MUTED)]
    chunks, current, height = [], [], 0
    for item in data:
        item_height = 22 + item[2] * 19
        if current and height + item_height > 585:
            chunks.append((current, height))
            current, height = [], 0
        current.append(item)
        height += item_height
    if current:
        chunks.append((current, height))

    drawings = []
    for items, drawing_height in chunks:
        drawing = Drawing(CONTENT_W, max(40, drawing_height + 12))
        y = drawing.height - 14
        for name, members, line_count, color in items:
            drawing.add(String(4, y - 2, name[:30], fontName="Helvetica-Bold", fontSize=8, fillColor=color))
            if len(members) <= 1:
                drawing.add(String(104, y - 2, members[0][:70], fontSize=7.2, fillColor=INK))
            else:
                for line_index in range(line_count):
                    group = members[line_index * 4:(line_index + 1) * 4]
                    line_y = y - 4 - line_index * 19
                    if len(group) > 1:
                        drawing.add(Line(105, line_y + 3, CONTENT_W - 8, line_y + 3, strokeColor=color, strokeWidth=1.2))
                    for j, member in enumerate(group):
                        x = 105 + j * ((CONTENT_W - 123) / max(1, len(group) - 1))
                        drawing.add(Circle(x, line_y + 3, 2.1, fillColor=colors.white, strokeColor=color, strokeWidth=1))
                        drawing.add(String(x + 4, line_y, member[:24], fontSize=6.7, fillColor=INK))
            y -= 22 + line_count * 19
        drawings.append(drawing)
    return drawings


def _schematic_card(component, parts, nets, no_connect):
    part = parts[component["component_id"]]
    pins = part.get("pins", [])
    rows = max(1, math.ceil(min(len(pins), 64) / 2))
    card_height = 36 + rows * 12
    drawing = Drawing(250, card_height)
    drawing.add(Rect(1, 1, 248, card_height - 2, fillColor=colors.white, strokeColor=GRID, strokeWidth=0.8))
    drawing.add(Rect(87, 5, 76, card_height - 10, fillColor=colors.HexColor("#F0F2F5"),
                     strokeColor=INK, strokeWidth=0.8))
    value = component.get("value")
    title = f"{component['ref']} | {part.get('name', component['component_id'])} | " + (
        str(value) if value not in (None, "") else "value not specified")
    drawing.add(String(7, card_height - 14, title[:54], fontName="Helvetica-Bold", fontSize=7.1, fillColor=INK))
    drawing.add(String(91, card_height - 24, component["component_id"][:22], fontSize=5.8, fillColor=MUTED))
    for index, pin in enumerate(pins[:64]):
        side = index % 2
        row = index // 2
        y = card_height - 35 - row * 12
        key = f"{component['uuid']}:{pin['number']}"
        net = nets.get(key)
        status = net if net else "NC" if key in no_connect else "open"
        color = _net_color(net) if net else MUTED
        label = f"{pin['number']} {pin.get('name', '')}: {status}"
        if side == 0:
            drawing.add(Line(78, y + 2, 87, y + 2, strokeColor=color, strokeWidth=0.8))
            drawing.add(String(6, y, label[:29], fontSize=6.1, fillColor=color))
        else:
            drawing.add(Line(163, y + 2, 172, y + 2, strokeColor=color, strokeWidth=0.8))
            drawing.add(String(175, y, label[:30], fontSize=6.1, fillColor=color))
    if len(pins) > 64:
        drawing.add(String(7, 5, f"{len(pins) - 64} additional pins are listed in the pin reference table.",
                           fontSize=6, fillColor=MUTED))
    return drawing


def _schematic_cards(d, parts):
    nets = kicad.nets_by_pin(d)
    no_connect = set(d.get("no_connect", []))
    components = sorted(d["components"], key=lambda item: item["ref"])
    rows = []
    for index in range(0, len(components), 2):
        row = [_schematic_card(c, parts, nets, no_connect) for c in components[index:index + 2]]
        if len(row) == 1:
            row.append("")
        rows.append(row)
    if not rows:
        return []
    return [LongTable(rows, colWidths=[CONTENT_W / 2, CONTENT_W / 2], splitByRow=1,
                      style=TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"),
                                        ("LEFTPADDING", (0, 0), (-1, -1), 0),
                                        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                                        ("TOPPADDING", (0, 0), (-1, -1), 4),
                                        ("BOTTOMPADDING", (0, 0), (-1, -1), 4)]))]


def _board_drawing(d, parts, layer=None, assembly=False):
    width = max(float(d["board"]["width_mm"]), 1.0)
    height = max(float(d["board"]["height_mm"]), 1.0)
    scale = min(300 / width, 405 / height)
    origin_x, origin_y = 48, 60
    board_w, board_h = width * scale, height * scale
    drawing = Drawing(board_w + 150, board_h + 150)

    def at(x, y):
        return origin_x + x * scale, origin_y + (height - y) * scale

    drawing.add(Rect(origin_x, origin_y, board_w, board_h, fillColor=colors.white,
                     strokeColor=INK, strokeWidth=1.2))
    drawing.add(Line(origin_x, origin_y - 16, origin_x + board_w, origin_y - 16, strokeColor=MUTED, strokeWidth=0.55))
    drawing.add(Line(origin_x - 16, origin_y, origin_x - 16, origin_y + board_h, strokeColor=MUTED, strokeWidth=0.55))
    drawing.add(String(origin_x + board_w / 2 - 22, origin_y - 29,
                       f"{width:g} mm", fontSize=7.5, fillColor=INK))
    drawing.add(String(3, origin_y + board_h / 2, f"{height:g} mm", fontSize=7.5, fillColor=INK))

    if layer and not assembly:
        for track in d["tracks"]:
            if track["layer"] != layer:
                continue
            coords = [coord for point in track["points"] for coord in at(*point)]
            color = SIGNAL if layer == "F.Cu" else POWER
            drawing.add(PolyLine(coords, strokeColor=color, strokeWidth=max(0.1, track["width_mm"] * scale)))
        for via in d["vias"]:
            x, y = at(via["x_mm"], via["y_mm"])
            radius = max(0.15, via["size_mm"] * scale / 2)
            drawing.add(Circle(x, y, radius, fillColor=colors.white, strokeColor=INK, strokeWidth=0.8))
            drawing.add(Circle(x, y, max(0.1, via["drill_mm"] * scale / 2), fillColor=colors.white,
                               strokeColor=MUTED, strokeWidth=0.5))

    component_centers = []
    for component in d["components"]:
        part = parts[component["component_id"]]
        footprint = part.get("footprint") or {}
        back = component.get("side") == "back"
        angle = math.radians(component.get("rot_deg", 0))
        center = at(component["x_mm"], component["y_mm"])
        component_centers.append((component, center))
        for pad in footprint.get("pads", []):
            through = bool(pad.get("thru"))
            is_back_layer = layer == "B.Cu" if layer else False
            if layer and not assembly and not through and back != is_back_layer:
                continue
            local_x = -pad["x"] if back else pad["x"]
            x_mm = component["x_mm"] + local_x * math.cos(angle) + pad["y"] * math.sin(angle)
            y_mm = component["y_mm"] - local_x * math.sin(angle) + pad["y"] * math.cos(angle)
            x, y = at(x_mm, y_mm)
            pw, ph = max(0.5, pad.get("w", 1) * scale), max(0.5, pad.get("h", 1) * scale)
            pad_color = colors.HexColor("#D4A64A") if not layer else (
                SIGNAL if layer == "F.Cu" else POWER)
            if pad.get("shape") == "circle":
                drawing.add(Circle(x, y, min(pw, ph) / 2, fillColor=pad_color, strokeColor=INK, strokeWidth=0.35))
            else:
                pad_rotation = component.get("rot_deg", 0) + (-pad.get("rot", 0) if back else pad.get("rot", 0))
                pad_group = Group()
                pad_group.add(Rect(-pw / 2, -ph / 2, pw, ph, fillColor=pad_color, strokeColor=INK, strokeWidth=0.35))
                pad_group.translate(x, y)
                pad_group.rotate(pad_rotation)
                drawing.add(pad_group)
            if through and assembly and pad.get("drill"):
                drawing.add(Circle(x, y, max(0.1, pad["drill"] * scale / 2), fillColor=colors.white,
                                   strokeColor=MUTED, strokeWidth=0.35))

    # Place reference labels with leaders when neighboring placements would collide.
    placed = []
    for component, center in component_centers:
        label = f"{component['ref']} {component.get('rot_deg', 0)} deg"
        width_mm = max(5.5, len(label) * 1.05)
        origin_mm = (component["x_mm"], component["y_mm"])
        candidates = [(0, 0)] + [(dx, dy) for radius in (4, 8, 12, 16, 20) if radius * scale <= 45
                                  for dx, dy in ((radius, radius), (radius, -radius), (-radius, radius), (-radius, -radius))]
        chosen = None
        for dx, dy in candidates:
            x, y = origin_mm[0] + dx, origin_mm[1] + dy
            box = (x, y, x + width_mm, y + 3.2)
            if all(box[2] < other[0] or box[0] > other[2] or box[3] < other[1] or box[1] > other[3] for other in placed):
                chosen = (x, y, box)
                break
        if chosen is None:
            x, y = origin_mm[0] + 4, origin_mm[1] + 4
            chosen = (x, y, (x, y, x + width_mm, y + 3.2))
        label_x, label_y, box = chosen
        placed.append(box)
        label_at = at(label_x, label_y)
        if abs(label_x - origin_mm[0]) + abs(label_y - origin_mm[1]) > 1:
            drawing.add(Line(center[0], center[1], label_at[0], label_at[1] + 3, strokeColor=MUTED, strokeWidth=0.4))
        drawing.add(String(label_at[0], label_at[1], label, fontName="Helvetica-Bold", fontSize=7, fillColor=INK))

    if layer:
        silk_layer = "F.SilkS" if layer == "F.Cu" else "B.SilkS"
        for item in d.get("texts", []):
            if item.get("layer") == silk_layer:
                x, y = at(item["x_mm"], item["y_mm"])
                drawing.add(String(x, y, str(item["text"])[:45], fontSize=6.5, fillColor=INK))

    ratio = (scale / 2.83465) if scale else 0
    scale_text = f"{ratio:.2f}:1" if ratio >= 1 else f"1:{1 / ratio:.2f}" if ratio else "not available"
    drawing.add(String(origin_x, drawing.height - 13,
                       f"Board view: {width:g} x {height:g} mm | Fit scale approximately {scale_text} at 100% print",
                       fontSize=7.2, fillColor=MUTED))
    return drawing


def _simple_pdf(story, title):
    output = io.BytesIO()
    doc = SimpleDocTemplate(output, pagesize=A4, title=title, leftMargin=LEFT, rightMargin=RIGHT,
                            topMargin=TOP, bottomMargin=BOTTOM)
    doc.build(story, onFirstPage=lambda c, d: _header_footer(c, d, title),
              onLaterPages=lambda c, d: _header_footer(c, d, title))
    body = output.getvalue()
    if not PdfReader(io.BytesIO(body)).pages:
        raise ValueError(f"{title} PDF has no pages")
    return body


def _kicad_schematic_pdf(d):
    cli_path, _ = kicad.cli_info()
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        source, output = folder / "Schematic.kicad_sch", folder / "Schematic.pdf"
        source.write_text(kicad.schematic(d, {}), "utf-8")
        try:
            result = subprocess.run([cli_path, "sch", "export", "pdf", "-o", str(output), str(source)],
                                    capture_output=True, text=True, timeout=90)
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise kicad.Unavailable(f"KiCad schematic PDF export could not run: {exc}")
        if result.returncode or not output.is_file():
            detail = (result.stderr or result.stdout)[-300:]
            raise kicad.Unavailable("KiCad schematic PDF export failed: " + (detail or "no PDF was created"))
        try:
            body = output.read_bytes()
            if not PdfReader(io.BytesIO(body)).pages:
                raise PdfReadError("the PDF has no pages")
        except (OSError, PdfReadError, ValueError) as exc:
            raise kicad.Unavailable(f"KiCad produced an invalid schematic PDF: {exc}")
        return body


def _bom_pdf_table(d, parts, styles):
    from . import exporter
    rows = exporter.bom_rows(d, parts)
    table_rows = [["References", "Component / type", "Value", "Qty", "Footprint", "Technical specifications", "Purchasing data"]]
    for row in rows:
        purchasing = [f"Manufacturer: {row['manufacturer']}", f"MPN: {row['mpn']}"]
        purchasing.append("Purchase: " + (row["purchase_url"] or "Not verified"))
        purchasing.append("Price: " + (f"{row['currency']} {row['unit_price']}" if row["unit_price"] is not None else "Not available"))
        purchasing.append("Price source: " + (row["price_source"] or "Not available"))
        table_rows.append([row["references"], f"{row['name']} / {row['type']}", row["value"], str(row["quantity"]),
                           row["footprint"], row["specifications"], "\n".join(purchasing)])
    return rows, _table(table_rows, [55, 74, 49, 25, 82, 105, 121], styles, compact=True)


def _validation_story(validation, error, styles):
    if validation is None:
        return [
            _paragraph("ERC/DRC status: NOT RUN. No validation result is being inferred. " + (error or "KiCad is unavailable."),
                       styles["BodySmall"]),
            _paragraph("Manufacturing readiness: NOT VERIFIED.", styles["BodySmall"]),
        ]
    issues = validation["issues"]
    errors = sum(1 for issue in issues if issue["severity"] == "error")
    warnings = sum(1 for issue in issues if issue["severity"] != "error")
    readiness = ("READY WITH WARNINGS" if warnings else "READY") if validation.get("fabrication_ready") else "NOT READY"
    story = [
        _paragraph(f"Engine: {validation['engine']}. Actual reported findings: {errors} errors, {warnings} warnings. "
                   f"Manufacturing readiness: {readiness}.", styles["BodySmall"]),
    ]
    story.append(_table([["Readiness check", "Result", "Detail"]] +
                        [[item["name"], "PASS" if item["passed"] else "FAIL", item.get("detail", "")]
                         for item in validation.get("readiness", [])], [178, 50, 283], styles, compact=True))
    if issues:
        story.append(Spacer(1, 7))
        story.append(_table([["Source", "Severity", "Finding", "Reference / detail"]] +
                            [[issue["source"], issue["severity"], issue["message"],
                              " ".join(x for x in (issue.get("ref", ""), issue.get("detail", "")) if x)]
                             for issue in issues], [42, 48, 150, 271], styles, compact=True))
    else:
        story.append(_paragraph("KiCad reported no ERC/DRC findings for this run.", styles["BodySmall"]))
    return story


def _report_story(d, name, parts, project_meta, validation, validation_error, native_schematic_available):
    styles = _styles()
    from . import exporter
    bom_rows, bom_table = _bom_pdf_table(d, parts, styles)
    total, currency = exporter.total_bom_cost(bom_rows)
    pin_rows, refs = _component_pin_map(d, parts)
    connection_rows = _connection_rows(d, parts)
    open_pins, intentional = kicad.pin_connectivity(d)
    current_time = datetime.now().astimezone().strftime("%Y-%m-%d %H:%M %Z")
    revision = d.get("revision", "Not recorded")
    meta = project_meta or {}
    description = meta.get("description") or d.get("description") or "Not provided in project data"
    purpose = meta.get("purpose") or d.get("purpose") or "Not provided in project data"
    design_date = meta.get("design_date") or d.get("design_date") or "Not recorded in project data"
    created = meta.get("created_at") or "Not recorded"
    toc = TableOfContents()
    toc.levelStyles = [styles["TOCLevel"]]

    story = [
        Spacer(1, 90),
        _paragraph("PCB DESIGN STUDIO", styles["CoverSub"]),
        Spacer(1, 12),
        _paragraph(name, styles["CoverTitle"]),
        _paragraph("Complete engineering documentation", styles["CoverSub"]),
        Spacer(1, 18),
        _paragraph(f"Report generated: {current_time}", styles["BodySmall"]),
        _paragraph(f"Project revision: {revision}", styles["BodySmall"]),
        Spacer(1, 20),
        _table([["Board", "Project contents"],
                [f"{d['board']['width_mm']:g} x {d['board']['height_mm']:g} mm",
                 f"{len(d['components'])} components | {len(d['nets'])} nets | 2 copper layers"]], [150, 360], styles),
        PageBreak(),
        _paragraph("Contents", styles["Section"]),
        toc,
        PageBreak(),
        _paragraph("1. Project overview and specifications", styles["Section"]),
        _table([["Field", "Project data"],
                ["Project name", name],
                ["Description", description],
                ["Purpose", purpose],
                ["Board dimensions", f"{d['board']['width_mm']:g} x {d['board']['height_mm']:g} mm"],
                ["Components", str(len(d["components"]))],
                ["Nets", str(len(d["nets"]))],
                ["Assigned net-pin entries", str(sum(len(net["pins"]) for net in d["nets"]))],
                ["Copper layers", "2 (F.Cu and B.Cu in the current board generator)"],
                ["Design date", design_date],
                ["Project created", str(created)],
                ["Project version", f"Design revision {revision}"],
                ["Board thickness / power limits", "Not specified in project data"]], [160, 350], styles),
        Spacer(1, 8),
        _paragraph("A net-pin entry counts one pin assigned to a named net; it is not a count of physical track segments.",
                   styles["BodySmall"]),
        _paragraph("2. Bill of materials and purchasing list", styles["Section"]),
        _paragraph("Values, technical specifications, manufacturer part numbers, purchase links, and prices are shown only "
                   "when explicitly supported by project/library data. Datasheet links are not presented as purchase links.",
                   styles["BodySmall"]),
        bom_table,
        Spacer(1, 5),
        _paragraph(f"Total required quantity: {sum(row['quantity'] for row in bom_rows)}. " +
                   (f"Estimated total: {currency} {total:.2f}." if total is not None
                    else "Estimated total purchase cost: unavailable; reliable prices are not recorded for every BOM item."),
                   styles["BodySmall"]),
        _paragraph("3. Circuit schematic - logical pin-to-net view", styles["Section"]),
        _paragraph("This A4 view is laid out for readability. Each pin and its saved net label are taken from the project; "
                   "repeated net labels denote shared electrical connectivity. No wires or net assignments are inferred. "
                   "The KiCad schematic source is included in the project package. " +
                   ("The project package also contains a KiCad-rendered native schematic PDF." if native_schematic_available
                    else "A KiCad-rendered schematic PDF was not available during generation."), styles["BodySmall"]),
        *_schematic_cards(d, parts),
        _table([["Reference", "Component", "Pin", "Pin name", "Saved net / status"]] +
               [list(row) for row in pin_rows] if pin_rows else
               [["Reference", "Component", "Pin", "Pin name", "Saved net / status"],
                ["-", "-", "-", "-", "No placed components"]], [55, 95, 35, 122, 203], styles, compact=True),
        _paragraph("4. Wiring diagram", styles["Section"]),
        _paragraph("Net lines group pins by saved net name. Diagram placement is presentational and does not describe the "
                   "physical route of a PCB track.", styles["BodySmall"]),
    ]
    story.extend(_wiring_drawings(d, parts))
    story.extend([
        _paragraph("Wiring connection table", styles["Subsection"]),
        _paragraph("For nets with more than two members, each row pairs the first listed member with another member of "
                   "that same net. This records shared-net membership, not routing order.", styles["BodySmall"]),
        _table([["From component", "From pin", "To component", "To pin", "Net"]] +
               (connection_rows or [["-", "-", "-", "-", "No multi-pin connections defined"]]),
               [95, 75, 95, 75, 170], styles, compact=True),
        _paragraph("5. Detailed connection and pin reference", styles["Section"]),
        _table([["Net", "Member component pins"]] +
               [[net["name"], ", ".join(_pin_text(pin, refs, parts) for pin in net["pins"])]
                for net in d["nets"]] if d["nets"] else
               [["Net", "Member component pins"], ["-", "No nets are defined"]],
               [90, 420], styles, compact=True),
        _paragraph(f"Unassigned pins requiring review: {len(open_pins)}. "
                   f"Explicitly marked intentionally unconnected: {len(intentional)}.", styles["BodySmall"]),
        _paragraph("Power and ground are not inferred from voltage or pin type. Net labels are reproduced exactly as saved.",
                   styles["BodySmall"]),
        _paragraph("6. PCB layer layout", styles["Section"]),
        _paragraph("The board generator currently defines two copper layers. Layout drawings use saved component positions, "
                   "tracks, vias, silkscreen text, board dimensions, and library pad geometry. No copper zones or explicit "
                   "mounting-hole records are present in the current design model.", styles["BodySmall"]),
        PageBreak(),
        _paragraph("Top copper (F.Cu)", styles["Subsection"]),
        _board_drawing(d, parts, "F.Cu"),
        PageBreak(),
        _paragraph("Bottom copper (B.Cu)", styles["Subsection"]),
        _board_drawing(d, parts, "B.Cu"),
        _paragraph("7. Board skeleton and assembly diagram", styles["Section"]),
        _paragraph("The drawing shows the generated board outline, component placement, reference, rotation and footprint "
                   "pads. Body/courtyard outlines and mounting holes are not represented unless present in the source model.",
                   styles["BodySmall"]),
        PageBreak(),
        _board_drawing(d, parts, assembly=True),
        PageBreak(),
        _paragraph("8. Electrical design information and validation", styles["Section"]),
        _paragraph(f"Netlist summary: {len(d['nets'])} named nets and "
                   f"{sum(len(net['pins']) for net in d['nets'])} assigned pin entries. Power requirements are not specified "
                   "by the current design data.", styles["BodySmall"]),
    ])
    story.extend(_validation_story(validation, validation_error, styles))
    story.extend([
        _paragraph("9. Assembly and testing manual", styles["Section"]),
        _paragraph("These are general assembly steps. Verify component values, polarity, supply requirements and test "
                   "limits against actual part datasheets before applying power.", styles["BodySmall"]),
    ])
    steps = [
        ("1. PCB preparation", "Inspect the fabricated board and verify its outline, layer stack and drill output with the fabricator documentation."),
        ("2. Component identification", "Match each physical part to the BOM reference and footprint. Values not recorded in the design must be verified before assembly."),
        ("3. Component placement", "Use the assembly diagram for reference and rotation. Verify polarity and pin 1 against the part datasheet."),
        ("4. Soldering sequence", "Fit low-profile parts first, then taller parts. Use a suitable soldering process for the actual component and board materials."),
        ("5. Power connection", "Do not apply power until the required supply voltage, polarity and current limits are confirmed from authoritative design data and datasheets."),
        ("6. Initial inspection", "Check placement, polarity, solder bridges, joints and mechanical fit under magnification."),
        ("7. Continuity testing", "With power disconnected, check expected net continuity and unintended shorts against the netlist and board layout."),
        ("8. Power-on testing", "Only after supply limits are known, use a current-limited supply and monitor current and temperature."),
        ("9. Functional testing", "Test each intended input/output against the circuit requirements; requirements absent from project data must be supplied by the designer."),
        ("10. Troubleshooting", "Disconnect power before rework. Compare measured nets and pin assignments to this report and the component datasheets."),
    ]
    story.append(_table([["Step", "Instruction"]] + [list(row) for row in steps], [120, 390], styles))
    story.extend([
        _paragraph("10. Final inspection and manufacturing checklist", styles["Section"]),
        _paragraph("Print this page and check each item when completed. These boxes are not validation results.",
                   styles["BodySmall"]),
        _table([["Done", "Checklist item"]] + [[ "[ ]", item] for item in [
            "Required components purchased and matched to the BOM",
            "PCB fabrication completed and dimensions inspected",
            "Components assembled in the documented positions",
            "Soldering and polarity inspected",
            "Power supply requirements verified before connection",
            "Continuity and short-circuit checks completed",
            "Functional testing completed against project requirements",
            "ERC/DRC findings reviewed and dispositioned",
        ]], [48, 462], styles),
    ])
    return story


def generate(d, name, parts, project_meta=None, validation=None):
    """Return report and separate diagrams; unavailable validation is reported as not run."""
    validation_error = ""
    if validation is None:
        try:
            validation = kicad.check(d)
        except kicad.Unavailable as exc:
            validation_error = str(exc)

    native_schematic_pdf, native_schematic_error = None, ""
    try:
        native_schematic_pdf = _kicad_schematic_pdf(d)
    except kicad.Unavailable as exc:
        native_schematic_error = str(exc)

    from . import exporter
    bom_csv = exporter.bom(d, parts)
    styles = _styles()

    schematic_story = [
        _paragraph("Logical schematic - saved component pins and net labels", styles["Section"]),
        _paragraph("Component pin positions in this document are arranged for readability. Net names are exact saved "
                   "labels; a repeated label means common net membership. This is not a routed-copper drawing.", styles["BodySmall"]),
        *_schematic_cards(d, parts),
        _table([["Reference", "Component", "Pin", "Pin name", "Saved net / status"]] +
               [list(row) for row in _component_pin_map(d, parts)[0]] if d["components"] else
               [["Reference", "Component", "Pin", "Pin name", "Saved net / status"], ["-", "-", "-", "-", "No placed components"]],
               [55, 95, 35, 122, 203], styles, compact=True),
    ]
    schematic_pdf = _simple_pdf(schematic_story, f"{name} - schematic")
    wiring_story = [
        _paragraph("Wiring diagram", styles["Section"]),
        _paragraph("Each shared line represents membership in the saved net; it is not a physical PCB track route.",
                   styles["BodySmall"]),
    ]
    for index, drawing in enumerate(_wiring_drawings(d, parts), 1):
        wiring_story.append(_paragraph(f"Net group page {index}", styles["Subsection"]))
        wiring_story.append(drawing)
    wiring_story.extend([
        _paragraph("Connection table", styles["Subsection"]),
        _table([["From component", "From pin", "To component", "To pin", "Net"]] +
               (_connection_rows(d, parts) or [["-", "-", "-", "-", "No multi-pin connections defined"]]),
               [95, 75, 95, 75, 170], styles, compact=True),
    ])
    wiring_pdf = _simple_pdf(wiring_story, f"{name} - wiring diagram")

    assembly_pdf = _simple_pdf([
        _paragraph("PCB skeleton and assembly diagram", styles["Section"]),
        _paragraph("Generated from the saved board outline, component coordinates, rotations and footprint pad data. "
                   "Part body outlines, mounting holes and mechanical features not recorded in the design are not shown.",
                   styles["BodySmall"]),
        _board_drawing(d, parts, assembly=True),
    ], f"{name} - assembly diagram")
    top_pdf = _simple_pdf([
        _paragraph("PCB top copper layout - F.Cu", styles["Section"]),
        _paragraph("Tracks, vias, pads and board dimensions are drawn from the saved PCB data. Copper zones are not represented in the current project model.",
                   styles["BodySmall"]),
        _board_drawing(d, parts, "F.Cu"),
    ], f"{name} - top copper")
    bottom_pdf = _simple_pdf([
        _paragraph("PCB bottom copper layout - B.Cu", styles["Section"]),
        _paragraph("Tracks, vias, pads and board dimensions are drawn from the saved PCB data. Copper zones are not represented in the current project model.",
                   styles["BodySmall"]),
        _board_drawing(d, parts, "B.Cu"),
    ], f"{name} - bottom copper")

    report_buffer = io.BytesIO()
    report = _ReportDoc(report_buffer, name)
    story = _report_story(d, name, parts, project_meta, validation, validation_error,
                          native_schematic_pdf is not None)
    report.multiBuild(story)
    manual_pdf = report_buffer.getvalue()
    if not PdfReader(io.BytesIO(manual_pdf)).pages:
        raise ValueError("Engineering report PDF has no pages")
    return {
        "manual_pdf": manual_pdf,
        "bom_pdf": bom_pdf(d, name, parts),
        "bom_csv": bom_csv,
        "schematic_pdf": schematic_pdf,
        "kicad_schematic_pdf": native_schematic_pdf,
        "kicad_schematic_error": native_schematic_error,
        "wiring_pdf": wiring_pdf,
        "assembly_pdf": assembly_pdf,
        "top_pdf": top_pdf,
        "bottom_pdf": bottom_pdf,
        "validation": validation,
        "validation_error": validation_error,
    }


def bom_pdf(d, name, parts):
    styles = _styles()
    from . import exporter
    rows, item_table = _bom_pdf_table(d, parts, styles)
    total, currency = exporter.total_bom_cost(rows)
    story = [
        _paragraph("Bill of materials and purchasing list", styles["Section"]),
        _paragraph(f"Project: {name}. Each row groups references with the same library part, saved value and footprint. "
                   "Purchasing data is included only when explicitly verified in the project library.", styles["BodySmall"]),
        item_table,
        Spacer(1, 8),
        _paragraph(f"Required quantity: {sum(row['quantity'] for row in rows)}. " +
                   (f"Estimated total: {currency} {total:.2f}." if total is not None
                    else "Estimated total purchase cost unavailable; verified prices are not recorded for every item."),
                   styles["BodySmall"]),
    ]
    return _simple_pdf(story, f"{name} - bill of materials")


def manual(d, name, parts, project_meta=None):
    return generate(d, name, parts, project_meta=project_meta)["manual_pdf"]
