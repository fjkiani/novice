"use client";
/**
 * HouseScene.tsx — the /house 3D lobby.
 *
 * Only peers serialized by the server appear here: novice-rooms gates the
 * wire with StateView, so this component renders exactly the approved set.
 * Query params (?childId=UUID&name=...) identify the joining child for the
 * slice; production binds these server-side after auth.
 */
import { useEffect, useMemo, useState } from "react";
import { SceneCanvas } from "./SceneCanvas";
import { AvatarFigure } from "./AvatarFigure";
import { makeGridTexture } from "./textures";
import type { Room } from "colyseus.js";
import { joinHouse, type PlayerAvatarView } from "@/lib/room-client";

/** MapSchema wire handle on the client (schema 3.0 decoder). */
interface MapSchemaLike<V> {
  keys(): IterableIterator<string>;
  forEach(cb: (value: V, key: string) => void): void;
  onAdd?: (cb: () => void) => void;
  onRemove?: (cb: () => void) => void;
}

export function HouseScene({ childId, displayName }: { childId: string; displayName: string }) {
  const [players, setPlayers] = useState<Record<string, PlayerAvatarView>>({});
  const [status, setStatus] = useState("connecting…");
  const gridTex = useMemo(() => makeGridTexture(), []);

  useEffect(() => {
    let room: Room | null = null;
    let disposed = false;
    void (async () => {
      try {
        room = await joinHouse("shared_lobby", {
          houseId: "house-main",
          approverChildIds: [],
          mode: "shared",
          childId,
          displayName,
        });
        const mapOf = (room.state as unknown as { players: MapSchemaLike<PlayerAvatarView> }).players;
        const snapshot = () => {
          if (disposed || !room) return;
          const next: Record<string, PlayerAvatarView> = {};
          (room.state as unknown as { players: MapSchemaLike<PlayerAvatarView> }).players.forEach((v, k) => { next[k] = v; });
          setPlayers(next);
        };
        mapOf.onAdd?.(snapshot);
        mapOf.onRemove?.(snapshot);
        room.onStateChange(snapshot);
        snapshot();
        const houseId = (room.state as unknown as { houseId: string }).houseId;
        setStatus(`house ${houseId} — ${[...mapOf.keys()].length} peers visible`);
      } catch (e) {
        setStatus(`room error: ${String((e as Error).message ?? e)}`);
      }
    })();
    return () => {
      disposed = true;
      void room?.leave();
    };
  }, [childId, displayName]);

  const avatarList = Object.values(players);

  return (
    <main style={{ width: "100vw", height: "100vh", position: "relative" }}>
      <SceneCanvas route="/house">
        <ambientLight intensity={0.7} />
        <directionalLight position={[5, 10, 5]} intensity={1.2} />
        <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <planeGeometry args={[40, 40]} />
          <meshStandardMaterial map={gridTex} />
        </mesh>
        {avatarList.map((p, i) => (
          <AvatarFigure
            key={p.sessionId}
            position={[p.x || (i - avatarList.length / 2) * 2, 0, p.z || -2 - (i % 3) * 2]}
            heading={p.heading}
            colorKey={p.avatarSkinKey}
            label={p.displayName}
          />
        ))}
      </SceneCanvas>
      <div
        style={{
          position: "absolute", top: 12, left: 12, color: "#fff",
          font: "14px Liberation Sans, sans-serif", background: "rgba(0,0,0,0.5)", padding: "4px 10px",
        }}
      >
        {status}
      </div>
    </main>
  );
}
