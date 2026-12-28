#!/usr/bin/env python3
"""Syntax-check inline JavaScript in the key Nearestor account pages."""
import pathlib
import re
import subprocess
import tempfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
FILES = [
    "index.html",
    "provider-register.html",
    "delivery-login.html",
    "account-switch.html",
    "reset-password.html",
    "delivery-partner.html",
    "delivery-operations.html",
    "delivery-person.html",
    "provider-dashboard.html",
    "store-register.html",
    "store-login.html",
    "store-dashboard.html",
    "stores.html",
    "admin-stores.html",
    "admin-store-settlements.html",
]
SCRIPT_RE = re.compile(r"<script\b(?![^>]*\bsrc=)[^>]*>(.*?)</script\s*>", re.I | re.S)

for relative in FILES:
    path = ROOT / relative
    html = path.read_text(encoding="utf-8")
    for number, match in enumerate(SCRIPT_RE.finditer(html), start=1):
        code = match.group(1)
        if not code.strip():
            continue
        with tempfile.NamedTemporaryFile("w", suffix=".js", encoding="utf-8") as temp:
            temp.write(code)
            temp.flush()
            result = subprocess.run(["node", "--check", temp.name], text=True, capture_output=True)
        if result.returncode:
            raise SystemExit(f"JavaScript syntax error in {relative}, inline script {number}:\n{result.stderr}")
    print(f"JavaScript syntax OK: {relative}")
