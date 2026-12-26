"use client";
/**
 * CitySystems.tsx — Phase 5A parent integration: mounts the three child
 * systems INSIDE the corridor Canvas (they use useFrame). Mount order matters:
 * TransitSystem's useFrame must see the press-E interact edge before
 * MissionLayer latches (consumes) it.
 *
 * DOM HUDs are NOT mounted here — they are DOM, so the page passes them
 * through CorridorWorld's `hud` prop, outside the Canvas:
 *   <VehicleHud /> <TransitHud /> <MissionHud />   (see app/city/page.tsx).
 * Nothing in this tree may render DOM: react-dom portals cannot render
 * through the r3f reconciler ("Div is not part of the THREE namespace";
 * a null-child portal crashes the fiber commit outright).
 */
import { useContext } from "react";
import { CorridorContext } from "./types";
import { VehicleSystem } from "@/components/world/vehicles/VehicleSystem";
import { TransitSystem } from "@/components/world/transit/TransitSystem";
import { MissionLayer } from "@/components/world/city_missions/MissionLayer";

export function CitySystems() {
  const ctx = useContext(CorridorContext);
  if (!ctx) return null;
  return (
    <>
      <VehicleSystem playerRef={ctx.playerRef} input={ctx.inputRef} chunkGrid={ctx.chunkGrid} />
      <TransitSystem playerRef={ctx.transitProxyRef} input={ctx.interactRef} />
      <MissionLayer playerRef={ctx.playerRef} input={ctx.interactRef} childId={ctx.childId} />
    </>
  );
}
