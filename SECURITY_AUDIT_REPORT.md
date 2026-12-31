# Security Audit (29 Dec 2026)

## Summary
No SQL injection, hardcoded secrets or cross-user access found. Main risks: outdated Next.js, no login rate limit, unbounded input, frontend listening on all interfaces.
Audit done before the file/UI changes; no security setting or dependency was changed.

## Findings
| # | Sev | Finding | Where | Impact | Fix | Status |
|---|---|---|---|---|---|---|
| 1 | Critical (npm rating) | next 15.5.9 has advisories: request smuggling in rewrites, DoS | frontend/package.json | DoS, proxy abuse; this app uses rewrites | `npm install next@15.5.31`, then `npm audit` | npm audit |
| 2 | High | postcss, sharp (pulled in by next) have advisories | package-lock.json | File read / image library flaws | Re-audit after #1 | npm audit |
| 3 | High | No rate limit on login/register | main.py `login`, `register` | Password guessing | Per-IP and per-account limit | 20 bad logins all answered 401 |
| 4 | Medium | `next dev`/`start` listen on all interfaces | frontend/package.json scripts | App and proxied API reachable from LAN | add `-H 127.0.0.1` | Linux socket test |
| 5 | Medium | No size limits on nets, tracks, vias, texts, ids, request body | main.py `Design` | Memory/disk exhaustion | max_length, body limit | Code review |
| 6 | Medium | `/check` (and new Gerber export) start KiCad with no rate or concurrency limit | main.py, kicad.py | CPU exhaustion | Job queue, per-user limit | Code review |
| 7 | Medium | Cookie has no `Secure` flag; no HTTPS config | main.py `sign_in` | Session theft over HTTP when deployed | Secure=True in production | Code review |
| 8 | Low | Coordinates accept infinity | main.py `Comp` etc. | Corrupts a project | `allow_inf_nan=False`, bounds | Reproduced (200) |
| 9 | Low | No Origin/CSRF token check; relies on SameSite=Lax | main.py | Other apps on same host count as same-site | Verify Origin on writes | Code review |
| 10 | Low | `/docs` public | main.py | API disclosure | Disable in production | 200 |
| 11 | Low | No security headers (CSP, frame, nosniff) | next.config.mjs | Weaker XSS/clickjacking defence | Add headers() | Code review |
| 12 | Low | Register reveals existing email (409) | main.py | Account enumeration | Generic response with email flow | Code review |
| 13 | Low | Expired sessions never purged; no password change; password cut at 72 bytes | main.py | Stale data; weak recovery | Purge job, change-password, byte-length check | Code review |

## Checked, no issue found
SQL: ORM only. Project routes pass `owned()` (IDOR test exists). bcrypt hashing; session token random, stored hashed, HttpOnly, Lax. No CORS enabled. No dangerouslySetInnerHTML; datasheet link restricted to http(s). No uploads, no user-supplied URLs fetched (SSRF), no user-controlled file paths. KiCad run without shell; user strings escaped. `${ENV}` in silkscreen text did not expand into Gerber (tested with control). Python: pip-audit found no known vulnerabilities (bcrypt 5.1.0, fastapi 0.169.1, SQLAlchemy 2.1.10, uvicorn 0.58.0, starlette 1.11.2 here; requirements are unpinned, so audit your venv too).

## Ports
- Source: backend proxy target 127.0.0.1:8000; uvicorn default bind 127.0.0.1:8000; Next default port 3000, all interfaces; PostgreSQL 5432 only if DATABASE_URL set.
- Deployment config: none (no Docker files).
- Listening on your machine: not verified. PowerShell:

      Get-NetTCPConnection -State Listen -LocalPort 3000,8000,5432 | Select LocalAddress,LocalPort,OwningProcess
      Test-NetConnection <your-LAN-IP> -Port 3000   # run from another PC

## Needs live verification
Windows firewall rules, PostgreSQL bind/auth, file permissions on studio.db, HTTPS at deployment, your venv versions.

## Update after fixes
Fixed: #1 (next 15.5.31), #3 (8 logins per email per 5 min; in memory), #4 (127.0.0.1), #5 (list and 2 MB body limits; id string lengths still unbounded; body is read before the size check), #8 (finite numbers).
Open: #2 (npm audit still: 2 high, 1 moderate), #6, #7, #9-#13. New: AI route sends the prompt and part list to Groq; 10 requests per user per hour. Login limit lets an attacker lock an email for 5 minutes.
