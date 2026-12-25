"use client";
/**
 * ChessTableScene.tsx — the /table/[id] 3D battle chess scene (Phase 2 juice).
 *
 * Procedural figures/board (zero remote assets). Moves are intents sent to
 * the authoritative Colyseus room; the fen rendered here is always the
 * server's fen. Live juice comes from REAL server messages:
 *  - move_class   — FastAPI /internal/analyze/move via the room (live toast)
 *  - boss_dialogue— the Fork Wraith's banner line
 *  - game_result  — server-authoritative Mission Passed (coins, star)
 *  - turf_claimed — crew turf flip
 * Separate route => full unmount => SceneCanvas disposes the WebGL renderer
 * on return to /house (webgl-lock).
 *
 * Phase 2.5: board on a stone park table at sunset, Fork Wraith looming
 * across the board, glowing selected / legal / last-move tiles, arc-lift
 * moves, capture shatter burst + camera shake (mechanics re-authored from
 * rork-medieval-3d-chess, MIT code only; no r2-pub assets).
 */
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import { Chess, type Square } from "chess.js";
import { SceneCanvas } from "./SceneCanvas";
import { ChessPiece, type PieceKind, type PieceArc } from "./ChessPiece";
import { SkyDome, SunsetLighting, Lamp, Skyline, SUNSET } from "./world/WorldKit";
import { ForkWraithRig } from "./world/ForkWraith";
import { BOSS_TABLES } from "./bossNpc";
import { makeBoardTexture, makeCobbleTexture, makeGrassTexture, mulberry32 } from "./world/proceduralTextures";
import type { Room } from "colyseus.js";
import { joinHouse } from "@/lib/room-client";
import { playCapture, playCoinChime, playBlunderBuzz, playMissionPassed, playMoveClack } from "@/lib/sfx";

interface MapSchemaLike<V> {
  keys(): IterableIterator<string>;
  get(key: string): V | undefined;
  onAdd?: (cb: () => void) => void;
}

interface MoveClassMsg {
  tableId: string;
  moverSessionId: string;
  san: string;
  classification: "brilliant" | "great" | "good" | "inaccuracy" | "mistake" | "blunder";
  centipawnLoss: number;
  bestMoveSan: string;
  tip: string;
  dialogue: string;
}
interface GameResultMsg {
  tableId: string;
  gameId: string;
  result: "win" | "loss";
  coinsCredited: number;
  balanceAfter: number;
  stars: number;
}
interface TurfClaimedMsg {
  zoneId: string;
  controllingCrew: string | null;
  stars: number;
}

const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"] as const;

function squareToWorld(fileIdx: number, rankIdx: number): [number, number, number] {
  // rankIdx 0 = rank 8 (chess.js board() row order) → far side (−z), so the
  // player's white army faces the seated camera and the boss sits behind black
  return [fileIdx - 3.5, 0, rankIdx - 3.5];
}


const CAM_POS: [number, number, number] = [0, 6.6, 10.4];
const CAM_LOOK = new THREE.Vector3(0, 1.1, -1.2);

/** Seated camera (fixed framing for every aspect) + capture shake. */
function TableCamera({ shakeRef }: { shakeRef: React.MutableRefObject<number> }) {
  const { camera } = useThree();
  useFrame(() => {
    const left = shakeRef.current - performance.now();
    const k = left > 0 ? (left / 320) * 0.12 : 0;
    camera.position.set(
      CAM_POS[0] + (Math.random() - 0.5) * k,
      CAM_POS[1] + (Math.random() - 0.5) * k,
      CAM_POS[2]
    );
    camera.lookAt(CAM_LOOK);
  });
  return null;
}

function TableTree({ x, z, s }: { x: number; z: number; s: number }) {
  const glb = useGLTF("/models/toytown/tree.glb");
  const scene = useMemo(() => {
    const c = glb.scene.clone(true);
    c.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.castShadow = false; });
    return c;
  }, [glb]);
  return <primitive object={scene} position={[x, 0, z]} scale={s} />;
}

/** Park setting: grass, cobble apron, stone table + walnut board frame, trees, lamps, skyline. */
function ParkTableSetting({ boardTex }: { boardTex: THREE.Texture }) {
  const tex = useMemo(() => ({ grass: makeGrassTexture([10, 10]), cobble: makeCobbleTexture([5, 5]) }), []);
  const labels = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = 1024; c.height = 64;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#e9d9b8";
    ctx.font = "bold 40px 'Liberation Sans', sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    FILES.forEach((f, i) => ctx.fillText(f, 64 + i * 128, 34));
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, []);
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -1.6, -20]} receiveShadow>
        <planeGeometry args={[400, 400]} />
        <meshStandardMaterial map={tex.grass} roughness={1} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -1.59, 0]} receiveShadow>
        <circleGeometry args={[11, 48]} />
        <meshStandardMaterial map={tex.cobble} roughness={0.9} />
      </mesh>
      {/* stone park table */}
      <mesh position={[0, -0.62, 0]} receiveShadow castShadow>
        <boxGeometry args={[12.5, 0.5, 11.5]} />
        <meshStandardMaterial color="#9d978d" roughness={0.75} />
      </mesh>
      {[[-4.8, -4.2], [4.8, -4.2], [-4.8, 4.2], [4.8, 4.2]].map(([x, z]) => (
        <mesh key={`${x}${z}`} position={[x!, -1.25, z!]}>
          <boxGeometry args={[0.9, 0.8, 0.9]} />
          <meshStandardMaterial color="#8a847a" roughness={0.85} />
        </mesh>
      ))}
      {/* beveled walnut frame: two stepped slabs */}
      <mesh position={[0, -0.3, 0]} receiveShadow castShadow>
        <boxGeometry args={[9.8, 0.24, 9.8]} />
        <meshStandardMaterial color="#3b2416" roughness={0.45} />
      </mesh>
      <mesh position={[0, -0.1, 0]} receiveShadow>
        <boxGeometry args={[9.1, 0.2, 9.1]} />
        <meshStandardMaterial color="#5a3720" roughness={0.4} />
      </mesh>
      {/* the 64 squares (one crisp 1024px texture) */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.002, 0]} receiveShadow>
        <planeGeometry args={[8, 8]} />
        <meshStandardMaterial map={boardTex} roughness={0.5} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.003, 4.28]}>
        <planeGeometry args={[8, 0.5]} />
        <meshBasicMaterial map={labels} transparent toneMapped={false} />
      </mesh>
      {/* backdrop: trees + lamps (lit) + distant skyline */}
      <Suspense fallback={null}>
        {([[-9, -12, 1.5], [9.5, -11, 1.4], [-15, -5, 1.6], [15, -6, 1.5], [-5, -19, 1.4], [6, -20, 1.5], [-18, -16, 1.6], [18, -17, 1.5]] as const).map(([x, z, sc]) => (
          <TableTree key={`${x}${z}`} x={x} z={z - 0} s={sc} />
        ))}
      </Suspense>
      <group position={[0, -1.6, 0]}>
        <Lamp x={-6.6} z={-7.6} light height={4.4} />
        <Lamp x={6.6} z={-7.6} light height={4.4} />
        <Lamp x={-12} z={-14} height={4.4} />
        <Lamp x={12} z={-14} height={4.4} />
      </group>
      <Skyline radiusMin={80} radiusMax={120} count={48} arc={[-Math.PI * 0.55, Math.PI * 0.55]} />
    </group>
  );
}

/** Square-outline ring (4-segment ring rotated 45°). */
function SquareRing({ x, z, color, inner = 0.6, outer = 0.7, pulse = false }: { x: number; z: number; color: string; inner?: number; outer?: number; pulse?: boolean }) {
  const ref = useRef<THREE.MeshBasicMaterial>(null);
  useFrame(({ clock }) => {
    if (ref.current && pulse) ref.current.opacity = 0.75 + Math.sin(clock.elapsedTime * 6) * 0.25;
  });
  return (
    <mesh position={[x, 0.02, z]} rotation={[-Math.PI / 2, 0, Math.PI / 4]} renderOrder={3}>
      <ringGeometry args={[inner, outer, 4]} />
      <meshBasicMaterial ref={ref} color={color} transparent opacity={0.95} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

function TileTint({ x, z, color, opacity }: { x: number; z: number; color: string; opacity: number }) {
  return (
    <mesh position={[x, 0.012, z]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={2}>
      <planeGeometry args={[0.98, 0.98]} />
      <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

function LegalMarker({ x, z, capture }: { x: number; z: number; capture: boolean }) {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (ref.current) { const s = 1 + Math.sin(clock.elapsedTime * 5) * 0.12; ref.current.scale.set(s, s, 1); }
  });
  return (
    <mesh ref={ref} position={[x, 0.025, z]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={3}>
      {capture ? <ringGeometry args={[0.36, 0.46, 32]} /> : <circleGeometry args={[0.17, 24]} />}
      <meshBasicMaterial color="#ffd23f" transparent opacity={0.95} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

interface Burst { id: number; x: number; z: number; color: string; start: number }

/** Capture shatter: 24 tetra shards (one InstancedMesh) with gravity, 0.9 s. */
function ShatterBurst({ burst }: { burst: Burst }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const shards = useMemo(() => {
    const rnd = mulberry32(burst.id * 9973 + 1);
    return [...Array(24).keys()].map(() => {
      const a = rnd() * Math.PI * 2;
      const sp = 1.6 + rnd() * 2.4;
      return { vx: Math.cos(a) * sp, vy: 2.6 + rnd() * 3.2, vz: Math.sin(a) * sp, rx: rnd() * 9, ry: rnd() * 9, s: 0.07 + rnd() * 0.09 };
    });
  }, [burst.id]);
  const m4 = useMemo(() => new THREE.Matrix4(), []);
  const q = useMemo(() => new THREE.Quaternion(), []);
  const e = useMemo(() => new THREE.Euler(), []);
  const v = useMemo(() => new THREE.Vector3(), []);
  const sc = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const t = (performance.now() - burst.start) / 1000;
    shards.forEach((sh, i) => {
      const y = Math.max(0.03, 0.4 + sh.vy * t - 4.9 * t * t);
      v.set(burst.x + sh.vx * t, y, burst.z + sh.vz * t);
      e.set(sh.rx * t, sh.ry * t, 0);
      q.setFromEuler(e);
      const k = Math.max(0, 1 - t / 0.9);
      sc.setScalar(sh.s * k);
      m4.compose(v, q, sc);
      mesh.setMatrixAt(i, m4);
    });
    mesh.instanceMatrix.needsUpdate = true;
  });
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, 24]} frustumCulled={false}>
      <tetrahedronGeometry args={[1, 0]} />
      <meshStandardMaterial color={burst.color} emissive="#ffb347" emissiveIntensity={0.6} roughness={0.3} />
    </instancedMesh>
  );
}

const FILES_IDX: Record<string, number> = { a: 0, b: 1, c: 2, d: 3, e: 4, f: 5, g: 6, h: 7 };
function sqWorld(sq: string): [number, number] {
  const f = FILES_IDX[sq[0]!] ?? 0;
  const r = parseInt(sq[1]!, 10);
  const [x, , z] = squareToWorld(f, 8 - r);
  return [x, z];
}

interface LastMove { from: Square; to: Square; at: number }

const CLASS_STYLE: Record<string, { color: string; bg: string; label: string }> = {
  brilliant: { color: "#39FF14", bg: "rgba(20,60,10,0.92)", label: "BRILLIANT!!" },
  great: { color: "#8ef58e", bg: "rgba(15,55,25,0.92)", label: "GREAT MOVE" },
  good: { color: "#bfe8bf", bg: "rgba(25,45,30,0.92)", label: "GOOD" },
  inaccuracy: { color: "#f4cb77", bg: "rgba(70,52,10,0.92)", label: "INACCURACY" },
  mistake: { color: "#ffae42", bg: "rgba(80,45,8,0.92)", label: "MISTAKE" },
  blunder: { color: "#ff5252", bg: "rgba(75,10,10,0.92)", label: "BLUNDER" },
};

export function ChessTableScene({
  childId,
  displayName,
  tableId,
  bossStartFen,
}: {
  childId: string;
  displayName: string;
  tableId: string;
  /** seeded puzzle start FEN (mate-in-1 raids) — room re-validates with chess.js */
  bossStartFen?: string;
}) {
  const router = useRouter();
  const [status, setStatus] = useState("connecting…");
  const [fen, setFen] = useState<string | null>(null);
  const [selected, setSelected] = useState<Square | null>(null);
  const [roomRef, setRoomRef] = useState<Room | null>(null);
  const [toast, setToast] = useState<MoveClassMsg | null>(null);
  const [dialogue, setDialogue] = useState<string>(
    tableId === "boss-fork-wraith"
      ? "The Fork Wraith crackles: 'So you came. Sit down, little novice — the board decides.'"
      : tableId === "boss-trap-master"
        ? "The Trap Master smirks: 'Every square here is bait. Look twice before you grab anything.'"
        : ""
  );
  const [mission, setMission] = useState<GameResultMsg | null>(null);
  // turf_claimed can legitimately arrive BEFORE game_result (parallel fetches
  // in the room) — keep it in its own state and merge at render time.
  const [turfMsg, setTurfMsg] = useState<TurfClaimedMsg | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const boardTex = useMemo(() => makeBoardTexture("#f3e9d2", "#93603c"), []);
  const [lastMove, setLastMove] = useState<LastMove | null>(null);
  const [bursts, setBursts] = useState<Burst[]>([]);
  const shakeUntil = useRef(0);
  const prevFen = useRef<string | null>(null);
  const lastMoveRef = useRef<LastMove | null>(null);
  lastMoveRef.current = lastMove;

  const fireCapture = (sq: string, capturedWhite: boolean) => {
    const [x, z] = sqWorld(sq);
    const now = performance.now();
    setBursts((b) => [...b.filter((o) => now - o.start < 1000), { id: Math.floor(now), x, z, color: capturedWhite ? "#fbf4e2" : "#2a2733", start: now }]);
    shakeUntil.current = now + 320;
  };

  // last-move detection: diff consecutive SERVER fens through chess.js
  // (handles castling, en passant, promotion); skip the echo of our own
  // optimistic move so the arc does not replay.
  useEffect(() => {
    if (!fen) return;
    const prev = prevFen.current;
    prevFen.current = fen;
    if (!prev || prev === fen) return;
    try {
      const board = fen.split(" ")[0];
      const mv = new Chess(prev).moves({ verbose: true }).find((m) => m.after.split(" ")[0] === board);
      if (!mv) { setLastMove(null); return; }
      const lm = lastMoveRef.current;
      if (lm && lm.from === mv.from && lm.to === mv.to && performance.now() - lm.at < 4000) return;
      setLastMove({ from: mv.from as Square, to: mv.to as Square, at: performance.now() });
      if (mv.captured) {
        const capSq = mv.flags.includes("e") ? `${mv.to[0]}${mv.from[1]}` : mv.to;
        fireCapture(capSq, mv.color === "b");
      }
    } catch { /* unparsable transition (puzzle reset) — no highlight */ }
  }, [fen]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let room: Room | null = null;
    let disposed = false;
    void (async () => {
      try {
        const isBoss = tableId in BOSS_TABLES;
        const alias = isBoss ? (bossStartFen ? "boss_raid_seeded" : "boss_raid") : "private_house";
        // the joining child hosts its own pod-table room (auto-approved host)
        room = await joinHouse(alias, {
          houseId: `pod-table-${tableId}`,
          approverChildIds: [childId],
          mode: "private",
          childId,
          displayName,
          ...(bossStartFen ? { bossStartFen } : {}),
        });
        setRoomRef(room);
        // seat white automatically (pod-table room is the joining child's own)
        room.send("walk_up", { tableId, side: "white" });

        room.onMessage("move_class", (msg: MoveClassMsg) => {
          if (disposed) return;
          setToast(msg);
          if (msg.dialogue) setDialogue(msg.dialogue);
          if (msg.classification === "blunder" || msg.classification === "mistake" || msg.classification === "inaccuracy") {
            playBlunderBuzz();
          } else {
            playCoinChime();
          }
          if (toastTimer.current) clearTimeout(toastTimer.current);
          toastTimer.current = setTimeout(() => setToast(null), 6000);
        });
        room.onMessage("boss_dialogue", (msg: { line: string }) => {
          if (!disposed) setDialogue(msg.line);
        });
        room.onMessage("game_result", (msg: GameResultMsg) => {
          if (disposed) return;
          setMission(msg);
          if (msg.result === "win") playMissionPassed();
        });
        room.onMessage("turf_claimed", (msg: TurfClaimedMsg) => {
          if (disposed) return;
          setTurfMsg(msg);
        });

        const getTables = () => (room!.state as unknown as { tables?: MapSchemaLike<{ fen: string; status: string }> }).tables;
        const snapshot = () => {
          if (disposed || !room) return;
          // first onStateChange can fire before the initial full-state patch
          // populates `tables` — guard instead of crashing the join effect
          const t = getTables()?.get(tableId);
          if (t) setFen(t.fen);
        };
        room.onStateChange(snapshot);
        snapshot();
        setStatus(isBoss ? `BOSS RAID · checkmate ${BOSS_TABLES[tableId]!.name} to win the park` : "PARK TABLE · your move");
      } catch (e) {
        setStatus(`room error: ${String((e as Error).message ?? e)}`);
      }
    })();
    return () => {
      disposed = true;
      if (toastTimer.current) clearTimeout(toastTimer.current);
      void room?.leave(); // unmount → SceneCanvas disposes the WebGL context
    };
  }, [childId, displayName, tableId, bossStartFen]);

  const game = useMemo(() => {
    if (!fen) return null;
    try { return new Chess(fen); } catch { return null; }
  }, [fen]);

  const legalTargets: Square[] = useMemo(() => {
    if (!game || !selected) return [];
    try {
      return game.moves({ square: selected, verbose: true }).map((m) => m.to as Square);
    } catch {
      return [];
    }
  }, [game, selected]);

  const clickSquare = (sq: Square) => {
    if (!game || !roomRef || mission) return;
    if (selected && legalTargets.includes(sq)) {
      // send the SAN the local chess.js computed; the room re-validates it
      const mv = game.move({ from: selected, to: sq });
      if (mv) {
        if (mv.captured) playCapture(); else playMoveClack();
        // optimistic juice: arc + shatter now; the server fen echo is skipped
        setLastMove({ from: mv.from as Square, to: mv.to as Square, at: performance.now() });
        if (mv.captured) fireCapture(mv.flags.includes("e") ? `${mv.to[0]}${mv.from[1]}` : mv.to, mv.color === "b");
        roomRef.send("make_move", { tableId, san: mv.san, clientClockMs: 0 });
        setSelected(null);
      }
      return;
    }
    const piece = game.get(sq);
    setSelected(piece ? sq : null);
  };

  const pieces: React.ReactElement[] = [];
  if (game) {
    const board = game.board();
    board.forEach((row, rankIdx) => {
      row?.forEach((cell, fileIdx) => {
        if (!cell) return;
        const [x, , z] = squareToWorld(fileIdx, rankIdx);
        const sqName = `${FILES[fileIdx]}${8 - rankIdx}`;
        let arc: PieceArc | undefined;
        if (lastMove && lastMove.to === sqName) {
          const [fx, fz] = sqWorld(lastMove.from);
          arc = { fx, fz, start: lastMove.at };
        }
        pieces.push(
          <ChessPiece
            key={`${cell.color}${cell.type}${fileIdx}${rankIdx}`}
            kind={cell.type as PieceKind}
            isWhite={cell.color === "w"}
            position={[x, 0, z]}
            arc={arc}
          />
        );
      });
    });
  }

  // Testability seam: e2e/Playwright drives the REAL click handler (the same
  // one the 3D raycast invokes) instead of pixel-guessing raycast targets.
  // The window fn is installed ONCE and delegates through a ref that is
  // refreshed at EVERY render, so it can never capture a stale closure.
  const clickRef = useRef<(sq: Square) => void>(() => {});
  clickRef.current = clickSquare;
  useEffect(() => {
    const w = window as unknown as {
      __noviceSquareClick?: (sq: Square) => void;
      __noviceState?: () => { selected: Square | null; fen: string | null };
    };
    w.__noviceSquareClick = (sq) => clickRef.current(sq);
    w.__noviceState = () => ({ selected, fen });
  });

  const isBoss = tableId in BOSS_TABLES;
  const bossVariant = BOSS_TABLES[tableId]?.variant ?? "wraith";
  const ts = toast ? CLASS_STYLE[toast.classification] : null;

  return (
    <main style={{ width: "100vw", height: "100vh", position: "relative" }}>
      <SceneCanvas route="/table" shadows camera={{ position: CAM_POS, fov: 52 }} clearColor={SUNSET.horizon}>
        <fog attach="fog" args={[SUNSET.fog, 30, 150]} />
        <SkyDome sunDir={[-0.7, 0.12, -0.7]} />
        <SunsetLighting target={[0, 0, -2]} extent={14} sunPos={[-12, 16, 9]} />
        <TableCamera shakeRef={shakeUntil} />
        <ParkTableSetting boardTex={boardTex} />
        {/* the Fork Wraith looms across the board (boss tables only) */}
        {isBoss && (
          <group position={[0, -1.6, -7.2]} scale={2.05}>
            <ForkWraithRig eyeGlow={1} reach={0.25} variant={bossVariant} />
          </group>
        )}
        {/* invisible click targets: material.visible=false skips drawing but keeps raycasts */}
        {game
          ? FILES.map((f, fi) =>
              [...Array(8).keys()].map((ri) => {
                const sq = `${f}${8 - ri}` as Square;
                const [x, , z] = squareToWorld(fi, ri);
                return (
                  <mesh key={sq} position={[x, 0.01, z]} rotation={[-Math.PI / 2, 0, 0]} onClick={() => clickSquare(sq)}>
                    <planeGeometry args={[1, 1]} />
                    <meshBasicMaterial visible={false} />
                  </mesh>
                );
              })
            )
          : null}
        {/* last move: amber from/to tiles + glowing ring on the destination */}
        {lastMove && (() => {
          const [fx, fz] = sqWorld(lastMove.from);
          const [tx, tz] = sqWorld(lastMove.to);
          return (
            <>
              <TileTint x={fx} z={fz} color="#ff9a1f" opacity={0.38} />
              <TileTint x={tx} z={tz} color="#ff9a1f" opacity={0.5} />
              <SquareRing x={tx} z={tz} color="#ffa526" />
            </>
          );
        })()}
        {/* selected piece: cyan tile + pulsing ring */}
        {selected && (() => {
          const [sx, sz] = sqWorld(selected);
          return (
            <>
              <TileTint x={sx} z={sz} color="#2fe6ff" opacity={0.4} />
              <SquareRing x={sx} z={sz} color="#3bf0ff" pulse />
            </>
          );
        })()}
        {/* legal targets: gold discs (empty) / gold rings (captures) */}
        {game && legalTargets.map((sq) => {
          const [x, z] = sqWorld(sq);
          return <LegalMarker key={sq} x={x} z={z} capture={!!game.get(sq)} />;
        })}
        {pieces}
        {bursts.map((b) => <ShatterBurst key={b.id} burst={b} />)}
      </SceneCanvas>

      {/* Boss dialogue banner (real server dialogue or table intro) */}
      {isBoss && dialogue && (
        <div data-testid="boss-banner" style={{
          position: "absolute", top: 14, left: "50%", transform: "translateX(-50%)",
          maxWidth: "72%", background: "rgba(10,8,24,0.88)", border: "2px solid #E9ED4C",
          color: "#E9ED4C", padding: "12px 20px", borderRadius: 10,
          font: "15px 'Liberation Sans', sans-serif", textAlign: "center", zIndex: 25,
        }}>
          {dialogue}
        </div>
      )}

      {/* Live move-classification toast (engine analysis via the room) */}
      {toast && ts && (
        <div data-testid="move-toast" style={{
          position: "absolute", right: 20, top: 90, minWidth: 260, maxWidth: 340, zIndex: 26,
          background: ts.bg, border: `2px solid ${ts.color}`, padding: "14px 18px", borderRadius: 10,
          boxShadow: `0 0 18px ${ts.color}55`,
        }}>
          <div style={{ font: "bold 22px 'Liberation Sans', sans-serif", color: ts.color }}>
            {ts.label} — {toast.san}
          </div>
          <div style={{ font: "bold 13px 'Liberation Sans', sans-serif", color: ts.color, opacity: 0.85, marginTop: 2, letterSpacing: "0.05em" }}>
            {toast.centipawnLoss === 0 || toast.bestMoveSan === toast.san ? "BEST MOVE ON THE BOARD" : `BEST WAS ${toast.bestMoveSan}`}
          </div>
          <div style={{ font: "14px 'Liberation Sans', sans-serif", color: "#f2f2f2", marginTop: 6 }}>
            {toast.tip}
          </div>
        </div>
      )}

      {/* MISSION PASSED — server-authoritative result */}
      {mission && (() => {
        const missionTurf = turfMsg;
        return (
        <div data-testid="mission-passed" style={{
          position: "absolute", inset: 0, zIndex: 40, display: "flex", alignItems: "center", justifyContent: "center",
          background: "radial-gradient(ellipse at center, rgba(20,16,4,0.72), rgba(0,0,0,0.9))",
        }}>
          <div style={{
            textAlign: "center", border: "3px solid #f4cb77", background: "rgba(12,14,10,0.94)",
            padding: "38px 60px", borderRadius: 14, color: "#f4f6f8",
          }}>
            <div style={{ font: "bold 44px 'Liberation Sans', sans-serif", color: "#E9ED4C", letterSpacing: "0.06em" }}>
              {mission.result === "win" ? "MISSION PASSED" : "MISSION FAILED"}
            </div>
            {mission.result === "win" && (
              <>
                <div style={{ font: "26px 'Liberation Sans', sans-serif", color: "#f4cb77", margin: "10px 0 2px" }}>
                  ◉ +{mission.coinsCredited} coins credited
                </div>
                <div style={{ font: "16px 'Liberation Sans', sans-serif", color: "#bfe8bf" }} data-testid="mission-balance">
                  balance: {mission.balanceAfter}
                </div>
                <div style={{ font: "22px 'Liberation Sans', sans-serif", color: "#FD9BED", margin: "12px 0 2px" }} data-testid="mission-stars">
                  {"★".repeat(mission.stars)}{"☆".repeat(Math.max(0, 5 - mission.stars))} +1 Heat Star
                </div>
                {missionTurf && (
                  <div data-testid="mission-turf" style={{ font: "18px 'Liberation Sans', sans-serif", color: "#75A025", marginTop: 8 }}>
                    TURF CAPTURED{missionTurf.controllingCrew ? ` — ${missionTurf.controllingCrew} controls the park!` : "!"}
                  </div>
                )}
              </>
            )}
            <button
              data-testid="return-house"
              onClick={() => router.push(`/house?childId=${encodeURIComponent(childId)}&name=${encodeURIComponent(displayName)}`)}
              style={{
                marginTop: 22, background: "#E9ED4C", color: "#12141c", border: "none",
                padding: "12px 30px", font: "bold 18px 'Liberation Sans', sans-serif", cursor: "pointer",
              }}
            >
              RETURN TO THE PARK
            </button>
          </div>
        </div>
        );
      })()}

      <div style={{
        position: "absolute", bottom: 14, left: 14, color: "#fff",
        font: "14px 'Liberation Sans', sans-serif", background: "rgba(0,0,0,0.5)", padding: "4px 10px", zIndex: 20,
      }}>
        {status}
      </div>
    </main>
  );
}
