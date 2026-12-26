/**
 * CityGround.tsx — street-level base for /city: one big asphalt ground plane,
 * the four real park polygons (enfh-gkve) merged into ONE grass mesh, and the
 * avenue spine ribbon through the four real landmark points. 3 draw calls
 * total, static for the whole session.
 *
 * Honesty note: the saved audit payloads contain no street-centerline dataset,
 * so the spine is a schematic 12 m walk axis through WSP -> Union Sq ->
 * Bryant Park -> Central Park south (real landmark coordinates from the
 * payloads), NOT survey-grade road geometry. Documented in the report.
 */
import { useEffect } from "react";
import { useCorridorGeodata } from "./useCorridorGeodata";

export function CityGround({ extent }: { extent: { minX: number; maxX: number; minZ: number; maxZ: number } }) {
  const layers = useCorridorGeodata(["parks.json", "spine.json"]);
  const cx = (extent.minX + extent.maxX) / 2;
  const cz = (extent.minZ + extent.maxZ) / 2;
  const w = extent.maxX - extent.minX + 600;
  const d = extent.maxZ - extent.minZ + 600;

  useEffect(() => () => layers.forEach((l) => l.geometry.dispose()), [layers]);

  return (
    <group>
      {/* asphalt base (1 draw) */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[cx, -0.02, cz]}>
        <planeGeometry args={[w, d]} />
        <meshStandardMaterial color="#56545a" roughness={1} />
      </mesh>
      {/* one merged mesh per data layer (1 draw each) */}
      {layers.map((l) => (
        <mesh key={l.file} geometry={l.geometry} position={[0, l.y, 0]}>
          <meshLambertMaterial vertexColors />
        </mesh>
      ))}
    </group>
  );
}
