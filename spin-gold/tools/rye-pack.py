#!/usr/bin/env python3
"""Packt Range-Dateien (rye-range-import/1) verschlüsselt in spin-gold/rye.bin.

Aufbau: b"RYE1" + 12 Byte IV + AES-256-GCM(gzip(JSON)). Der Schlüssel kommt NICHT ins Repo.
  python3 rye-pack.py alle_ranges.json [weitere.json ...]           -> neuer Schlüssel wird ausgegeben
  RYE_KEY=<schlüssel> python3 rye-pack.py alle_ranges.json            -> vorhandenen Schlüssel weiterverwenden
Danach in turnier.js BUNDLE_V auf die ausgegebene Version setzen (sonst laden Geräte das alte Paket aus dem Cache).
"""
import base64, gzip, hashlib, json, os, sys
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

KEEP = ("id", "viewer", "category", "variant", "position", "combos_total", "coverage_pct", "notes", "actions")
ranges, seen = [], {}
for path in sys.argv[1:]:
    doc = json.load(open(path, encoding="utf-8"))
    for r in (doc["ranges"] if isinstance(doc, dict) else doc):
        r = {k: r[k] for k in KEEP if k in r}
        r["actions"] = [{"name": a.get("name"), "color": a.get("color"), "combos": a.get("combos"), "hands": a.get("hands", {})} for a in r.get("actions", [])]
        if r.get("id") in seen: ranges[seen[r["id"]]] = r
        else: seen[r.get("id")] = len(ranges); ranges.append(r)
if not ranges: sys.exit("keine Ranges gefunden")
plain = gzip.compress(json.dumps({"format": "rye-range-import/1", "ranges": ranges}, ensure_ascii=False, separators=(",", ":")).encode(), 9)
key_txt = os.environ.get("RYE_KEY")
key = base64.urlsafe_b64decode(key_txt + "=" * (-len(key_txt) % 4)) if key_txt else AESGCM.generate_key(bit_length=256)
assert len(key) == 32, "Schlüssel muss 32 Byte haben"
iv = os.urandom(12)
blob = b"RYE1" + iv + AESGCM(key).encrypt(iv, plain, None)
out = os.environ.get("RYE_OUT", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "rye.bin"))
open(out, "wb").write(blob)
print("Ranges:", len(ranges), "| Bytes:", len(blob), "| Version:", hashlib.sha1(blob).hexdigest()[:10])
if not key_txt: print("Schlüssel:", base64.urlsafe_b64encode(key).decode().rstrip("="))
