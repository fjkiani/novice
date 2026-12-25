"use client";

/**
 * /zone/bryant-park — Phase 4B second 3D zone. Reached via the Washington
 * Square subway portal; returns the same way. Single WebGL context via
 * SceneCanvas lock (full dispose on route change).
 *
 * Phase 4C fix: client-only scene + params read in useEffect (mirrors /house).
 * The previous loader read window.location during render, so the static
 * prerender ("missing childId") and the first client render (the scene)
 * disagreed -> React hydration error #418 on direct loads.
 */
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

const BryantParkScene = dynamic(
  () => import("@/components/BryantParkScene").then((m) => m.BryantParkScene),
  { ssr: false }
);

export default function BryantParkPage() {
  const [params, setParams] = useState<{ childId: string; name: string } | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setParams({ childId: q.get("childId") ?? "", name: q.get("name") ?? "Novice" });
  }, []);

  if (!params) return null;
  if (!params.childId) {
    return <main style={{ color: "#fff", padding: 40, font: "18px 'Liberation Sans', sans-serif" }}>missing childId</main>;
  }
  return <BryantParkScene childId={params.childId} displayName={params.name} />;
}
