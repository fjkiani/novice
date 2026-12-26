"use client";
/**
 * /city — chunk-streamed real Manhattan corridor (Phase 5A).
 * Client-only (three.js never runs on the server), same pattern as /house:
 * dynamic(..., { ssr: false }) + params read in useEffect (never during
 * render). Data: committed NYC Open Data extracts under /geodata/corridor/.
 */
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

const CorridorWorld = dynamic(
  () => import("@/components/world/corridor/CorridorWorld").then((m) => m.CorridorWorld),
  { ssr: false }
);
const VehicleHud = dynamic(
  () => import("@/components/world/vehicles/VehicleSystem").then((m) => m.VehicleHud),
  { ssr: false }
);
const TransitHud = dynamic(
  () => import("@/components/world/transit/TransitHud").then((m) => m.TransitHud),
  { ssr: false }
);
const MissionHud = dynamic(
  () => import("@/components/world/city_missions/MissionHud").then((m) => m.MissionHud),
  { ssr: false }
);
const CitySystems = dynamic(
  () => import("@/components/world/corridor/CitySystems").then((m) => m.CitySystems),
  { ssr: false }
);

export default function CityPage() {
  const [params, setParams] = useState<{ childId: string; name: string } | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setParams({ childId: q.get("childId") ?? "", name: q.get("name") ?? "novice" });
  }, []);

  if (!params || !params.childId) {
    return <main style={{ padding: 48 }}>Missing ?childId=UUID&name=… — parent gate requires a real child profile.</main>;
  }
  return (
    <CorridorWorld childId={params.childId} displayName={params.name} hud={<><VehicleHud /><TransitHud /><MissionHud /></>}>
      <CitySystems />
    </CorridorWorld>
  );
}
