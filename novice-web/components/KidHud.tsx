"use client";
/**
 * KidHud.tsx — Phase 4C shared park HUD (Washington Square + Bryant Park).
 * Extracted from ParkScene so both 3D zones get the same kid controls:
 * virtual joystick, emote wheel, heat stars, live coins, voice chip, LOCKER,
 * and the pinned Heist Hub tracker. Prompt buttons (battle / ride / vault)
 * are passed as children into one bottom-centre stack so they never overlap.
 *
 * HUD chrome icons are original inline SVG (no OS emoji); the four emote
 * glyphs are the emote payloads themselves and are unchanged.
 */
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { HeatStreakStars } from "./HeatStreakStars";
import { CoinIcon } from "./arcade/Icons";

export const EMOTE_WHEEL: Array<{ key: string; glyph: string }> = [
  { key: "emote_gg_wave", glyph: "👋" },
  { key: "emote_hey", glyph: "🫶" },
  { key: "emote_brainy", glyph: "🧠" },
  { key: "emote_crown", glyph: "👑" },
];

export const HUD_CHIP: React.CSSProperties = {
  color: "#fff", font: "14px 'Liberation Sans', sans-serif",
  background: "rgba(8,10,20,0.62)", padding: "7px 12px", borderRadius: 999,
  border: "1px solid rgba(255,255,255,0.14)", backdropFilter: "blur(4px)", whiteSpace: "nowrap",
};

function MicIcon({ on }: { on: boolean }) {
  const c = on ? "#8ef58e" : "#f0b0b0";
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden style={{ verticalAlign: "-2px", marginRight: 6 }}>
      <rect x="8" y="2.5" width="8" height="12" rx="4" fill={c} />
      <path d="M5 11a7 7 0 0 0 14 0 M12 18v3.5 M8.5 21.5h7" fill="none" stroke={c} strokeWidth="2" strokeLinecap="round" />
      {!on && <path d="M4 3 L20 21" stroke={c} strokeWidth="2.2" strokeLinecap="round" />}
    </svg>
  );
}
function LockerIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden style={{ verticalAlign: "-2px", marginRight: 6 }}>
      <rect x="4" y="2" width="16" height="20" rx="2" fill="none" stroke="#E9ED4C" strokeWidth="2" />
      <path d="M12 2v20 M7 6h3 M14 6h3 M7 9h3 M14 9h3" stroke="#E9ED4C" strokeWidth="1.6" />
      <circle cx="10" cy="14" r="1" fill="#E9ED4C" /><circle cx="14" cy="14" r="1" fill="#E9ED4C" />
    </svg>
  );
}
function SmileIcon() {
  return (
    <svg width="28" height="28" viewBox="0 0 24 24" aria-hidden>
      <circle cx="12" cy="12" r="9.5" fill="#FD9BED" stroke="#fff" strokeWidth="1.2" />
      <circle cx="9" cy="10" r="1.3" fill="#2a1030" /><circle cx="15" cy="10" r="1.3" fill="#2a1030" />
      <path d="M7.8 14 q4.2 4 8.4 0" fill="none" stroke="#2a1030" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
function VaultMini() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden style={{ verticalAlign: "-3px", marginRight: 6 }}>
      <rect x="2.5" y="3" width="19" height="17" rx="2.5" fill="#2b1d06" stroke="#ffd34d" strokeWidth="1.8" />
      <circle cx="12" cy="11.5" r="4.6" fill="none" stroke="#ffd34d" strokeWidth="1.8" />
      <path d="M12 7v9 M7.5 11.5h9" stroke="#ffd34d" strokeWidth="1.4" />
    </svg>
  );
}

/** Touch virtual joystick (iPad-ready): pointer drag vector → walk intent. */
export function VirtualJoystick({ vecRef }: { vecRef: React.MutableRefObject<{ x: number; z: number }> }) {
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const baseRef = useRef<HTMLDivElement>(null);
  const R = 46;
  const handle = (e: React.PointerEvent) => {
    const rect = baseRef.current!.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = e.clientX - cx, dy = e.clientY - cy;
    const len = Math.hypot(dx, dy) || 1;
    const clamped = Math.min(1, len / R);
    dx = (dx / len) * clamped; dy = (dy / len) * clamped;
    vecRef.current = { x: dx, z: dy }; // screen down = +z (walk south)
    setKnob({ x: dx * R, y: dy * R });
  };
  const release = () => { vecRef.current = { x: 0, z: 0 }; setKnob({ x: 0, y: 0 }); };
  return (
    <div
      data-testid="virtual-joystick"
      ref={baseRef}
      onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture(e.pointerId); handle(e); }}
      onPointerMove={(e) => { if (e.buttons > 0 || e.pointerType === "touch") handle(e); }}
      onPointerUp={release}
      onPointerCancel={release}
      style={{
        position: "absolute", left: 26, bottom: 26, width: 120, height: 120, borderRadius: "50%",
        background: "rgba(0,0,0,0.4)", border: "2px solid rgba(255,255,255,0.55)",
        touchAction: "none", zIndex: 30,
      }}
    >
      <div style={{
        position: "absolute", left: "50%", top: "50%",
        width: 52, height: 52, borderRadius: "50%", background: "#E9ED4C",
        transform: `translate(calc(-50% + ${knob.x}px), calc(-50% + ${knob.y}px))`,
        boxShadow: "0 0 14px rgba(233,237,76,0.8)",
      }} />
    </div>
  );
}

interface HubCardLite { key: string; status: string }

/** Pinned Heist Hub tracker: live/due count comes from GET /api/missions/hub
 * (real tables only); no count is shown when the hub is unreachable. */
export function TrackerChip({ childId, displayName }: { childId: string; displayName: string }) {
  const router = useRouter();
  const [ready, setReady] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetch(`/api/missions/hub?child_id=${encodeURIComponent(childId)}`);
        if (!res.ok) return;
        const body = (await res.json()) as { cards?: HubCardLite[] };
        if (!alive || !Array.isArray(body.cards)) return;
        setReady(body.cards.filter((c) => c.status === "live" || c.status === "due").length);
      } catch { /* hub offline: chip still navigates, no count */ }
    })();
    return () => { alive = false; };
  }, [childId]);
  return (
    <button
      data-testid="tracker-chip"
      data-ready={ready === null ? "" : String(ready)}
      onClick={() => router.push(`/missions?childId=${encodeURIComponent(childId)}&name=${encodeURIComponent(displayName)}`)}
      style={{ ...HUD_CHIP, cursor: "pointer", border: "2px solid #ffd34d", background: "rgba(40,26,4,0.82)",
        color: "#ffe9a8", fontWeight: 700, letterSpacing: "0.05em", display: "flex", alignItems: "center", gap: 2 }}
    >
      <VaultMini />HEIST HUB
      {ready !== null && ready > 0 && (
        <span data-testid="tracker-count" style={{ marginLeft: 8, background: "#ff5a6a", color: "#fff", borderRadius: 999,
          padding: "1px 8px", fontSize: 12 }}>{ready} ready</span>
      )}
    </button>
  );
}

export function KidHud({
  childId, displayName, stars, coins, voiceGranted, joyVecRef, onEmote, children,
}: {
  childId: string;
  displayName: string;
  /** null = this zone has no room-scoped star state (pill hidden, never a fake 0) */
  stars: number | null;
  coins: number | null;
  /** true/false from the room's voice grant; null when this zone has no voice room */
  voiceGranted: boolean | null;
  joyVecRef: React.MutableRefObject<{ x: number; z: number }>;
  onEmote: (key: string) => void;
  children?: React.ReactNode;
}) {
  const router = useRouter();
  const [wheelOpen, setWheelOpen] = useState(false);
  const [emoteSent, setEmoteSent] = useState<string | null>(null);
  const send = (k: string) => {
    onEmote(k);
    setWheelOpen(false);
    setEmoteSent(k);
    setTimeout(() => setEmoteSent(null), 1600);
  };
  const voiceOn = voiceGranted === true;
  return (
    <>
      <div style={{ position: "absolute", top: 12, right: 12, zIndex: 20, display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 8 }}>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {stars !== null && <HeatStreakStars stars={stars} />}
          <div data-testid="coin-counter" style={{ ...HUD_CHIP, color: "#ffd75e", fontSize: 20, fontWeight: 700, padding: "5px 14px",
            textShadow: "0 0 10px rgba(255,200,60,0.6)", display: "flex", alignItems: "center", gap: 6 }}>
            <CoinIcon size={20} /> {coins ?? "…"}
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <div data-testid="voice-chip" style={{ ...HUD_CHIP, fontSize: 13, color: voiceOn ? "#8ef58e" : "#f0b0b0" }}>
            <MicIcon on={voiceOn} />{voiceOn ? "Voice on" : "Voice off"}
          </div>
          <button
            data-testid="locker-button"
            onClick={() => router.push(`/locker?childId=${encodeURIComponent(childId)}&name=${encodeURIComponent(displayName)}`)}
            style={{ ...HUD_CHIP, cursor: "pointer", border: "2px solid #E9ED4C", background: "rgba(20,16,40,0.78)", color: "#E9ED4C", fontWeight: 700, letterSpacing: "0.06em" }}
          >
            <LockerIcon />LOCKER
          </button>
        </div>
        <TrackerChip childId={childId} displayName={displayName} />
      </div>

      <button
        data-testid="emote-wheel-toggle"
        aria-label="emotes"
        onClick={() => setWheelOpen((o) => !o)}
        style={{ position: "absolute", left: 160, bottom: 30, width: 56, height: 56, borderRadius: "50%",
          background: "rgba(8,10,20,0.62)", border: "2px solid #FD9BED", cursor: "pointer", zIndex: 30,
          boxShadow: "0 0 12px rgba(253,155,237,0.45)", display: "grid", placeItems: "center" }}
      >
        <SmileIcon />
      </button>
      {wheelOpen && (
        <div data-testid="emote-wheel" style={{ position: "absolute", left: 150, bottom: 100, zIndex: 30, display: "flex", gap: 8 }}>
          {EMOTE_WHEEL.map((e) => (
            <button key={e.key} data-testid={`emote-${e.key}`} onClick={() => send(e.key)}
              style={{ width: 52, height: 52, borderRadius: "50%", background: "rgba(0,0,0,0.65)",
                border: "2px solid #E9ED4C", fontSize: 22, cursor: "pointer" }}>
              {e.glyph}
            </button>
          ))}
        </div>
      )}
      {emoteSent && (
        <div style={{ position: "absolute", left: "50%", top: "20%", transform: "translateX(-50%)", fontSize: 40, zIndex: 25 }}>
          {EMOTE_WHEEL.find((e) => e.key === emoteSent)?.glyph}
        </div>
      )}

      <VirtualJoystick vecRef={joyVecRef} />
      <div data-testid="prompt-stack" style={{ position: "absolute", left: "50%", bottom: "16%", transform: "translateX(-50%)",
        zIndex: 30, display: "flex", flexDirection: "column", alignItems: "center", gap: 10, pointerEvents: "none" }}>
        {children}
      </div>
    </>
  );
}

/** shared prompt button style (pointer events re-enabled inside the stack) */
export function promptStyle(color: string): React.CSSProperties {
  return {
    pointerEvents: "auto", color, font: "bold 18px 'Liberation Sans', sans-serif",
    background: "rgba(0,0,0,0.74)", padding: "10px 18px", borderRadius: 8, cursor: "pointer",
    border: `2px solid ${color}`, whiteSpace: "nowrap",
  };
}
