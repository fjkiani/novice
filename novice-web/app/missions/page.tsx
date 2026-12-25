"use client";

/**
 * /missions — Phase 4C Heist Hub + mission modes.
 *   Hub: 4 rarity-framed cards fed ONLY by GET /api/missions/hub (games,
 *        mission_runs, blunder_cards). No data -> an em dash, never invented.
 *   Vault Heist: 5 padlocks, MM:SS clock (server deadline_at - server_now),
 *        3 alarm pips, streak + bounty — every number is server state.
 *   Catch the Trap: Trap Master portrait (Watch -> Punish -> Reversed), gold
 *        arrows during the watch, short authored kid copy per verified trap.
 * Timers, strikes and payouts stay SERVER-authoritative (mission_runs).
 */
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Chess } from "chess.js";
import { TacticalBoard, type BoardArrow } from "@/components/arcade/TacticalBoard";
import { ArcadeShell, useBoardSize } from "@/components/arcade/ArcadeShell";
import { AlarmPip, ClockIcon, CoinIcon, PadlockIcon, StarIcon } from "@/components/arcade/Icons";
import { DojoArt, TrapArt, TrapMasterPortrait, VaultArt, WraithArt, type TrapMood } from "@/components/arcade/HubArt";

interface VaultStartDto {
  run_id: string; n_puzzles: number; deadline_at: string; server_now?: string; max_strikes: number;
  puzzle_index: number; strikes?: number; streak?: number; bounty?: number;
  first_puzzle: { fen: string; setup_move_uci: string; themes: string[] };
}
interface MissionResultDto {
  status: "active" | "won" | "lost" | "expired";
  solved?: boolean; strikes?: number; strikes_left?: number; coins_awarded: number;
  puzzle_index?: number; streak?: number; best_streak?: number; bounty?: number;
  next_puzzle?: { fen: string; setup_move_uci: string; themes: string[] };
  reason?: string;
}
interface TrapStartDto {
  run_id: string; trap_name: string; watch_san: string[]; watch_uci: string[];
  board_fen: string; engine_note: string;
}
interface TrapResultDto { status: "won" | "lost"; punish_uci: string; trap_name: string; coins_awarded: number; }
interface HubCard {
  key: "story_raid" | "vault_heist" | "catch_the_trap" | "comeback_dojo";
  title: string; rarity: "legendary" | "epic" | "rare" | "common"; bounty: number;
  stars: number | null; status: string; status_text: string;
  zone?: string; target_elo?: number;
}

export default function MissionsPage() {
  return <Suspense fallback={null}><Missions /></Suspense>;
}

function Missions() {
  // mount-gate: SSR renders the same empty shell as the first client render
  // (React #418 hydration mismatch otherwise — the mode tree depends on the
  // client-only childId query param)
  const [childId, setChildId] = useState("");
  const [mode, setMode] = useState<"pick" | "vault" | "trap">("pick");
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setChildId(q.get("childId") ?? "");
    const m = q.get("mode");
    if (m === "vault" || m === "trap") setMode(m);
  }, []);

  if (!childId) {
    return <main style={{ minHeight: "100vh", background: "#0d0f14" }}><div data-testid="missions-msg" /></main>;
  }
  if (mode === "vault") return <Vault childId={childId} onQuit={() => setMode("pick")} />;
  if (mode === "trap") return <Trap childId={childId} onQuit={() => setMode("pick")} />;
  return <Hub childId={childId} onPick={setMode} />;
}

/* ---------------- Heist Hub ---------------- */

const RARITY: Record<HubCard["rarity"], { color: string; label: string }> = {
  legendary: { color: "#ffd34d", label: "LEGENDARY" },
  epic: { color: "#c9a2ff", label: "EPIC" },
  rare: { color: "#7cc7ff", label: "RARE" },
  common: { color: "#7ee08a", label: "COMMON" },
};
const FALLBACK: HubCard[] = [
  { key: "story_raid", title: "Story Raid: Fork Wraith", rarity: "legendary", bounty: 50, stars: null, status: "unknown", status_text: "—", zone: "Washington Square", target_elo: 800 },
  { key: "vault_heist", title: "Vault Heist", rarity: "epic", bounty: 50, stars: null, status: "unknown", status_text: "—" },
  { key: "catch_the_trap", title: "Catch the Trap", rarity: "rare", bounty: 40, stars: null, status: "unknown", status_text: "—" },
  { key: "comeback_dojo", title: "Comeback Dojo", rarity: "common", bounty: 25, stars: null, status: "unknown", status_text: "—" },
];
const BLURB: Record<HubCard["key"], string> = {
  story_raid: "Beat the boss at his stone table",
  vault_heist: "5 puzzles before the alarm",
  catch_the_trap: "Watch the bait, then punish",
  comeback_dojo: "Fix your own real mistakes",
};

function Hub({ childId, onPick }: { childId: string; onPick: (m: "vault" | "trap") => void }) {
  const [cards, setCards] = useState<HubCard[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    fetch(`/api/missions/hub?child_id=${encodeURIComponent(childId)}`)
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() as Promise<{ cards: HubCard[] }>; })
      .then((d) => setCards(d.cards))
      .catch((e) => { setErr(String(e.message)); setCards(FALLBACK); });
  }, [childId]);

  const go = (key: HubCard["key"]) => {
    const name = new URLSearchParams(window.location.search).get("name") ?? "novice";
    const qs = `childId=${encodeURIComponent(childId)}&name=${encodeURIComponent(name)}`;
    if (key === "vault_heist") onPick("vault");
    else if (key === "catch_the_trap") onPick("trap");
    else if (key === "story_raid") window.location.assign(`/table/boss-fork-wraith?${qs}`);
    else window.location.assign(`/trainer?${qs}`);
  };
  const playId: Record<HubCard["key"], string> = {
    story_raid: "hub-play-story_raid", vault_heist: "mission-vault",
    catch_the_trap: "mission-trap", comeback_dojo: "hub-play-comeback_dojo",
  };

  return (
    <ArcadeShell theme="dojo" badge="Heist Hub" childId={childId}>
      <div style={{ color: "#ffe066", font: "900 34px 'Liberation Sans', sans-serif", letterSpacing: 2, textShadow: "0 3px 0 #7a4b00, 0 0 18px #ffb02e88" }}>HEIST HUB</div>
      <div data-testid="hub-ready" data-loaded={cards ? (err ? "fallback" : "api") : "loading"}
        style={{ color: "#9fb3d1", fontSize: 14, minHeight: 18 }}>{err ? `mission board offline (${err}) — showing —` : "Pick a mission. Bounties pay real coins."}</div>
      <div data-testid="hub-cards" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))", gap: 18, width: "min(1080px, 96vw)", overflowY: "auto", paddingBottom: 12 }}>
        {(cards ?? FALLBACK).map((c) => {
          const r = RARITY[c.rarity];
          const Art = c.key === "story_raid" ? WraithArt : c.key === "vault_heist" ? VaultArt : c.key === "catch_the_trap" ? TrapArt : DojoArt;
          return (
            <div key={c.key} data-testid={`hub-card-${c.key}`} data-status={c.status} data-stars={c.stars ?? ""}
              style={{
                borderRadius: 18, padding: 3, background: `linear-gradient(160deg, ${r.color}, #1a1d2b 45%, ${r.color}88)`,
                boxShadow: `0 0 22px ${r.color}44`,
              }}>
              <div style={{ borderRadius: 15, background: "linear-gradient(180deg, #161a28, #0b0d15)", padding: 14, display: "flex", flexDirection: "column", gap: 8, height: "100%", boxSizing: "border-box" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ color: r.color, fontWeight: 900, fontSize: 12, letterSpacing: 2 }}>{r.label}</span>
                  <span data-testid={`hub-bounty-${c.key}`} style={{ display: "flex", alignItems: "center", gap: 5, color: "#ffd34d", fontWeight: 900 }}><CoinIcon size={18} />+{c.bounty}</span>
                </div>
                <div style={{ height: 104, borderRadius: 10, background: "#ffffff08" }}><Art /></div>
                <div style={{ color: "#fff", fontWeight: 900, fontSize: 18, lineHeight: 1.15 }}>{c.title}</div>
                {c.key === "story_raid" && (
                  <div style={{ color: "#ffd34d", fontSize: 13, fontWeight: 700 }}>{c.zone} · {c.target_elo} ELO</div>
                )}
                <div style={{ color: "#9fb3d1", fontSize: 13 }}>{BLURB[c.key]}</div>
                <div data-testid={`hub-stars-${c.key}`} style={{ display: "flex", gap: 3, alignItems: "center", minHeight: 20 }}>
                  {c.stars === null
                    ? <span style={{ color: "#6b7894", fontWeight: 900 }}>—</span>
                    : [0, 1, 2].map((i) => <StarIcon key={i} filled={i < (c.stars ?? 0)} />)}
                </div>
                <div data-testid={`hub-status-${c.key}`} style={{ color: "#dfe7f5", fontSize: 13, fontWeight: 700, minHeight: 18 }}>{c.status_text}</div>
                <button data-testid={playId[c.key]} onClick={() => go(c.key)} style={{
                  marginTop: "auto", padding: "10px 0", borderRadius: 12, border: "none", cursor: "pointer",
                  background: r.color, color: "#14121a", font: "900 16px 'Liberation Sans', sans-serif", letterSpacing: 1,
                }}>{c.key === "story_raid" ? "RAID" : "PLAY"}</button>
              </div>
            </div>
          );
        })}
      </div>
    </ArcadeShell>
  );
}

/* ---------------- Vault Heist ---------------- */

const mmss = (s: number | null) => (s === null ? "--:--" : `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`);

function Vault({ childId, onQuit }: { childId: string; onQuit: () => void }) {
  const [run, setRun] = useState<VaultStartDto | null>(null);
  const [board, setBoard] = useState<Chess | null>(null);
  const [result, setResult] = useState<MissionResultDto | null>(null);
  const [msg, setMsg] = useState("starting heist…");
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [strikes, setStrikes] = useState(0);
  const [streak, setStreak] = useState(0);
  const [bounty, setBounty] = useState<number | null>(null);
  const [flash, setFlash] = useState(0);
  const busy = useRef(false);
  const size = useBoardSize(300, 560);

  useEffect(() => {
    fetch("/api/missions/vault-heist/start", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ child_id: childId }),
    }).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json() as Promise<VaultStartDto>; })
      .then((s) => {
        setRun(s); setBoard(new Chess(s.first_puzzle.fen));
        setStrikes(s.strikes ?? 0); setStreak(s.streak ?? 0); setBounty(s.bounty ?? null);
        // clock = server deadline minus SERVER now (immune to client clock skew)
        const ref = s.server_now ? Date.parse(s.server_now) : Date.now();
        setSecondsLeft(Math.max(0, Math.round((Date.parse(s.deadline_at) - ref) / 1000)));
        setMsg("Crack lock 1: find the best move!");
      })
      .catch(() => setMsg("could not start the heist"));
  }, [childId]);

  const done = !!result && result.status !== "active";
  useEffect(() => {
    if (done || secondsLeft === null) return;
    const t = setInterval(() => setSecondsLeft((s) => (s === null ? null : Math.max(0, s - 1))), 1000);
    return () => clearInterval(t);
  }, [done, secondsLeft === null]); // eslint-disable-line react-hooks/exhaustive-deps

  const tryMove = useCallback((from: string, to: string): boolean => {
    if (!run || !board || busy.current || done) return false;
    const ghost = new Chess(board.fen());
    let move;
    try { move = ghost.move({ from, to, promotion: "q" }); } catch { return false; }
    if (!move) return false;
    busy.current = true;
    fetch("/api/missions/vault-heist/move", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ run_id: run.run_id, move_uci: `${from}${to}` }),
    }).then((r) => r.json() as Promise<MissionResultDto>)
      .then((res) => {
        setResult(res);
        if (typeof res.strikes === "number") setStrikes(res.strikes);
        if (typeof res.streak === "number") setStreak(res.streak);
        if (typeof res.bounty === "number") setBounty(res.bounty);
        if (res.status === "active") {
          if (res.solved) {
            setRun((r) => r ? { ...r, puzzle_index: res.puzzle_index ?? 0 } : r);
            if (res.next_puzzle) setBoard(new Chess(res.next_puzzle.fen));
            setMsg(`Lock ${res.puzzle_index} cracked! On to lock ${(res.puzzle_index ?? 0) + 1}.`);
          } else {
            setFlash(Date.now());
            setMsg(`ALARM! ${res.strikes_left ?? 0} alarm${res.strikes_left === 1 ? "" : "s"} left — look again.`);
          }
        } else if (res.status === "won") {
          setRun((r) => r ? { ...r, puzzle_index: res.puzzle_index ?? 5 } : r);
          setMsg(`VAULT OPEN! +${res.coins_awarded} coins`);
        } else if (res.status === "expired") {
          setMsg("The clock ran out — the guards found you.");
        } else {
          setFlash(Date.now());
          setMsg("3 alarms — the heist failed.");
        }
      })
      .catch(() => setMsg("connection lost"))
      .finally(() => { busy.current = false; });
    return true;
  }, [run, board, done]);

  useEffect(() => {
    (window as unknown as Record<string, unknown>).__noviceMissionMove = (from: string, to: string) => tryMove(from, to);
    (window as unknown as Record<string, unknown>).__noviceMissionState = () => ({
      mode: "vault", runId: run?.run_id ?? null, msg, strikes, streak, bounty,
      secondsLeft, result: result?.status ?? "active",
      puzzleIndex: run?.puzzle_index ?? 0,
      coinsAwarded: result?.coins_awarded ?? 0,
      fen: board?.fen() ?? null,
    });
  });

  const cracked = run?.puzzle_index ?? 0;
  const urgent = secondsLeft !== null && secondsLeft <= 60 && !done;
  const won = result?.status === "won";
  return (
    <ArcadeShell theme="vault" badge="Vault Heist" childId={childId} coinsKey={result?.coins_awarded} onBack={onQuit} backLabel="Heist Hub">
      <div data-testid="vault-hud" style={{
        display: "flex", alignItems: "center", gap: 22, padding: "10px 20px", borderRadius: 16,
        background: "linear-gradient(180deg, #2b1e07, #140e04)", border: "2px solid #ffb02e88",
        boxShadow: flash && Date.now() - flash < 700 ? "0 0 26px #ff3b4e" : "0 0 16px #ffb02e33",
      }}>
        <div data-testid="vault-locks" data-cracked={cracked} style={{ display: "flex", gap: 6 }}>
          {[0, 1, 2, 3, 4].map((i) => <PadlockIcon key={i} open={i < cracked} size={40} testId={`vault-lock-${i}`} />)}
        </div>
        <div data-testid="vault-clock" style={{ display: "flex", alignItems: "center", gap: 6, font: "900 26px 'Liberation Mono', monospace", color: urgent ? "#ff5d6c" : "#e8f4ff" }}>
          <ClockIcon urgent={urgent} /> {mmss(secondsLeft)}
        </div>
        <div data-testid="vault-strikes" data-strikes={strikes} style={{ display: "flex", gap: 5, alignItems: "center" }}>
          {[0, 1, 2].map((i) => <AlarmPip key={i} lit={i < strikes} testId={`vault-pip-${i}`} />)}
        </div>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", lineHeight: 1.1 }}>
          <span data-testid="vault-streak" style={{ color: "#ffe066", fontWeight: 900, fontSize: 17 }}>STREAK ×{streak}</span>
          <span data-testid="vault-bounty" style={{ color: "#ffd34d", fontSize: 13, display: "flex", gap: 4, alignItems: "center" }}><CoinIcon size={14} />bounty +{bounty ?? "—"}</span>
        </div>
      </div>
      <div data-testid="vault-status" style={{ color: won ? "#ffd34d" : "#ffcf7a", font: "bold 21px 'Liberation Sans', sans-serif", textShadow: "0 2px 6px #000a", minHeight: 26 }}>{msg}</div>
      <TacticalBoard fen={board?.fen() ?? null} onMove={tryMove} theme="vault" size={size} testIdPrefix="msq-"
        testId="vault-board" disabled={done} orientation={board?.turn() ?? "w"} />
      {done && <div data-testid="vault-result" style={{ color: "#ffd34d", font: "bold 24px 'Liberation Sans', sans-serif" }}>{(result?.coins_awarded ?? 0) > 0 ? `+${result!.coins_awarded} coins` : result?.status}</div>}
      <button data-testid="vault-quit" onClick={onQuit} style={quitStyle}>back to Heist Hub</button>
    </ArcadeShell>
  );
}

const quitStyle: React.CSSProperties = {
  padding: "8px 20px", borderRadius: 12, border: "1.5px solid #ffffff44", background: "#ffffff14",
  color: "#fff", font: "bold 14px 'Liberation Sans', sans-serif", cursor: "pointer",
};

/* ---------------- Catch the Trap ---------------- */

/** Authored kid copy per verified trap (engine notes stay in the data, unshown). */
const TRAP_COPY: Record<string, { watch: string; punish: string; reversed: string }> = {
  "Petrov Trap": {
    watch: "Black grabs a pawn, then the knight runs home to f6…",
    punish: "Your knight is blocking the queen's line to the king. Jump with CHECK!",
    reversed: "Discovered check! Next, your knight grabs the black queen.",
  },
  "Damiano Defense Trap": {
    watch: "Black pushes f6 to guard e5, then takes your knight…",
    punish: "The black king's diagonal is wide open. Find the queen check!",
    reversed: "Queen check! Black's king is stuck out in the open.",
  },
  "Scholar's Mate": {
    watch: "Your queen and bishop both aim at f7…",
    punish: "Only the king guards f7. Strike now!",
    reversed: "Checkmate! The trap snapped shut on Black.",
  },
};
const COPY_FALLBACK = { watch: "Watch the bait…", punish: "The trap is set. Find the punishing move!", reversed: "Trap reversed!" };

function Trap({ childId, onQuit }: { childId: string; onQuit: () => void }) {
  const [trap, setTrap] = useState<TrapStartDto | null>(null);
  const [board, setBoard] = useState<Chess | null>(null);
  const [result, setResult] = useState<TrapResultDto | null>(null);
  const [msg, setMsg] = useState("loading trap…");
  const [watching, setWatching] = useState(false);
  const [lastWatch, setLastWatch] = useState<string | null>(null);
  const busy = useRef(false);
  const size = useBoardSize(330, 540);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/missions/catch-the-trap/start", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ child_id: childId }),
    }).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json() as Promise<TrapStartDto>; })
      .then((t) => {
        if (cancelled) return;
        const copy = TRAP_COPY[t.trap_name] ?? COPY_FALLBACK;
        setTrap(t);
        setWatching(true);
        setMsg(copy.watch);
        setBoard(new Chess());
        const b = new Chess();
        let i = 0;
        const step = () => {
          if (cancelled) return;
          if (i < t.watch_uci.length) {
            const u = t.watch_uci[i]!;
            b.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: "q" });
            setBoard(new Chess(b.fen()));
            setLastWatch(u);
            i += 1;
            setTimeout(step, 900);
          } else {
            setBoard(new Chess(t.board_fen));
            setWatching(false);
            setMsg(copy.punish);
          }
        };
        setTimeout(step, 900);
      })
      .catch(() => setMsg("could not load a trap"));
    return () => { cancelled = true; };
  }, [childId]);

  const tryMove = useCallback((from: string, to: string): boolean => {
    if (!trap || !board || busy.current || result || watching) return false;
    const ghost = new Chess(board.fen());
    let move;
    try { move = ghost.move({ from, to, promotion: "q" }); } catch { return false; }
    if (!move) return false;
    busy.current = true;
    fetch("/api/missions/catch-the-trap/answer", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ run_id: trap.run_id, move_uci: `${from}${to}` }),
    }).then((r) => r.json() as Promise<TrapResultDto>)
      .then((res) => {
        setResult(res);
        const copy = TRAP_COPY[trap.trap_name] ?? COPY_FALLBACK;
        if (res.status === "won") {
          setBoard(new Chess(ghost.fen()));
          setMsg(`${copy.reversed} +${res.coins_awarded} coins`);
        } else {
          setMsg("The trap slipped away. The gold arrow shows the winning move.");
        }
      })
      .catch(() => setMsg("connection lost"))
      .finally(() => { busy.current = false; });
    return true;
  }, [trap, board, result, watching]);

  useEffect(() => {
    (window as unknown as Record<string, unknown>).__noviceTrapMove = (from: string, to: string) => tryMove(from, to);
    (window as unknown as Record<string, unknown>).__noviceTrapState = () => ({
      mode: "trap", runId: trap?.run_id ?? null, trapName: trap?.trap_name ?? null,
      msg, watching, result: result?.status ?? null, mood,
      coinsAwarded: result?.coins_awarded ?? 0,
      fen: board?.fen() ?? null,
    });
  });

  const mood: TrapMood = result ? (result.status === "won" ? "reversed" : "sprung") : watching ? "watch" : trap ? "punish" : "watch";
  const arrows: BoardArrow[] = [];
  if (watching && lastWatch) arrows.push({ from: lastWatch.slice(0, 2), to: lastWatch.slice(2, 4), color: "#ffc531", pulse: true });
  if (result) arrows.push({ from: result.punish_uci.slice(0, 2), to: result.punish_uci.slice(2, 4), color: "#ffc531" });
  const moodLabel = { watch: "WATCH", punish: "PUNISH", reversed: "REVERSED", sprung: "SPRUNG" }[mood];

  return (
    <ArcadeShell theme="trap" badge="Catch the Trap" childId={childId} coinsKey={result?.coins_awarded} onBack={onQuit} backLabel="Heist Hub">
      <div style={{ display: "flex", alignItems: "center", gap: 16, maxWidth: "min(760px, 94vw)" }}>
        <TrapMasterPortrait mood={mood} size={104} />
        <div style={{ position: "relative", background: "#fff6f0", color: "#2a0d12", borderRadius: 18, padding: "12px 16px", minWidth: 0, flex: "1 1 auto", boxShadow: "0 4px 14px #0008" }}>
          <div style={{ position: "absolute", left: -10, top: 28, width: 0, height: 0, borderTop: "10px solid transparent", borderBottom: "10px solid transparent", borderRight: "12px solid #fff6f0" }} />
          <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
            <span data-testid="trap-name" style={{ font: "900 16px 'Liberation Sans', sans-serif", color: "#9c1b30" }}>{trap?.trap_name ?? "Trap Master"}</span>
            <span data-testid="trap-phase" style={{ font: "900 12px 'Liberation Sans', sans-serif", letterSpacing: 2, color: mood === "reversed" ? "#a8740c" : "#0f7a4e" }}>{moodLabel}</span>
          </div>
          <div data-testid="trap-status" style={{ font: "bold 18px 'Liberation Sans', sans-serif", lineHeight: 1.3, overflowWrap: "anywhere" }}>{msg}</div>
        </div>
      </div>
      <TacticalBoard fen={board?.fen() ?? null} onMove={tryMove} theme="trap" size={size} testIdPrefix="msq-"
        testId="trap-board" arrows={arrows} disabled={watching || !!result} />
      {result && <div data-testid="trap-result" style={{ color: "#ffd34d", font: "bold 24px 'Liberation Sans', sans-serif" }}>{result.status === "won" ? `+${result.coins_awarded} coins` : "trap missed"}</div>}
      <button data-testid="trap-quit" onClick={onQuit} style={quitStyle}>back to Heist Hub</button>
    </ArcadeShell>
  );
}


