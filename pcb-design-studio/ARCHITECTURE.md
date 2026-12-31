# PCB Design Studio: Architecture

## Communication
Browser → Next.js → `/api` rewrite → FastAPI (REST, JSON, HttpOnly session cookie).
WebSocket only for long jobs (DRC, export, 3D conversion), run by a worker queue with timeouts.

## KiCad integration (verify on your installed version)
- `kicad-cli`: `sch erc`, `pcb drc`, gerber/drill/GLB/STEP export. Run as a subprocess with argument lists, never a shell.
- Board and schematic writes: our JSON model → generator → `.kicad_sch` / `.kicad_pcb`, pinned to one KiCad major version, round-trip tested.
- Avoid the SWIG `pcbnew` bindings (being removed). The IPC API in KiCad 9/10 needs the GUI.

## Main technical challenges
1. No stable headless schematic-writing API: own S-expression writer needed.
2. Two sources of truth: KiCad files are authoritative at export/check time; JSON model must map losslessly (stable UUIDs).
3. Autorouting: not in kicad-cli. Use Freerouting via DSN/SES; headless DSN export needs a spike.
4. Component data: import KiCad libraries (check licence); mark each record `verified` or `sample`; datasheet URL.
5. 3D: KiCad ships STEP/VRML; convert to GLB (Blender in worker). Some parts have no model.
6. AI: model returns schema-checked operations; preview, then user approval. No code execution.
7. Untrusted uploads: size limits, path checks, sandboxed workers.

## Database (target: PostgreSQL)
users, sessions, projects, project_versions(project_id, data, created_at),
components, component_pins, footprints, models_3d, jobs(type, status, log), files(project_id, version_id, path, sha256)

## Component record
{id, mpn, manufacturer, category, specs{}, datasheet_url, symbol_ref, footprint_ref,
 model_ref, verified, source, pins[{number, name, electrical_type}]}

## Project model and 2D/3D sync
{schema, board{width_mm,height_mm,thickness}, components[{uuid, ref, component_id, x_mm, y_mm, rot_deg, side}],
 nets[{name, pins[]}], tracks[], vias[]}
One Zustand store; 2D and 3D both render from it. Commands mutate it (undo/redo). No separate 3D positions.
3D maps x,y → X,Z; back side flips; per-footprint model offset applied. GSAP animates view offsets only.

## Manufacturing export
Saved version → generate KiCad files → ERC/DRC → user approval → kicad-cli gerbers + drill → notes → ZIP with version hash.
PDF manual: diagrams plotted from the same version; HTML template → PDF.

## Software
Node 20+, Python 3.11+, PostgreSQL 16, KiCad (pin one major), Blender LTS, Java + Freerouting, ngspice.

## Roadmap (each phase gated by your approval)
1 Auth, dashboard, persistence | 2 Component library + KiCad import | 3 Schematic and PCB editor
4 2D/3D viewer | 5 ERC/DRC | 6 Smart design | 7 Gerber ZIP + PDF | 8 Simulation, routing, versions, hardening
3D steps: real board → real models → alignment → camera → materials → selection → exploded → assembly → layers → performance.
