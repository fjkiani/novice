"""ratings_adapter.py — Phase 4A. US Chess Federation ratings API v2 client.

Endpoints (official, parent-consented single lookup only):
  GET https://ratings-api.uschess.org/api/v2/members/{uscf_id}
  GET https://ratings-api.uschess.org/api/v2/affiliates/{affiliate_id}
Auth: X-Api-Key header from USCHESS_API_KEY.

PRIVACY CONTRACT (test-asserted): only uscf_id, per-system rating numbers,
rating-system labels, affiliate name and sync metadata are stored or returned.
Birth year and gender are NEVER requested, stored, logged or returned.

Known v2 quirks, handled explicitly:
  - "Size": number of games in the rating system; a system with Size <= 100
    has too few games to be meaningful and is reported but flagged thin.
  - The v2 field "UseUnofficialRatings" is a flag, not a label; the surface
    string is always "Official Supplement Rating" (honest, per redline).
  - "Fide" may be false/absent for most juniors; NOTHING depends on it.

DRY RUN: with USCHESS_API_KEY unset (or DRY_RUN=1), a deterministic fixture is
returned and source_status='dry_run' (surfaces as BLOCKED_PENDING_USCHESS_API_KEY).
"""
from __future__ import annotations

import hashlib
import json
import os
from datetime import datetime, timezone

import urllib.request

USCF_BASE = os.environ.get("USCF_BASE", "https://ratings-api.uschess.org/api/v2")
CONTACT_UA = os.environ.get("NOVICE_CONTACT_UA", "Novice-Family-Chess/0.1 (parent-consent lookup; contact: support@novice.example)")

OFFICIAL_SUPPLEMENT_LABEL = "Official Supplement Rating"


class UscfResult(dict):
    pass


def _fixture(uscf_id: str) -> dict:
    """Deterministic DRY_RUN member payload shaped like a real v2 response.
    Seeded by the id hash so the same id always yields the same fixture."""
    h = int(hashlib.sha256(uscf_id.encode()).hexdigest()[:8], 16)
    return {
        "uscf_id": uscf_id,
        "name": "DRY RUN MEMBER",
        "ratings": [
            {"system": "Regular", "rating": 400 + (h % 500), "Size": 60 + (h % 80)},
            {"system": "Quick", "rating": 400 + (h % 500), "Size": 40 + (h % 60)},
        ],
        "UseUnofficialRatings": False,
        "Fide": False,  # deliberately present-and-ignored (quirk contract)
        "affiliate": {"affiliate_id": f"A{h % 9000 + 1000}", "name": "Dry Run Chess Club"},
    }


def fetch_member(uscf_id: str) -> dict:
    """Return the normalized member record. Raises RuntimeError on API errors."""
    api_key = os.environ.get("USCHESS_API_KEY", "")
    if not api_key or os.environ.get("DRY_RUN") == "1":
        raw = _fixture(uscf_id)
        status = "dry_run"
    else:
        req = urllib.request.Request(
            f"{USCF_BASE}/members/{uscf_id}",
            headers={"X-Api-Key": api_key, "User-Agent": CONTACT_UA, "Accept": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=10) as resp:  # nosec B310 - official https API
            raw = json.loads(resp.read().decode("utf-8"))
        status = "live"

    ratings = []
    for r in raw.get("ratings", []):
        size = int(r.get("Size", 0))
        ratings.append({
            "system": r.get("system", "Unknown"),
            "rating": int(r["rating"]),
            # honest thin-sample disclosure (v2 quirk: Size <= 100)
            "thin_sample": size <= 100,
            "size": size,
            "label": OFFICIAL_SUPPLEMENT_LABEL,
        })
    aff = raw.get("affiliate") or {}
    return {
        "uscf_id": uscf_id,
        "ratings": ratings,
        "affiliate_name": aff.get("name"),
        "affiliate_id": aff.get("affiliate_id"),
        # surfaced as-is so /parent can say exactly what the flag is
        "use_unofficial_ratings": bool(raw.get("UseUnofficialRatings", False)),
        "source_status": status,
        "blocked_pending_uschess_api_key": status == "dry_run",
        "last_synced_at": datetime.now(timezone.utc).isoformat(),
        # privacy: birth year / gender are stripped here if a future v2 payload
        # ever includes them. They never reach the DB or the response.
        "_dropped_fields": [k for k in raw.keys() if k.lower() in ("birth_year", "birthyear", "gender", "sex", "dob")],
    }
