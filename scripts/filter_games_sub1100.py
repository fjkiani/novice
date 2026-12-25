import sys
def tc_class(tc):
    if not tc or tc == "-": return None
    try:
        if "+" in tc: base, inc = tc.split("+"); base = int(base); inc = int(inc)
        else: base, inc = int(tc), 0
    except ValueError: return None
    if base == 0: return None
    total = base + inc * 40
    if total < 180: return "bullet"
    if total < 480: return "blitz"
    if total <= 1500: return "rapid"
    return "classical"

# Per-bucket acceptance windows (center +-window). Modern Lichess rapid is
# rating-inflated at the bottom: a strict +-50 window around 400 yields <20
# rapid games per 300k (measured on a 50MB sample of 2026-11), so windows are
# widened per bucket; the actual window is stored in boss_calibration.json.
BUCKET_RULE = {400: (-150, 150), 600: (-100, 100), 800: (-75, 75)}
buckets = {400: [], 600: [], 800: []}
state = None
for line in sys.stdin:
    if line.startswith("[Event "):
        state = {"lines": [line], "keep": False, "elos": [], "we": None, "be": None, "tc": None, "in_moves": False}
        continue
    if state is None: continue
    if not state["in_moves"] and line.startswith("["):
        state["lines"].append(line)
        tag = line.split(" ", 1)[0]
        val = line.split('"')[1] if '"' in line else ""
        if tag == "[TimeControl": state["tc"] = tc_class(val)
        elif tag == "[WhiteElo":
            try: state["we"] = int(val)
            except ValueError: state["we"] = None
        elif tag == "[BlackElo":
            try: state["be"] = int(val)
            except ValueError: state["be"] = None
            we, be = state["we"], state["be"]
            if state["tc"] and we and be:
                state["elos"] = [b for b in buckets
                                 if max(we, be) - min(we, be) <= 200
                                 and b + BUCKET_RULE[b][0] <= we <= b + BUCKET_RULE[b][1]
                                 and b + BUCKET_RULE[b][0] <= be <= b + BUCKET_RULE[b][1]]
                state["keep"] = bool(state["elos"])
    elif not state["in_moves"] and line.strip() == "":
        state["in_moves"] = True; state["lines"].append(line)
    elif state["in_moves"]:
        state["lines"].append(line)
        if line.strip() and not line.startswith("[") and ("1-0" in line or "0-1" in line or "1/2-1/2" in line):
            if state["keep"]:
                for b in state["elos"]: buckets[b].append("".join(state["lines"]))
            state = None
            if all(len(v) >= 300 for v in buckets.values()):
                print("[games] all buckets full", flush=True); break

with open("/workspace/p4/bucket_games.pgn", "w") as f:
    for b, games in buckets.items():
        f.write(f"### BUCKET {b} n={len(games)}\n")
        f.writelines(games)
for b, games in buckets.items(): print(f"[games] bucket {b}: {len(games)}")
