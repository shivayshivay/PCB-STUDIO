"""Groq (OpenAI-compatible) assistant. Replies are proposals: validated here, approved by the user."""
import json, math, os, secrets
import openai

BASE_URL = "https://api.groq.com/openai/v1"

class AIError(Exception):
    def __init__(self, message, status=503):
        super().__init__(message); self.status = status

def settings():
    key, model = os.getenv("GROQ_API_KEY", "").strip(), os.getenv("GROQ_MODEL", "").strip()
    missing = [n for n, v in (("GROQ_API_KEY", key), ("GROQ_MODEL", model)) if not v or v.startswith("your_")]
    if missing: raise AIError(f"AI is not configured. Set {' and '.join(missing)} in backend/.env and restart.")
    return key, model

def chat(system, user):
    key, model = settings()
    client = openai.OpenAI(api_key=key, base_url=BASE_URL, max_retries=0, timeout=float(os.getenv("GROQ_TIMEOUT", "30")))
    extra = {"reasoning_effort": "low"} if model.startswith("openai/gpt-oss") else {}
    try:
        r = client.chat.completions.create(model=model, max_completion_tokens=int(os.getenv("GROQ_MAX_TOKENS", "3000")),
            response_format={"type": "json_object"}, messages=[{"role": "system", "content": system}, {"role": "user", "content": user}], **extra)
    except openai.RateLimitError as e:
        wait = e.response.headers.get("retry-after")
        raise AIError("Groq rate limit or quota reached." + (f" Try again in {wait} s." if wait else " Try again later."), 429)
    except (openai.AuthenticationError, openai.PermissionDeniedError):
        raise AIError("Groq rejected the API key. Check GROQ_API_KEY.")
    except openai.NotFoundError:
        raise AIError("Groq does not offer this model. Check GROQ_MODEL.")
    except openai.APITimeoutError:
        raise AIError("Groq timed out. Try again.")
    except openai.APIConnectionError:
        raise AIError("Cannot reach Groq. Check the connection.")
    except openai.APIStatusError as e:
        detail = e.response.text[:1000] if e.response else str(e)
        print("GROQ API ERROR:", detail)
        raise AIError(f"Groq request failed (HTTP {e.status_code}): {detail}")
    try:
        choice = r.choices[0]
        if choice.finish_reason == "length": raise AIError("AI reply was cut off. Ask for less, or raise GROQ_MAX_TOKENS.")
        data = json.loads(choice.message.content)
        if not isinstance(data, dict): raise ValueError
        return data
    except (ValueError, TypeError, IndexError, AttributeError):
        raise AIError("AI reply was not valid. Nothing was changed.")

def propose(prompt, parts, d):
    catalog = ";".join(f"{c['id']}(" + ",".join(f"{p['number']}={p['name']}" for p in c["pins"]) + ")" for c in parts.values())
    refs = {c["uuid"]: c["ref"] for c in d["components"]}
    design = {"board_mm": [d["board"]["width_mm"], d["board"]["height_mm"]],
              "parts": [[c["ref"], c["component_id"], c["x_mm"], c["y_mm"]] for c in d["components"]],
              "nets": [[f"{refs[p.split(':')[0]]}.{p.split(':', 1)[1]}" for p in n["pins"]] for n in d["nets"]]}
    system = ('PCB design assistant. Reply with one JSON object: {"components":[{"key":"C1","component_id":"Device:R","value":"10k","reason":"Current limiting","x_mm":10,"y_mm":10}],'
              '"board":{"width_mm":60,"height_mm":40,"radius_mm":20},"missing":["part needed but not in catalog, with rating"],"nets":[{"name":"VCC","pins":["C1.1","C2.1"]}],"moves":[{"ref":"R1","x_mm":15,"y_mm":20,"reason":"Improve placement"}],"explanation":"","warnings":[]}. '
              "components = new parts only, component_id from the catalog. Use empty lists when only advising. "
              "State missing parts and unverified assumptions in warnings. Be brief. "
              "Work like a careful hardware engineer. Add support parts the user did not mention (decoupling and bulk capacitors, "
              "pull-ups, current limit resistors, protection diode, fuse, power switch, connectors) and give each a value. "
              "Connect every power and ground pin. Check power budget and supply voltage against the request; if it is physically "
              "impossible, say so first in warnings (a bridged amplifier gives at most V*V/(2*R) watts). "
              "Never invent a part: list it in missing. A circle board has width=height and radius=half.\nCatalog: " + catalog)
    return chat(system, json.dumps({"request": prompt, "design": design}, separators=(",", ":")))

def explain(issue):
    r = chat('Explain a KiCad ERC/DRC finding to a student. Reply with JSON {"explanation":"","fix":""}, under 80 words each.', json.dumps(issue))
    if not isinstance(r.get("explanation"), str) or not isinstance(r.get("fix"), str):
        raise AIError("AI reply was not valid.")
    return {"explanation": r["explanation"][:800], "fix": r["fix"][:800]}

def span(part):
    pads = (part.get("footprint") or {}).get("pads") or [{"x": 0, "y": 0, "w": 2, "h": 2}]
    return (min(p["x"] - p["w"] / 2 for p in pads), min(p["y"] - p["h"] / 2 for p in pads),
            max(p["x"] + p["w"] / 2 for p in pads), max(p["y"] + p["h"] / 2 for p in pads))

def free_spot(box, taken, board, want):
    """Nearest position to `want` where the part is on the board and 1.5 mm clear of others."""
    w, h = board["width_mm"], board["height_mm"]
    r = min(board.get("radius_mm", 0), w / 2, h / 2)
    def inside(x, y):
        cx, cy = min(max(x, r), w - r), min(max(y, r), h - r)
        return 0 <= x <= w and 0 <= y <= h and (x - cx) ** 2 + (y - cy) ** 2 <= r * r + 1e-6
    spots = sorted(((x * 2.0, y * 2.0) for x in range(int(w // 2) + 1) for y in range(int(h // 2) + 1)),
                   key=lambda p: (p[0] - want[0]) ** 2 + (p[1] - want[1]) ** 2)
    for x, y in spots:
        a = (x + box[0] - 0.75, y + box[1] - 0.75, x + box[2] + 0.75, y + box[3] + 0.75)
        if all(inside(px, py) for px in (a[0], a[2]) for py in (a[1], a[3])) and not any(
                a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3] for b in taken):
            return (x, y), a
    return None, None

def validate(raw, parts, d):
    board = dict(d["board"])
    new = raw.get("board")
    if isinstance(new, dict):
        nums = {k: new.get(k) for k in ("width_mm", "height_mm", "radius_mm")}
        if all(isinstance(v, (int, float)) and math.isfinite(v) for v in nums.values()) and 20 <= nums["width_mm"] <= 500 and 20 <= nums["height_mm"] <= 500:
            if not d["components"]:  # never reshape a board that already has parts
                board = {**nums, "radius_mm": max(0, min(nums["radius_mm"], 250))}
    rows = lambda k: [x for x in raw.get(k, []) if isinstance(x, dict)] if isinstance(raw.get(k), list) else []
    warnings = [str(w)[:300] for w in raw.get("warnings", [])[:10]] if isinstance(raw.get("warnings"), list) else []
    def point(c):
        x, y = c.get("x_mm"), c.get("y_mm")
        ok = all(isinstance(v, (int, float)) and math.isfinite(v) for v in (x, y))
        return (x, y) if ok and 0 <= x <= board["width_mm"] and 0 <= y <= board["height_mm"] else None
    taken = []
    for c in d["components"]:
        x, y = c.get("x_mm"), c.get("y_mm")
        if not all(isinstance(v, (int, float)) and math.isfinite(v) for v in (x, y)):
            continue
        b = span(parts[c["component_id"]])
        taken.append((x + b[0], y + b[1], x + b[2], y + b[3]))
    existing = {c["ref"]: (c["uuid"], c["component_id"]) for c in d["components"]}
    ids, comps = dict(existing), []
    for c in rows("components")[:40]:
        key, cid = str(c.get("key")), c.get("component_id")
        if not isinstance(cid, str) or cid not in parts or key in ids:
            warnings.append(f"Rejected part: {str(cid)[:60]}"); continue
        ids[key] = (secrets.token_hex(12), cid)
        at, box = free_spot(span(parts[cid]), taken, board, point(c) or (board["width_mm"] / 2, board["height_mm"] / 2))
        if not at:
            warnings.append(f"No room on board for {cid}. Use a bigger board."); ids.pop(key); continue
        taken.append(box)
        comps.append({"uuid": ids[key][0], "component_id": cid, "value": str(c.get("value") or "")[:80],
                      "reason": str(c.get("reason", ""))[:300], "x_mm": at[0], "y_mm": at[1]})
    net_of = {p: n["name"] for n in d["nets"] for p in n["pins"]}
    used, claimed, nets = set(), set(), []
    for n in rows("nets")[:80]:
        pins = []
        for ref in n.get("pins", []) if isinstance(n.get("pins"), list) else []:
            key, _, num = str(ref).rpartition(".")
            full = f"{ids[key][0]}:{num}" if key in ids else ""
            if full and full not in used and num in {p["number"] for p in parts[ids[key][1]]["pins"]}: pins.append(full)
            else: warnings.append(f"Rejected connection {str(ref)[:40]}")
        touched = {net_of[p] for p in pins if p in net_of}
        if len(touched) > 1 or touched & claimed:  # would join two existing nets
            warnings.append(f"Rejected net {str(n.get('name'))[:40]}: it would merge existing nets."); continue
        if len(set(pins)) > 1:
            claimed |= touched; used |= set(pins)
            nets.append({"name": str(n.get("name") or "NET")[:40], "pins": list(dict.fromkeys(pins))})
    moves = []
    for m in rows("moves")[:40]:
        ref, at = str(m.get("ref")), point(m)
        if ref in existing and at: moves.append({"uuid": existing[ref][0], "ref": ref, "x_mm": at[0], "y_mm": at[1], "reason": str(m.get("reason", ""))[:300]})
        else: warnings.append(f"Rejected move of {ref[:20]}")
    missing = [str(m)[:200] for m in raw.get("missing", [])[:30]] if isinstance(raw.get("missing"), list) else []
    return {"board": board, "missing": missing, "components": comps, "nets": nets, "moves": moves, "explanation": str(raw.get("explanation", ""))[:2000], "warnings": warnings}