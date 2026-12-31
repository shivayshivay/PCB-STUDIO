# PCB Design Studio (Phase 1)

Windows CMD, two terminals.

    cd backend
    python -m venv .venv && .venv\Scripts\activate
    pip install -r requirements.txt
    uvicorn app.main:app --reload

    cd frontend
    npm install
    npm run dev

Open http://localhost:3000. Tests: `cd backend` then `python -m pytest`.

Database: SQLite by default. For PostgreSQL, before starting:
`set DATABASE_URL=postgresql+psycopg://USER:PASSWORD@localhost:5432/studio`

## Component library (Phase 2)
Parts come from KiCad 7.0.11 libraries (CC-BY-SA 4.0 with library exception), stored in `backend/app/components.json`.
Add more (in `backend`): `python -m app.kicad_import SYMBOL_DIR FOOTPRINT_DIR Lib:Name[=FpLib:Footprint][@Category]`
Generic parts (R, C, L, LED) have a default footprint chosen by this project; change it to match your real part.

## 3D view (Phase 4)
Models: KiCad packages3d 7.0.11 (CC-BY-SA 4.0 with library exception), in `frontend/public/models`.
After adding parts, from `backend`: `python -m app.fetch_models FOOTPRINT_DIR MODEL_DIR`

## ERC / DRC (Phase 5)
Needs KiCad 8 or later (tested with 10.0.9). The backend searches PATH and common Windows KiCad install folders, then runs `kicad-cli version` before using the executable. You can also set an exact path in Download > KiCad CLI settings. That UI choice lasts for the current backend process; use `KICAD_CLI` to configure the path across restarts (the environment variable takes priority). For example, before starting the backend (CMD, adjust version folder):
`set KICAD_CLI=C:\Program Files\KiCad\10.0\bin\kicad-cli.exe`
Rules: clearance 0.2, track 0.2, hole 0.3, via 0.6, edge 0.3 mm (`PROJECT` in `backend/app/kicad.py`). Confirm with your fab.
After adding parts, from `backend`: `python -m app.build_kicad_lib SYMBOL_DIR FOOTPRINT_DIR`

ERC/DRC results are reported only after KiCad runs them. Open pins must either be connected in the design or explicitly marked intentionally unconnected in the selected component's pin list; the latter are written as KiCad no-connect markers. Gerber/Excellon export runs KiCad validation first and blocks unless required generated layers and drill output are present and the readiness checks pass. The generated board currently has a rectangular Edge.Cuts outline and a two-copper-layer stack; review the fabrication files with your board house before ordering.

## Engineering documentation and project package
The Download menu provides an A4 engineering manual, PDF and CSV BOMs, KiCad source, validated manufacturing export, and a complete project package. Reports use the saved design and mark unavailable component values, purchasing information, specifications and power limits as unspecified. If KiCad cannot run, the PDF records ERC/DRC as not run; it never reports a successful check. Gerber/Excellon export and the complete package require genuine KiCad checks, passing readiness checks, and verified output layers.

Component values can be entered in the selected component's inspector; absent values remain explicitly unspecified. The package includes the manual, separate A4 logical schematic/wiring/assembly and top/bottom layout PDFs, BOM PDF/CSV, project JSON, KiCad schematic/PCB/project files, and KiCad-generated Gerber/Excellon files. If KiCad can render its native schematic, that PDF is included as an additional document. A package is refused rather than populated with placeholder manufacturing output if validation or file checks fail. The current board model is two-layer and does not model copper zones or explicit mounting-hole records.

## Smart design and history
`pip install -r requirements.txt` again. AI setup is below.
History keeps up to 50 snapshots (at most one per 5 minutes of editing, plus one before each restore).

## AI assistant (Groq)
In `backend` (CMD): `if not exist .env copy .env.example .env`, then edit `.env`.
`GROQ_API_KEY` from console.groq.com, `GROQ_MODEL` e.g. `openai/gpt-oss-20b`.
Test: `python -m app.check_groq`. Requests are sent only when you press Ask AI or Explain with AI (10 per user per hour).
