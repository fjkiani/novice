export default function Home() {
  return (
    <main style={{ padding: 48 }}>
      <h1>Novice 3D Chess World — Phase 1 vertical slice</h1>
      <ul style={{ marginTop: 24, lineHeight: 2 }}>
        <li><a href="/house?childId=demo&name=demo">/house</a> — 3D park (shared, parent-approved)</li>
        <li><a href="/table/table-1?childId=demo&name=demo">/table/table-1</a> — 3D battle chess</li>
      </ul>
      <p style={{ marginTop: 24, opacity: 0.7 }}>
        Single WebGL context guarantee: navigating between the two routes fully
        disposes the renderer (webgl-lock). No external mesh hosts — all
        geometry procedural (assets/CREDITS.md).
      </p>
    </main>
  );
}
