"use client";
/**
 * SceneCanvas.tsx — the ONLY place a WebGLRenderer is ever created.
 *
 * Guarantees:
 *  - process-wide single context via webgl-lock;
 *  - on unmount: renderer.dispose() + forceContextLoss() + geometry/material
 *    disposal, so navigating /house -> /table/[id] (or back) never leaves a
 *    zombie context for iPad Safari to Context-Lost on.
 */
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef, type ReactNode } from "react";
import * as THREE from "three";
import { acquireWebglLock, releaseWebglLock } from "./webgl-lock";

function DisposalBridge({ route, onReady }: { route: string; onReady: (dispose: () => void) => void }) {
  const { gl, scene } = useThree();
  useEffect(() => {
    const dispose = () => {
      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      });
      gl.dispose();
      // forceContextLoss on an already-lost context logs a benign
      // INVALID_OPERATION warning that would trip the zero-WebGL-error gate
      // (e.g. the portal round-trip disposes a context the browser already
      // lost) — only force when the context is still live.
      const glCtx = gl.getContext() as WebGL2RenderingContext | WebGLRenderingContext | null;
      if (glCtx && !glCtx.isContextLost()) gl.forceContextLoss();
    };
    onReady(dispose);
    return undefined;
  }, [gl, scene, onReady]);
  return null;
}

/**
 * Performance proxy seam (Phase 2.5): records the renderer's draw calls and
 * triangle count of the last frame on window.__noviceDrawCalls[route] so the
 * Playwright sweep can log per-route numbers into the execution receipt.
 */
function DrawCallProbe({ route }: { route: string }) {
  const { gl, scene } = useThree();
  useFrame(() => {
    const w = window as unknown as { __noviceDrawCalls?: Record<string, { calls: number; triangles: number; maxCalls: number }> };
    const rec = (w.__noviceDrawCalls ??= {});
    const prev = rec[route];
    const calls = gl.info.render.calls;
    if (calls === 0) return;
    rec[route] = { calls, triangles: gl.info.render.triangles, maxCalls: Math.max(prev?.maxCalls ?? 0, calls) };
  });
  // Phase 4A diagnostic: per-top-level-subtree mesh census (draw-call trim
  // targeting). Exposed once a second; harmless in production.
  useEffect(() => {
    const w = window as unknown as { __noviceDrawBreakdown?: Record<string, Record<string, number>> };
    const id = setInterval(() => {
      const byRoot: Record<string, number> = {};
      scene.traverse((obj) => {
        let top: THREE.Object3D = obj;
        while (top.parent && top.parent.parent) top = top.parent;
        const mesh = obj as THREE.Mesh;
        if (!(mesh as THREE.Mesh).isMesh) return;
        const p = top.position;
        const kind = top.type === "Group"
          ? (top.name || `group#${top.id}@${Math.round(p.x)},${Math.round(p.z)}`)
          : top.type;
        byRoot[kind] = (byRoot[kind] ?? 0) + 1;
        // second level: direct-child granularity for the big subtrees
        let parent = obj.parent;
        while (parent && parent.parent && parent.parent.parent) parent = parent.parent;
        if (parent && parent !== top) {
          const pp = parent.position;
          const pk = `  ${top.id}:${parent.type === "Group" ? (parent.name || `g#${parent.id}@${Math.round(pp.x)},${Math.round(pp.z)}`) : parent.type}`;
          byRoot[pk] = (byRoot[pk] ?? 0) + 1;
        }
      });
      (w.__noviceDrawBreakdown ??= {})[route] = byRoot;
    }, 1000);
    return () => clearInterval(id);
  }, [scene, route]);
  return null;
}

export function SceneCanvas({
  route,
  children,
  shadows = false,
  camera = { position: [0, 6, 8], fov: 55 },
  clearColor = "#101418",
}: {
  route: string;
  children: ReactNode;
  /** Phase 2.5 park/table scenes opt into PCF shadows; Phase 1 lobby keeps defaults */
  shadows?: boolean;
  camera?: { position: [number, number, number]; fov: number };
  clearColor?: string;
}) {
  const disposeRef = useRef<(() => void) | null>(null);
  const lockRef = useRef<ReturnType<typeof acquireWebglLock> | null>(null);

  // acquire on mount
  if (lockRef.current === null) {
    lockRef.current = acquireWebglLock(route, () => disposeRef.current?.());
  }

  useEffect(() => {
    const lock = lockRef.current;
    return () => {
      disposeRef.current?.();
      if (lock) releaseWebglLock(lock);
      lockRef.current = null;
    };
  }, []);

  return (
    <Canvas
      // three r188 removed PCFSoftShadowMap (falls back with a warning), so
      // "percentage" = PCFShadowMap, which r188 filters softly
      shadows={shadows ? "percentage" : false}
      dpr={[1, 2]}
      camera={{ position: camera.position, fov: camera.fov, near: 0.1, far: 1000 }}
      gl={{ antialias: true, powerPreference: "low-power" }}
      onCreated={({ gl }) => {
        gl.setClearColor(clearColor);
      }}
    >
      <DisposalBridge route={route} onReady={(d) => { disposeRef.current = d; }} />
      <DrawCallProbe route={route} />
      {children}
    </Canvas>
  );
}
