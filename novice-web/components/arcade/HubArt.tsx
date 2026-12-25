/**
 * HubArt.tsx — Phase 4C original SVG card art for the /missions Heist Hub
 * and the Trap Master portrait (authored in-repo; no emoji, no third-party art).
 */
export function WraithArt() {
  return (
    <svg viewBox="0 0 120 90" width="100%" height="100%" aria-hidden>
      <defs>
        <radialGradient id="wGlow" cx="50%" cy="55%" r="55%"><stop offset="0" stopColor="#ffd34d" stopOpacity=".55" /><stop offset="1" stopColor="#ffd34d" stopOpacity="0" /></radialGradient>
        <linearGradient id="wCloak" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#3b3f66" /><stop offset="1" stopColor="#14152a" /></linearGradient>
      </defs>
      <rect width="120" height="90" fill="url(#wGlow)" />
      <path d="M60 8 C80 10 88 30 88 48 C88 62 96 74 100 86 H20 C24 74 32 62 32 48 C32 30 40 10 60 8 Z" fill="url(#wCloak)" stroke="#ffd34d" strokeWidth="2" />
      <ellipse cx="60" cy="40" rx="15" ry="17" fill="#07070f" />
      <circle cx="54" cy="40" r="3.2" fill="#ffe066" /><circle cx="66" cy="40" r="3.2" fill="#ffe066" />
      <path d="M38 86 l8 -14 8 14 M66 86 l8 -14 8 14" fill="none" stroke="#ffd34d" strokeWidth="2" opacity=".7" />
    </svg>
  );
}

export function VaultArt() {
  return (
    <svg viewBox="0 0 120 90" width="100%" height="100%" aria-hidden>
      <rect x="18" y="8" width="84" height="76" rx="8" fill="#3a2a55" stroke="#c9a2ff" strokeWidth="2.5" />
      <circle cx="60" cy="46" r="27" fill="#24183a" stroke="#c9a2ff" strokeWidth="3" />
      <circle cx="60" cy="46" r="7" fill="#c9a2ff" />
      {[0, 60, 120, 180, 240, 300].map((a) => (
        <line key={a} x1={60 + 9 * Math.cos((a * Math.PI) / 180)} y1={46 + 9 * Math.sin((a * Math.PI) / 180)}
          x2={60 + 23 * Math.cos((a * Math.PI) / 180)} y2={46 + 23 * Math.sin((a * Math.PI) / 180)} stroke="#c9a2ff" strokeWidth="3.5" strokeLinecap="round" />
      ))}
      <rect x="96" y="30" width="8" height="10" rx="2" fill="#c9a2ff" /><rect x="96" y="54" width="8" height="10" rx="2" fill="#c9a2ff" />
    </svg>
  );
}

export function TrapArt() {
  return (
    <svg viewBox="0 0 120 90" width="100%" height="100%" aria-hidden>
      <path d="M14 62 Q60 92 106 62" fill="none" stroke="#7cc7ff" strokeWidth="4" />
      <path d="M14 62 Q60 28 106 62" fill="none" stroke="#7cc7ff" strokeWidth="4" />
      {[24, 36, 48, 60, 72, 84, 96].map((x) => (
        <g key={x}><path d={`M${x} ${70 + (x === 60 ? 4 : 2)} l4 -10 4 10`} fill="#cfe9ff" /><path d={`M${x} ${52 - (x === 60 ? 4 : 2)} l4 10 4 -10`} fill="#cfe9ff" /></g>
      ))}
      <circle cx="60" cy="61" r="6" fill="#ffd34d" stroke="#a8740c" strokeWidth="1.6" />
      <path d="M60 10 l-6 14 h12 Z" fill="#ffd34d" />
    </svg>
  );
}

export function DojoArt() {
  return (
    <svg viewBox="0 0 120 90" width="100%" height="100%" aria-hidden>
      <path d="M60 6 L92 18 V44 C92 64 78 76 60 84 C42 76 28 64 28 44 V18 Z" fill="#163b2a" stroke="#7ee08a" strokeWidth="3" />
      <path d="M44 46 l11 11 L78 32" fill="none" stroke="#7ee08a" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export type TrapMood = "watch" | "punish" | "reversed" | "sprung";

/** Trap Master portrait: grins while you watch, panics when the punish is on, dizzy once reversed. */
export function TrapMasterPortrait({ mood, size = 132 }: { mood: TrapMood; size?: number }) {
  const eyes = mood === "watch"
    ? <><path d="M41 52 q6 -5 12 0" stroke="#7dffb0" strokeWidth="4" fill="none" strokeLinecap="round" /><path d="M67 52 q6 -5 12 0" stroke="#7dffb0" strokeWidth="4" fill="none" strokeLinecap="round" /></>
    : mood === "punish"
      ? <><circle cx="47" cy="52" r="6.5" fill="#fff" /><circle cx="73" cy="52" r="6.5" fill="#fff" /><circle cx="47" cy="53" r="2.6" fill="#111" /><circle cx="73" cy="53" r="2.6" fill="#111" /></>
      : mood === "reversed"
        ? <><path d="M41 47 l12 10 M53 47 l-12 10" stroke="#ffd34d" strokeWidth="4" strokeLinecap="round" /><path d="M67 47 l12 10 M79 47 l-12 10" stroke="#ffd34d" strokeWidth="4" strokeLinecap="round" /></>
        : <><circle cx="47" cy="52" r="4" fill="#7dffb0" /><circle cx="73" cy="52" r="4" fill="#7dffb0" /></>;
  const mouth = mood === "watch" || mood === "sprung"
    ? <path d="M44 70 q16 12 32 0" stroke="#7dffb0" strokeWidth="4" fill="none" strokeLinecap="round" />
    : mood === "punish"
      ? <ellipse cx="60" cy="72" rx="7" ry="8" fill="#1a0006" stroke="#ff8a8a" strokeWidth="2.5" />
      : <path d="M44 74 q8 -7 16 0 q8 7 16 0" stroke="#ffd34d" strokeWidth="4" fill="none" strokeLinecap="round" />;
  return (
    <svg viewBox="0 0 120 120" width={size} height={size} data-testid="trap-portrait" data-mood={mood} aria-label={`Trap Master ${mood}`}>
      <defs>
        <linearGradient id="tmCloak" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#0f7a4e" /><stop offset="1" stopColor="#063a25" /></linearGradient>
      </defs>
      <circle cx="60" cy="60" r="57" fill="#1b0a10" stroke={mood === "reversed" ? "#ffd34d" : mood === "punish" ? "#ff5d6c" : "#2fd08a"} strokeWidth="4" />
      <path d="M60 12 C86 14 96 40 96 62 C96 80 100 96 104 108 H16 C20 96 24 80 24 62 C24 40 34 14 60 12 Z" fill="url(#tmCloak)" stroke="#b3122e" strokeWidth="3" />
      <path d="M24 92 Q60 82 96 92" stroke="#b3122e" strokeWidth="5" fill="none" />
      <ellipse cx="60" cy="60" rx="25" ry="27" fill="#0a0a12" />
      {eyes}
      {mouth}
      {mood === "punish" && <path d="M88 40 q4 8 0 12 q-4 -4 0 -12" fill="#9ad8ff" />}
      {mood === "reversed" && <path d="M38 22 l4 6 M60 14 v7 M82 22 l-4 6" stroke="#ffd34d" strokeWidth="3" strokeLinecap="round" />}
    </svg>
  );
}
