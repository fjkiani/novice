/**
 * useCorridorGeodata.ts — fetch + decode the static merged layers (parks,
 * spine) once per session. Committed files under /geodata/corridor/ only;
 * a layer that fails to load stays missing (honest state, no placeholders).
 */
import { useEffect, useState } from "react";
import * as THREE from "three";
import { fetchMergedGeometry } from "@/lib/geo";

export interface MergedLayer {
  file: string;
  geometry: THREE.BufferGeometry;
  /** baked ground offset: parks at 0.05 m, spine at 0.03 m */
  y: number;
}

const LAYER_Y: Record<string, number> = { "parks.json": 0.05, "spine.json": 0.03 };

export function useCorridorGeodata(files: string[], base = "/geodata/corridor"): MergedLayer[] {
  const [layers, setLayers] = useState<MergedLayer[]>([]);
  const key = files.join("|");
  useEffect(() => {
    let alive = true;
    void (async () => {
      for (const file of key.split("|")) {
        try {
          const geometry = await fetchMergedGeometry(file, base);
          if (!alive) {
            geometry.dispose();
            return;
          }
          setLayers((prev) => [...prev, { file, geometry, y: LAYER_Y[file] ?? 0.04 }]);
        } catch {
          // honest state: layer stays missing, no invented geometry
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [key, base]);
  return layers;
}
