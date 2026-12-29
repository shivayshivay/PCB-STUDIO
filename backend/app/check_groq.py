"""One small request to test the key and model: python -m app.check_groq"""
from pathlib import Path
from dotenv import load_dotenv
from . import ai

load_dotenv(Path(__file__).parents[1] / ".env")
try:
    print("OK:", ai.chat('Reply with JSON {"ok":true}', "ping"))
except ai.AIError as e:
    raise SystemExit(f"FAILED: {e}")
