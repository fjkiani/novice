"use client";
/**
 * /table/[id] — 3D battle chess (Phase 2 juice: dialogue banner, live move
 * toast, Mission Passed overlay). Mutually exclusive with /house: separate
 * route => full unmount => SceneCanvas disposes the WebGL renderer on
 * unmount (webgl-lock).
 */
import dynamic from "next/dynamic";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";

const ChessTableScene = dynamic(
  () => import("@/components/ChessTableScene").then((m) => m.ChessTableScene),
  { ssr: false }
);

export default function TablePage() {
  const params = useParams<{ id: string }>();
  const [query, setQuery] = useState<{ childId: string; name: string; startFen: string | undefined } | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setQuery({
      childId: q.get("childId") ?? "",
      name: q.get("name") ?? "novice",
      startFen: q.get("startFen") ?? undefined,
    });
  }, []);

  const tableId = params?.id ?? "";
  if (!query || !query.childId || !tableId) {
    return <main style={{ padding: 48 }}>Missing table id or ?childId=UUID&name=…</main>;
  }
  return (
    <ChessTableScene
      childId={query.childId}
      displayName={query.name}
      tableId={tableId}
      bossStartFen={query.startFen}
    />
  );
}
