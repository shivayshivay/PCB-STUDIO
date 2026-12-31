# Tests (Linux, KiCad 10.0.9)
- Backend pytest: 10 passed (auth, project isolation, save/reload, ERC/DRC, JSON/BOM/import, Gerber + Excellon contents).
- Frontend production build with type check: passed. Lint: NOT run (no linter configured).
- Headless browser: save status; JSON, KiCad, BOM downloads; Gerber refused with DRC error; tooltip absent at 2.5 s, shown at 3.4 s, cancelled on leave; import; no horizontal overflow at 800 px.
- Console: no page exceptions. Resource errors seen: 401 before login, 422 from blocked Gerber, font host unreachable in sandbox.
- Not tested: successful Gerber download through the UI (covered by API test), Gerbers in a viewer, Windows, touch, keyboard-focus tooltip, save-failed warning, KiCad zip opened in KiCad GUI.

## Phases 6-8
12 pytest passed (adds AI output validation with a stub, restore, finite numbers, login limit, PDF text). Build passed.
Browser: missing-key message, stubbed proposal accepted, manual downloaded, no page errors.
NOT tested: a real AI call, history panel in browser, PDF layout by eye, Windows.

## Groq migration
20 pytest passed. Groq behaviour tested with a local fake server through the real openai client: missing key, 401, 404, 429, 500 (one request, no retry), reply validation, no AI call from editor operations.
Backend started under uvicorn and loaded .env. Browser: 0 AI calls during editing and ERC/DRC; not-configured message shown.
NOT tested: any real Groq request (api.groq.com unreachable here), proposal with moves accepted in browser, timeout.
pip-audit: pillow 13.0.0 (via reportlab) CVE-2026-137940, no fix version listed. Earlier "no known vulnerabilities" no longer holds.
