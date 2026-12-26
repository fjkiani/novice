#!/usr/bin/env bash
# run.sh — boot the FULL local stack and run the Phase 2 Playwright visual proof.
# Postgres must already be up (socket /workspace/pgtmp, port 5433).
set -uo pipefail
cd "$(dirname "$0")/.."

export DATABASE_URL="postgresql://postgres@/novice_slice?host=/workspace/pgtmp&port=5433"
export INTERNAL_SECRET="phase2-e2e-secret"
export FASTAPI_URL="http://localhost:8000"
export TURF_ZONE_ID="00000000-0000-4000-8000-000000000001"
export STOCKFISH_PATH="/workspace/bin/stockfish/stockfish-ubuntu-x86-64-avx2"

cleanup() {
  [[ -n "${UVICORN_PID:-}" ]] && kill "$UVICORN_PID" 2>/dev/null
  [[ -n "${ROOMS_PID:-}" ]] && kill "-$ROOMS_PID" 2>/dev/null
  [[ -n "${NEXT_PID:-}" ]] && kill "$NEXT_PID" 2>/dev/null
}
trap cleanup EXIT

# 0. kill stale servers from earlier runs (bracket pattern: never self-match)
pkill -f 'src/index[.]ts' 2>/dev/null
pkill -f 'next start' 2>/dev/null
pkill -f 'next-server' 2>/dev/null
pkill -f 'uvicorn' 2>/dev/null
sleep 1

# 0.5 CLEAN-SLATE DB: the suite HARD-asserts a fresh ledger (test 11 must
# execute a real purchase + overdraw 402 every run — no skip paths).
psql -h /workspace/pgtmp -p 5433 -U postgres -d postgres -v ON_ERROR_STOP=1 -q \
  -c "DROP DATABASE IF EXISTS novice_slice;" \
  -c "CREATE DATABASE novice_slice OWNER postgres;"
P="psql -h /workspace/pgtmp -p 5433 -U postgres -d novice_slice -v ON_ERROR_STOP=1 -q"
$P -f /workspace/novice/db/sql/001_novice_3d_world.sql
$P -f /workspace/novice/db/sql/002_park_zone.sql
$P -f /workspace/novice/db/sql/003_phase2_ui.sql
$P -f /workspace/novice/db/sql/004_puzzles.sql
$P -f /workspace/novice/db/sql/005_uscf.sql
$P -f /workspace/novice/db/sql/006_mastery_and_llm.sql
$P -f /workspace/novice/db/sql/007_phase4c.sql
$P -f /workspace/novice/db/sql/008_city_missions.sql
$P -f e2e/seed.sql
DATABASE_URL="$DATABASE_URL" /workspace/novice_venv/bin/python /workspace/novice/scripts/seed_lichess_cc0.py
echo "[run.sh] clean-slate DB ready (001-008+seed+puzzles)"

# 1. FastAPI (zero-torch worker) on :8000
/workspace/novice_venv/bin/uvicorn main:app --host 127.0.0.1 --port 8000 \
  --app-dir /workspace/novice/fastapi/app > /workspace/uvicorn.log 2>&1 &
UVICORN_PID=$!
for i in $(seq 1 30); do curl -sf http://localhost:8000/healthz >/dev/null && break; sleep 0.5; done
curl -sf http://localhost:8000/healthz || { echo "FASTAPI_FAILED"; exit 1; }
echo "[run.sh] fastapi up"

# 2. Colyseus on :2567 (own process group for clean teardown; stdout AND stderr
#    both to rooms.log — the boot check parses "[novice-rooms] listening on")
cd /workspace/novice/novice-rooms
setsid npx tsx src/index.ts > /workspace/rooms.log 2>&1 &
ROOMS_PID=$!
cd - >/dev/null
for i in $(seq 1 30); do grep -s "listening on" /workspace/rooms.log >/dev/null && break; sleep 0.5; done
grep "listening on" /workspace/rooms.log || { echo "ROOMS_FAILED"; exit 1; }
echo "[run.sh] rooms up: $(grep 'listening on' /workspace/rooms.log)"

# 3. next start (production build) on :3000
cd /workspace/novice/novice-web
npx next start -p 3000 > /workspace/next.log 2>&1 &
NEXT_PID=$!
for i in $(seq 1 40); do curl -sf http://localhost:3000/api/store/items >/dev/null && break; sleep 0.5; done
curl -sf http://localhost:3000/api/store/items >/dev/null || { echo "NEXT_FAILED"; tail -20 /workspace/next.log; exit 1; }
echo "[run.sh] next up — running playwright"
npx playwright test
RC=$?
echo "PLAYWRIGHT_EXIT=$RC"
exit $RC
