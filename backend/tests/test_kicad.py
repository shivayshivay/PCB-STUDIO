import json, re, shutil, os, subprocess, pytest
from pathlib import Path
from types import SimpleNamespace
from app import kicad

needs = pytest.mark.skipif(not (os.getenv("KICAD_CLI") or shutil.which("kicad-cli")), reason="KiCad not installed")
part = lambda i, ref, cid, x, **k: {"uuid": i, "ref": ref, "component_id": cid, "x_mm": x, "y_mm": 20, "rot_deg": 0, "side": "front", **k}
def design(comps, **k):
    return {"board": {"width_mm": 60, "height_mm": 40}, "components": comps, "nets": [], "tracks": [], "vias": [], "texts": [], **k}
pair = [part("a", "R1", "Device:R", 10), part("b", "R2", "Device:R", 35)]
nets = [{"name": "N1", "pins": ["a:2", "b:1"]}]
def found(d): return [(i["source"], i["type"], i["target"]) for i in kicad.check(d)["issues"]]

def test_cli_env_path_is_probed_and_reports_version(tmp_path, monkeypatch):
    executable = tmp_path / "kicad-cli.exe"
    executable.write_text("test-only executable path")
    monkeypatch.setattr(kicad, "_configured_cli", "")
    monkeypatch.setenv("KICAD_CLI", str(executable))
    calls = []
    def version(args, **kwargs):
        calls.append(args)
        return SimpleNamespace(returncode=0, stdout="9.0.1", stderr="")
    monkeypatch.setattr(subprocess, "run", version)
    assert kicad.cli_info() == (str(executable), "9.0.1")
    assert calls == [[str(executable), "version"]]

def test_common_windows_install_path_is_detected(tmp_path, monkeypatch):
    executable = tmp_path / "KiCad" / "9.0" / "bin" / "kicad-cli.exe"
    executable.parent.mkdir(parents=True)
    executable.write_text("test-only executable path")
    monkeypatch.delenv("KICAD_CLI", raising=False)
    monkeypatch.setattr(kicad, "_configured_cli", "")
    monkeypatch.setenv("ProgramFiles", str(tmp_path))
    monkeypatch.delenv("ProgramW6432", raising=False)
    monkeypatch.delenv("ProgramFiles(x86)", raising=False)
    monkeypatch.setattr(kicad.shutil, "which", lambda _: None)
    monkeypatch.setattr(subprocess, "run", lambda *a, **k: SimpleNamespace(returncode=0, stdout="8.0.7", stderr=""))
    assert kicad.cli_info() == (str(executable), "8.0.7")

def test_cli_rejects_an_executable_that_fails_version_check(tmp_path, monkeypatch):
    executable = tmp_path / "kicad-cli.exe"
    executable.write_text("test-only executable path")
    monkeypatch.setenv("KICAD_CLI", str(executable))
    monkeypatch.setattr(subprocess, "run", lambda *a, **k: SimpleNamespace(returncode=1, stdout="", stderr="failed"))
    with pytest.raises(kicad.Unavailable, match="version check failed"):
        kicad.cli_info()

def test_no_connect_markers_are_generated_from_explicit_design_data():
    d = design([part("a", "R1", "Device:R", 10)], no_connect=["a:1"])
    output = kicad.schematic(d, {})
    assert "no_connect" in output
    assert "global_label" not in output

def test_pin_connectivity_lists_missing_and_intentional_pins_by_ref():
    d = design(pair, nets=nets, no_connect=["a:1"])
    open_pins, intentional = kicad.pin_connectivity(d)
    assert [(pin["ref"], pin["pin"]) for pin in open_pins] == [("R2", "2")]
    assert [(pin["ref"], pin["pin"]) for pin in intentional] == [("R1", "1")]

def test_footprint_identifiers_are_regenerated_per_component():
    refs = {}
    board = kicad.pcb(design(pair), refs)
    identifiers = re.findall(r'\((?:uuid|tstamp) "([^"]+)"\)', board)
    assert len(identifiers) == len(set(identifiers))
    assert all(identifier in refs for identifier in identifiers)

def test_kicad_runner_reports_timeout_and_cli_failure(tmp_path, monkeypatch):
    executable = tmp_path / "kicad-cli.exe"
    executable.touch()
    source = tmp_path / "input.kicad_sch"
    source.write_text("(kicad_sch)", encoding="utf-8")
    command = ["sch", "erc", str(source)]

    def timeout(*args, **kwargs):
        raise subprocess.TimeoutExpired(args[0], kwargs["timeout"], output=b"partial output", stderr=b"timeout detail")
    monkeypatch.setattr(subprocess, "run", timeout)
    with pytest.raises(kicad.CheckFailure, match="timeout") as error:
        kicad.run(command, tmp_path, str(executable))
    assert error.value.code == "timeout" and error.value.stderr == "timeout detail"

    monkeypatch.setattr(subprocess, "run", lambda *a, **k: SimpleNamespace(
        returncode=2, stdout="bad input", stderr="schematic rejected"))
    with pytest.raises(kicad.CheckFailure, match="exited with code 2") as error:
        kicad.run(command, tmp_path, str(executable))
    assert error.value.code == "cli_failed" and "schematic rejected" in error.value.message

def test_successful_erc_and_drc_parse_controlled_reports(tmp_path, monkeypatch):
    executable = tmp_path / "controlled-kicad-cli.exe"
    executable.touch()
    sch, pcb = tmp_path / "input.kicad_sch", tmp_path / "input.kicad_pcb"
    sch.write_text("(kicad_sch)", encoding="utf-8")
    pcb.write_text("(kicad_pcb)", encoding="utf-8")
    calls = []

    def controlled_cli(args, **kwargs):
        calls.append(args)
        report = Path(args[args.index("--output") + 1])
        payload = {"sheets": [{"violations": []}]} if args[2] == "erc" else {
            "violations": [], "unconnected_items": []}
        report.write_text(json.dumps(payload), encoding="utf-8")
        return SimpleNamespace(returncode=0, stdout="", stderr="")

    monkeypatch.setattr(subprocess, "run", controlled_cli)
    assert kicad.run(["sch", "erc", str(sch)], tmp_path, str(executable))["sheets"]
    assert kicad.run(["pcb", "drc", str(pcb)], tmp_path, str(executable))["violations"] == []
    assert [call[1:3] for call in calls] == [["sch", "erc"], ["pcb", "drc"]]
    assert all(Path(call[call.index("--output") + 1]).is_absolute() for call in calls)

def test_missing_cli_and_invalid_generated_files_are_structured(tmp_path, monkeypatch):
    original_pcb = kicad.pcb
    monkeypatch.setattr(kicad, "cli_info", lambda: (_ for _ in ()).throw(kicad.Unavailable("missing CLI")))
    with pytest.raises(kicad.CheckFailure, match="missing CLI") as error:
        kicad.check(design(pair))
    assert error.value.phase == "configuration" and error.value.code == "kicad_unavailable"

    monkeypatch.setattr(kicad, "cli_info", lambda: (str(tmp_path / "fake-kicad-cli.exe"), "11.0.0"))
    monkeypatch.setattr(kicad, "pcb", lambda d, refs: "")
    with pytest.raises(kicad.CheckFailure, match="Generated PCB file is missing or empty"):
        kicad.check(design(pair))

    monkeypatch.setattr(kicad, "pcb", original_pcb)
    monkeypatch.setattr(kicad, "cli_info", lambda: (str(tmp_path / "fake-kicad-cli.exe"), "11.0.0"))
    monkeypatch.setattr(kicad, "schematic", lambda d, refs: "")
    with pytest.raises(kicad.CheckFailure, match="Generated schematic file is missing or empty"):
        kicad.check(design(pair))

@needs
def test_unrouted_then_routed():
    assert "unconnected_items" in [t for _, t, _ in found(design(pair, nets=nets))]
    track = {"uuid": "t", "layer": "F.Cu", "width_mm": 0.25, "pin": "a:2", "points": [[20.16, 20], [35, 20]]}
    types = [t for _, t, _ in found(design(pair, nets=nets, tracks=[track]))]
    assert "unconnected_items" not in types and "shorting_items" not in types
    assert types.count("pin_not_connected") == 2

@needs
def test_overlap_thin_track_and_outside():
    bad = [part("a", "R1", "Device:R", 10), part("b", "R2", "Device:R", 11), part("c", "R3", "Device:R", 90)]
    thin = {"uuid": "t", "layer": "F.Cu", "width_mm": 0.1, "pin": "a:2", "points": [[20.16, 20], [30, 30]]}
    types = [t for _, t, _ in found(design(bad, nets=[{"name": "N1", "pins": ["a:2", "b:2"]}], tracks=[thin]))]
    assert {"courtyards_overlap", "track_width", "outside_board"} <= set(types)

@needs
def test_every_library_part_loads():
    comps = [part(str(i), f"X{i}", cid, 10, side="back" if i % 2 else "front", rot_deg=90) for i, cid in enumerate(kicad.LIB)]
    assert kicad.check(design(comps))["issues"]

@needs
def test_back_side_geometry_via_and_targets():
    # Device:R pads are 0 and 10.16 mm from origin; on the back they mirror to 0 and -10.16
    comps = [part("a", "R1", "Device:R", 20, side="back"), part("b", "R2", "Device:R", 35, side="back")]
    via = {"uuid": "v", "x_mm": 22, "y_mm": 20, "size_mm": 0.8, "drill_mm": 0.4}
    track = {"uuid": "t", "layer": "B.Cu", "width_mm": 0.25, "pin": "a:1", "points": [[20, 20], [22, 20], [24.84, 20]]}
    issues = kicad.check(design(comps, nets=[{"name": "N1", "pins": ["a:1", "b:2"]}], tracks=[track], vias=[via]))["issues"]
    assert not {"unconnected_items", "shorting_items", "clearance"} & {i["type"] for i in issues}
    assert {i["target"] for i in issues if i["type"] == "pin_not_connected"} == {"a", "b"}

def signed_in(email):
    from fastapi.testclient import TestClient
    from app.main import app
    c = TestClient(app)
    response = c.post("/api/auth/register", json={"email": email, "password": "password123", "name": "T"})
    assert response.status_code == 201, response.text
    return c

def test_json_bom_import_and_isolation():
    a, b = signed_in("x1@x.com"), signed_in("x2@x.com")
    made = a.post("/api/projects/import", json={"name": "Imp", "design": {"revision": 9, **design(pair, nets=nets)}})
    url = f"/api/projects/{made.json()['id']}/export"
    saved = a.get(url + "/json").json()
    assert saved["design"]["nets"] == nets and len(saved["design"]["components"]) == 2
    assert a.post("/api/projects/import", json=saved).status_code == 201
    assert "R1 R2,2,Device:R" in a.get(url + "/bom").text
    bom_pdf = a.get(url + "/bom-pdf")
    assert bom_pdf.status_code == 200 and bom_pdf.headers["content-type"].startswith("application/pdf")
    assert b.get(url + "/json").status_code == 404

def test_no_connect_is_persisted_and_cannot_overlap_a_net():
    a = signed_in("x6@x.com")
    d = design([{**part("a", "R1", "Device:R", 10), "value": "4.7 kOhm"}], no_connect=["a:1"])
    made = a.post("/api/projects/import", json={"name": "NC", "design": {"revision": 0, **d}})
    assert made.status_code == 201
    pid = made.json()["id"]
    saved = a.get(f"/api/projects/{pid}/design").json()
    assert saved["no_connect"] == ["a:1"]
    assert saved["components"][0]["value"] == "4.7 kOhm"
    saved["nets"] = [{"name": "N1", "pins": ["a:1", "a:2"]}]
    assert a.put(f"/api/projects/{pid}/design", json=saved).status_code == 422

def test_failed_check_returns_structured_diagnostic_and_keeps_api_available(monkeypatch):
    from app import main
    a = signed_in("check-error@x.com")
    made = a.post("/api/projects/import", json={
        "name": "Check error", "design": {"revision": 0, **design(pair, nets=nets)}})
    assert made.status_code == 201
    pid = made.json()["id"]

    def fail(_design):
        raise kicad.CheckFailure("DRC", "timeout", "KiCad DRC timed out.", stderr="test diagnostic")

    monkeypatch.setattr(kicad, "check", fail)
    response = a.post(f"/api/projects/{pid}/check")
    assert response.status_code == 503
    assert response.json()["detail"] == {
        "code": "timeout", "phase": "DRC", "message": "KiCad DRC timed out.",
        "stdout": "", "stderr": "test diagnostic",
    }
    assert a.get("/api/me").status_code == 200

def test_kicad_setting_api_validates_path_and_returns_version(tmp_path, monkeypatch):
    from app import kicad
    a = signed_in("x7@x.com")
    executable = tmp_path / "kicad-cli.exe"
    executable.write_text("test-only executable path")
    monkeypatch.delenv("KICAD_CLI", raising=False)
    monkeypatch.setattr(kicad, "_version", lambda path: "10.0.9")
    result = a.put("/api/settings/kicad", json={"path": str(executable)})
    assert result.status_code == 200
    assert result.json()["version"] == "10.0.9"
    assert a.get("/api/settings/kicad").json()["path"] == str(executable)

def test_engineering_pdfs_and_bom_use_saved_design_data():
    import csv, io, json
    from pypdf import PdfReader
    from app import manual
    library = json.loads(Path(kicad.__file__).with_name("components.json").read_text("utf-8"))
    parts = {item["id"]: item for item in library}
    d = design(pair, nets=nets, no_connect=["a:1", "b:2"],
               tracks=[{"uuid": "t", "layer": "F.Cu", "width_mm": 0.25, "pin": "a:2",
                        "points": [[20.16, 20], [35, 20]]}])
    assets = manual.generate(d, "Report test", parts)
    report = PdfReader(io.BytesIO(assets["manual_pdf"]))
    pages = [page.extract_text() or "" for page in report.pages]
    text = " ".join(pages)
    assert len(report.pages) >= 5
    assert all(abs(float(page.mediabox.width) - 595.28) < 1 and
               abs(float(page.mediabox.height) - 841.89) < 1 for page in report.pages)
    assert all(marker in text for marker in ("Project overview", "Bill of materials",
                                              "Circuit schematic", "Wiring diagram",
                                              "Electrical design information", "Final inspection"))
    assert "R1" in " ".join(PdfReader(io.BytesIO(assets["schematic_pdf"])).pages[0].extract_text().split())
    bom = list(csv.DictReader(io.StringIO(assets["bom_csv"].decode("utf-8-sig"))))
    assert bom[0]["References"] == "R1 R2" and bom[0]["Qty"] == "2"
    assert bom[0]["Value"] == "Not specified" and bom[0]["Verified purchase URL"] == ""
    bom_pdf = PdfReader(io.BytesIO(manual.bom_pdf(d, "Report test", parts)))
    assert len(bom_pdf.pages) == 1

def test_complete_package_refuses_to_make_manufacturing_zip_without_kicad():
    from app import exporter
    try:
        kicad.cli_info()
    except kicad.Unavailable:
        pass
    else:
        pytest.skip("KiCad is installed; this test covers the unavailable-engine path only")
    d = design(pair, nets=nets, no_connect=["a:1", "b:2"],
               tracks=[{"uuid": "t", "layer": "F.Cu", "width_mm": 0.25, "pin": "a:2",
                        "points": [[20.16, 20], [35, 20]]}])
    with pytest.raises(kicad.Unavailable, match="KiCad CLI"):
        exporter.project_package(d, "Package_Test", "Package Test", {})

@needs
def test_gerbers_and_drill():
    import io, zipfile
    a = signed_in("x3@x.com")
    track = {"uuid": "t", "layer": "F.Cu", "width_mm": 0.25, "pin": "a:2", "points": [[20.16, 20], [35, 20]]}
    def export(d):
        pid = a.post("/api/projects/import", json={"name": "G", "design": {"revision": 0, **d}}).json()["id"]
        return a.get(f"/api/projects/{pid}/export/gerbers")
    assert export(design(pair, nets=nets)).status_code == 422
    z = zipfile.ZipFile(io.BytesIO(export(design(pair, nets=nets, tracks=[track], no_connect=["a:1", "b:2"])).content))
    names = z.namelist()
    assert len([n for n in names if "Cu" in n or "Mask" in n or "Silk" in n or "Edge" in n]) == 7
    drl = z.read(next(n for n in names if n.endswith(".drl"))).decode()
    assert drl.startswith("M48") and drl.count("X") >= 4
    assert b"D01*" in z.read(next(n for n in names if "F_Cu" in n))

def test_smart_validation_versions_and_limits(monkeypatch):
    from app import ai
    a = signed_in("x4@x.com")
    pid = a.post("/api/projects", json={"name": "S"}).json()["id"]
    url = f"/api/projects/{pid}"
    d = a.get(url + "/design").json()
    d["components"] = [{"uuid": "a", "ref": "R1", "component_id": "Device:R", "x_mm": 5, "y_mm": 5}]
    assert a.put(url + "/design", json=d).status_code == 200
    d.update(revision=1, components=[])
    assert a.put(url + "/design", json=d).status_code == 200
    v = a.get(url + "/versions").json()[0]
    assert len(a.post(url + f"/versions/{v['id']}/restore").json()["components"]) == 1
    bad = '{"name":"n","width_mm":1e999}'
    assert a.post("/api/projects", content=bad, headers={"content-type": "application/json"}).status_code == 422
    codes = [a.post("/api/auth/login", json={"email": "x4@x.com", "password": "wrongpass1"}).status_code for _ in range(10)]
    assert codes[-1] == 429

def test_manual_pdf():
    import io
    from pypdf import PdfReader
    a = signed_in("x5@x.com")
    pid = a.post("/api/projects/import", json={"name": "Manual <1>", "design": {"revision": 0, **design(pair, nets=nets)}}).json()["id"]
    response = a.get(f"/api/projects/{pid}/export/manual")
    assert response.status_code == 200 and response.headers["content-type"].startswith("application/pdf")
    pages = PdfReader(io.BytesIO(response.content)).pages
    text = " ".join(p.extract_text() for p in pages)
    assert len(pages) >= 5 and "Wiring connection table" in text and "R1.2" in text
