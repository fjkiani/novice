/** @type {import('next').NextConfig} */

// Phase 4A: CSP is derived from the production env at build/config time —
// zero hardcoded localhost. NEXT_PUBLIC_ROOMS_URL contributes both https://
// (BFF/REST) and wss:// (Colyseus), LIVEKIT_URL contributes wss://.
const roomsUrl = (process.env.NEXT_PUBLIC_ROOMS_URL || "").replace(/\/+$/, "");
const livekitUrl = (process.env.LIVEKIT_URL || "").replace(/\/+$/, "");

// Scheme-preserving: a ws:// rooms URL (local/e2e) contributes ws:// + http://
// endpoints; a wss:// URL (production) contributes wss:// + https:// only.
// We never upgrade ws->wss here — the operator's URL scheme is authoritative,
// and silently upgrading breaks local/e2e while silently downgrading would be
// a security bug in production.
function connectSrcEntries(raw) {
  if (!raw) return [];
  const host = raw.replace(/^wss?:\/\//, "").replace(/^https?:\/\//, "");
  if (/^wss:\/\//.test(raw)) return [`https://${host}`, `wss://${host}`];
  if (/^ws:\/\//.test(raw)) return [`http://${host}`, `ws://${host}`];
  return [`https://${host}`, `wss://${host}`];
}

const connectSrc = [
  "'self'",
  ...connectSrcEntries(roomsUrl),
  ...connectSrcEntries(livekitUrl),
].join(" ");

const nextConfig = {
  reactStrictMode: true,
  // Zero external mesh/texture hosts: the client must never contact
  // r2-pub.rork.com or any CDN for 3D assets. All geometry is procedural
  // (three.js primitives + canvas textures); see assets/CREDITS.md.
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        {
          // CSP blocks any accidental remote asset fetch in production.
          // connect-src: 'self' + rooms (https+wss) + LiveKit (wss) only.
          key: "Content-Security-Policy",
          value:
            `default-src 'self'; img-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src ${connectSrc}; media-src 'none'; font-src 'self' data:`,
        },
      ],
    },
  ],
};

export default nextConfig;
