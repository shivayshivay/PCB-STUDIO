# Implementation
| File | Change | Why |
|---|---|---|
| backend/app/main.py | import and export routes | download and reopen projects |
| backend/app/exporter.py (new) | BOM, KiCad zip, Gerber + drill zip | real exports from saved design |
| backend/tests/test_kicad.py | export/import tests | verification |
| frontend/app/Editor.tsx | Save, Save as, Download, status, Layers icon | file management |
| frontend/app/page.tsx | card download, import, leave warning | file management |
| frontend/app/api.ts | `download()` | show export errors |
| frontend/app/Tooltip.tsx (new), layout.tsx | 3 s tooltip | requested |
| frontend/app/globals.css | icons, menu, tooltip, narrow layout | UI |

Architecture, database and authentication unchanged. Gerbers need KiCad 8+ (KICAD_CLI) and are blocked while DRC has errors.
Not offered: PDF documentation (not built). Security findings not yet fixed.

## Phases 6-8
Added ai.py, manual.py, Panels.tsx, project_versions table; main.py routes and limits.

## Groq migration
Created: backend/.env.example, app/check_groq.py, tests/test_ai.py. Rewritten: app/ai.py. Modified: app/main.py, requirements.txt (+openai, +python-dotenv; no Anthropic SDK was ever installed, calls used httpx), .gitignore, README.md, SECURITY_AUDIT_REPORT.md, tests/test_kicad.py, Panels.tsx, Editor.tsx, globals.css.
Removed: Anthropic URL, headers, ANTHROPIC_API_KEY, AI_MODEL, default Claude model.
Env: GROQ_API_KEY, GROQ_MODEL; optional GROQ_MAX_TOKENS (3000), GROQ_TIMEOUT (30).
