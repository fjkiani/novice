/**
 * Icons.tsx — Phase 4C original SVG HUD icons (no OS emoji: emoji glyphs
 * render differently on every device, the same defect as Unicode pieces).
 */
export function CoinIcon({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <circle cx="12" cy="12" r="10.5" fill="#ffcf3d" stroke="#a8740c" strokeWidth="1.6" />
      <circle cx="12" cy="12" r="7" fill="none" stroke="#e8a816" strokeWidth="1.4" />
      <path d="M12 7.5 l1.4 2.9 3.1.4 -2.3 2.2.6 3.1 -2.8-1.5 -2.8 1.5.6-3.1 -2.3-2.2 3.1-.4 Z" fill="#fff3b0" />
    </svg>
  );
}

export function PadlockIcon({ open, size = 44, testId }: { open: boolean; size?: number; testId?: string }) {
  const body = open ? "#ffd34d" : "#8a94a8";
  const edge = open ? "#a8740c" : "#3b4252";
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" data-testid={testId} data-open={open ? "1" : "0"} aria-label={open ? "cracked lock" : "locked"}>
      {open
        ? <path d="M15 22 V14 a9 9 0 0 1 17.5 -2.8" fill="none" stroke={edge} strokeWidth="4.5" strokeLinecap="round" />
        : <path d="M15 22 V15 a9 9 0 0 1 18 0 V22" fill="none" stroke={edge} strokeWidth="4.5" strokeLinecap="round" />}
      <rect x="9" y="21" width="30" height="22" rx="5" fill={body} stroke={edge} strokeWidth="2.4" />
      <circle cx="24" cy="30" r="3.4" fill={edge} />
      <rect x="22.6" y="31" width="2.8" height="6.5" rx="1.2" fill={edge} />
      {open && <path d="M6 10 l4 3 M42 10 l-4 3 M24 3 v4" stroke="#fff3b0" strokeWidth="2.4" strokeLinecap="round" />}
    </svg>
  );
}

export function AlarmPip({ lit, size = 26, testId }: { lit: boolean; size?: number; testId?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 26 26" data-testid={testId} data-lit={lit ? "1" : "0"} aria-label={lit ? "alarm tripped" : "alarm armed"}>
      <circle cx="13" cy="13" r="11" fill={lit ? "#ff3b4e" : "#2a2f3c"} stroke={lit ? "#ffb3ba" : "#566078"} strokeWidth="2" />
      {lit && <circle cx="13" cy="13" r="5" fill="#fff0f1" opacity="0.85" />}
      {!lit && <path d="M7 13 h12" stroke="#566078" strokeWidth="2" strokeLinecap="round" />}
    </svg>
  );
}

export function ShieldIcon({ filled, size = 34, testId }: { filled: boolean; size?: number; testId?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 36" data-testid={testId} data-filled={filled ? "1" : "0"} aria-label={filled ? "shield earned" : "shield empty"}>
      <path d="M16 2 L29 7 V17 C29 26 23 31 16 34 C9 31 3 26 3 17 V7 Z"
        fill={filled ? "url(#shieldFill)" : "#22203a"} stroke={filled ? "#ffe9a8" : "#5d5784"} strokeWidth="2.2" />
      <defs>
        <linearGradient id="shieldFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffe066" /><stop offset="1" stopColor="#d08a12" />
        </linearGradient>
      </defs>
      {filled && <path d="M10 18 l4.5 4.5 L23 12" fill="none" stroke="#5a3b10" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />}
    </svg>
  );
}

export function ClockIcon({ size = 26, urgent = false }: { size?: number; urgent?: boolean }) {
  const c = urgent ? "#ff5d6c" : "#3be8ff";
  return (
    <svg width={size} height={size} viewBox="0 0 26 26" aria-hidden>
      <circle cx="13" cy="14" r="10" fill="#0d1220" stroke={c} strokeWidth="2.4" />
      <path d="M13 8 V14 L17 16.5" stroke={c} strokeWidth="2.4" strokeLinecap="round" fill="none" />
      <rect x="10" y="1.5" width="6" height="3" rx="1.2" fill={c} />
    </svg>
  );
}

export function StarIcon({ filled, size = 18 }: { filled: boolean; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <path d="M12 2.5 l2.9 6 6.6.8 -4.9 4.6 1.3 6.5 L12 17.2 6.1 20.4 7.4 13.9 2.5 9.3 9.1 8.5 Z"
        fill={filled ? "#ffd34d" : "#2a2f3c"} stroke={filled ? "#a8740c" : "#566078"} strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  );
}
