"use client";
/**
 * /house — walkable 3D Washington Square Park block (Phase 1.5 city hub).
 * Client-only (three.js never runs on the server). The Colyseus server still
 * enforces the parent whitelist wire-gate regardless of what the client sends.
 */
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

const ParkScene = dynamic(
  () => import("@/components/ParkScene").then((m) => m.ParkScene),
  { ssr: false }
);

export default function HousePage() {
  const [params, setParams] = useState<{ childId: string; name: string } | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setParams({ childId: q.get("childId") ?? "", name: q.get("name") ?? "novice" });
  }, []);

  if (!params || !params.childId) {
    return <main style={{ padding: 48 }}>Missing ?childId=UUID&name=… — parent gate requires a real child profile.</main>;
  }
  return <ParkScene childId={params.childId} displayName={params.name} />;
}
