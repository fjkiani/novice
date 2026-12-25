"use client";
/**
 * /parent — THE PARENT WORLD. Luxury editorial aesthetic: forest green,
 * cream paper, sage, gold; serif headings. Every number on this page comes
 * from a live API call (Postgres via the BFF) — zero mock data, zero
 * localStorage state.
 */
import { useCallback, useEffect, useState } from "react";

const C = {
  forest: "#234638",
  cream: "#f9f8f2",
  sage: "#deead8",
  gold: "#f4cb77",
} as const;

interface Approval {
  approval_id: string;
  scope: string;
  status: string;
  decided_at: string;
  target: string | null;
}
interface UscfRatingRow {
  uscf_id: string;
  rating: number | null;
  rating_label: string | null;
  thin_sample: boolean | null;
  affiliate_name: string | null;
  source_status: string;
  blocked_pending_uschess_api_key: boolean;
  last_synced_at: string;
}
interface Digest {
  uscf: UscfRatingRow | null;
  games_played: number;
  quests_cleared: number;
  top_blunder_motif: string | null;
  top_motif_count: number;
  motif_delta_vs_last_week: number;
  coins_earned: number;
  coins_spent: number;
}
interface Grant {
  grant_id: string;
  expires_at: string;
  ttl_minutes: number;
}
interface PassInfo {
  plan: string;
  status: string;
  expires_at: string;
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`${res.status}: ${body.slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section
      data-panel={title}
      style={{
        background: C.cream, border: `1px solid ${C.sage}`, padding: "28px 32px",
        boxShadow: "0 1px 0 rgba(35,70,56,0.08)", marginBottom: 28,
      }}
    >
      <h2 style={{
        fontFamily: "Georgia, 'Times New Roman', serif", color: C.forest,
        fontSize: 24, letterSpacing: "0.02em", marginTop: 0,
        borderBottom: `2px solid ${C.gold}`, paddingBottom: 10,
      }}>
        {title}
      </h2>
      {children}
    </section>
  );
}

export default function ParentPage() {
  const [childId, setChildId] = useState("");
  const [guardianId, setGuardianId] = useState("");
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [digest, setDigest] = useState<Digest | null>(null);
  const [pass, setPass] = useState<PassInfo | null>(null);
  const [grant, setGrant] = useState<Grant | null>(null);
  const [voiceOn, setVoiceOn] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setChildId(q.get("childId") ?? "");
    setGuardianId(q.get("guardianId") ?? "");
  }, []);

  const refresh = useCallback(async () => {
    if (!childId) return;
    try {
      setErr(null);
      const [a, d, s] = await Promise.all([
        api<{ approvals: Approval[] }>(`/api/parent/whitelist?child_id=${encodeURIComponent(childId)}`),
        api<Digest>(`/api/parent/digest?child_id=${encodeURIComponent(childId)}`),
        api<{ novice_pass: PassInfo | null }>(`/api/player/summary?child_id=${encodeURIComponent(childId)}`),
      ]);
      setApprovals(a.approvals);
      setDigest(d);
      setPass(s.novice_pass);
    } catch (e) {
      setErr(String((e as Error).message));
    }
  }, [childId]);

  useEffect(() => { void refresh(); }, [refresh]);

  const decide = async (scope: string, targetId: string, decision: "approved" | "revoked") => {
    try {
      await api("/api/parent/whitelist", {
        method: "POST",
        body: JSON.stringify(
          scope === "crew"
            ? { guardian_id: guardianId, child_id: childId, scope, target_crew_id: targetId, decision }
            : { guardian_id: guardianId, child_id: childId, scope, target_child_id: targetId, decision }
        ),
      });
      if (decision === "revoked") {
        // the Colyseus revoke poll disconnects the peer within ~1s (code 4003)
        setToast("Done. That friend has been removed and will leave your child's pod within a second.");
      } else {
        setToast("Approved. That friend can now join your child's pod.");
      }
      await refresh();
    } catch (e) {
      setErr(String((e as Error).message));
    }
  };

  const toggleVoice = async () => {
    try {
      setErr(null);
      if (voiceOn && grant) {
        await api("/api/parent/voice-grant/revoke", {
          method: "POST", body: JSON.stringify({ grant_id: grant.grant_id }),
        });
        setVoiceOn(false);
        setToast("Voice chat is off. Nobody can talk in the pod now.");
      } else {
        const g = await api<Grant>("/api/parent/voice-grant", {
          method: "POST",
          body: JSON.stringify({
            guardian_id: guardianId, child_id: childId,
            room_name: `pod-${childId.slice(0, 8)}`, ttl_minutes: 30,
          }),
        });
        // prove the gate: mint a real LiveKit token against the new grant
        await api("/api/voice/token", {
          method: "POST",
          body: JSON.stringify({ child_id: childId, room_name: `pod-${childId.slice(0, 8)}` }),
        });
        setGrant(g);
        setVoiceOn(true);
        setToast(`Voice chat is on for ${g.ttl_minutes} minutes. It switches off by itself after that.`);
      }
    } catch (e) {
      setErr(String((e as Error).message));
    }
  };

  const motifLabel: Record<string, string> = {
    missed_fork: "Missed Forks", missed_pin: "Missed Pins", missed_skewer: "Missed Skewers",
    hung_piece: "Hung Pieces", hung_queen: "Hung Queens", back_rank_mate: "Back-Rank Weakness",
    mate_threat_missed: "Missed Mate Threats", endgame_slip: "Endgame Slips", other: "Other",
  };

  return (
    <main style={{ background: C.sage, minHeight: "100vh", padding: "48px 24px" }}>
      <div style={{ maxWidth: 920, margin: "0 auto" }}>
        <header style={{ marginBottom: 36 }}>
          <p style={{ color: C.forest, fontFamily: "Georgia, serif", fontStyle: "italic", margin: 0 }}>
            The Novice — Family Edition
          </p>
          <h1 style={{
            fontFamily: "Georgia, 'Times New Roman', serif", color: C.forest,
            fontSize: 42, margin: "6px 0 4px", letterSpacing: "0.01em",
          }}>
            The Parent World
          </h1>
          <p style={{ color: "#4a5f54", fontFamily: "Georgia, serif", margin: 0 }}>
            Quiet authority over your child&apos;s pod — approvals, voice, progress, and a promise.
          </p>
        </header>

        {!childId && (
          <Panel title="Getting started">
            <p style={{ fontFamily: "Georgia, serif", color: C.forest }}>
              Open this page from the link in your Novice parent email to see your
              child&apos;s pod. Only real child profiles you created can be shown here.
            </p>
          </Panel>
        )}
        {err && (
          <div style={{ background: "#fdeaea", color: "#8a1f1f", padding: "10px 16px", marginBottom: 16, border: "1px solid #e4b5b5" }}>
            {err}
          </div>
        )}
        {toast && (
          <div data-testid="parent-toast" style={{ background: C.gold, color: C.forest, padding: "12px 18px", marginBottom: 16, fontFamily: "Georgia, serif" }}>
            {toast}
          </div>
        )}

        <Panel title="Pod Whitelist — who may enter">
          {approvals.length === 0 && (
            <p style={{ fontFamily: "Georgia, serif", color: "#4a5f54" }}>
              No approvals yet. This pod&apos;s door stays shut to strangers by default.
            </p>
          )}
          {approvals.map((a) => (
            <div key={a.approval_id} data-testid="approval-row" style={{
              display: "flex", justifyContent: "space-between", alignItems: "center",
              padding: "12px 0", borderBottom: `1px solid ${C.sage}`,
            }}>
              <div>
                <div style={{ fontFamily: "Georgia, serif", color: C.forest, fontSize: 17 }}>
                  {a.target ?? a.approval_id.slice(0, 8)}
                </div>
                <div style={{ fontSize: 13, color: "#71806f" }}>
                  {({ direct_friend: "Friend", crew: "Crew", pod: "Pod guest" } as Record<string, string>)[a.scope] ?? a.scope} · <b style={{ color: a.status === "approved" ? "#2f6d4f" : "#a05555" }}>{a.status}</b> · {new Date(a.decided_at).toLocaleDateString()}
                </div>
              </div>
              <div style={{ display: "flex", gap: 10 }}>
                <button onClick={() => decide(a.scope, a.target ?? "", "approved")}
                  style={{ background: C.forest, color: C.cream, border: "none", padding: "8px 18px", fontFamily: "Georgia, serif", cursor: "pointer" }}>
                  Approve
                </button>
                <button data-testid={`revoke-${a.scope}`} onClick={() => decide(a.scope, a.target ?? "", "revoked")}
                  style={{ background: "transparent", color: C.forest, border: `1px solid ${C.forest}`, padding: "8px 18px", fontFamily: "Georgia, serif", cursor: "pointer" }}>
                  Revoke
                </button>
              </div>
            </div>
          ))}
          <p style={{ fontSize: 13, color: "#71806f", marginTop: 14, fontFamily: "Georgia, serif" }}>
            When you remove someone, it happens for real: they are disconnected from
            your child&apos;s pod within a second, not just hidden from view.
          </p>
        </Panel>

        <Panel title="Voice chat — on only when you say so">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div>
              <div style={{ fontFamily: "Georgia, serif", color: C.forest, fontSize: 18 }}>
                Pod voice channel {voiceOn ? "— OPEN" : "— closed"}
              </div>
              <div style={{ fontSize: 13, color: "#71806f" }}>
                {grant
                  ? `On until ${new Date(grant.expires_at).toLocaleTimeString()}`
                  : "Voice is off. Nobody can talk in the pod until you switch it on."}
              </div>
            </div>
            <button data-testid="voice-toggle" onClick={toggleVoice}
              style={{
                background: voiceOn ? "transparent" : C.forest, color: voiceOn ? C.forest : C.cream,
                border: `1px solid ${C.forest}`, padding: "10px 22px",
                fontFamily: "Georgia, serif", cursor: "pointer",
              }}>
              {voiceOn ? "Revoke" : "Grant 30 min"}
            </button>
          </div>
          <p style={{ fontSize: 13, color: "#71806f", marginTop: 14, fontFamily: "Georgia, serif" }}>
            Voice only works while you have it switched on, and it turns itself off when
            the time runs out. This is checked on our servers, not just in the app.
          </p>
        </Panel>

        <Panel title="This Week at a Glance">
          {digest ? (
            <table data-testid="digest-table" style={{ width: "100%", borderCollapse: "collapse", fontFamily: "Georgia, serif", color: C.forest }}>
              <tbody>
                <tr><td style={td}>Games played this week</td><td style={tdR} data-testid="digest-games">{digest.games_played}</td></tr>
                <tr><td style={td}>Boss quests cleared</td><td style={tdR}>{digest.quests_cleared}</td></tr>
                <tr>
                  <td style={td}>
                    Top blunder motif: <b>{digest.top_blunder_motif ? motifLabel[digest.top_blunder_motif] ?? digest.top_blunder_motif : "—"}</b>
                  </td>
                  <td style={tdR} data-testid="digest-motif">
                    {digest.top_motif_count} this week ({digest.motif_delta_vs_last_week >= 0 ? "+" : ""}{digest.motif_delta_vs_last_week} vs last week)
                  </td>
                </tr>
                <tr><td style={td}>Coins earned / spent</td><td style={tdR}>{digest.coins_earned} / {digest.coins_spent}</td></tr>
                {digest.uscf && (
                  <tr>
                    <td style={td} data-testid="digest-uscf-label">
                      US Chess link — {digest.uscf.rating_label ?? "Official Supplement Rating"}
                      {digest.uscf.thin_sample ? " (thin sample: few rated games)" : ""}
                    </td>
                    <td style={tdR} data-testid="digest-uscf">
                      {digest.uscf.blocked_pending_uschess_api_key
                        ? "BLOCKED_PENDING_USCHESS_API_KEY — add the key to show the real rating"
                        : `${digest.uscf.rating ?? "—"} · ${digest.uscf.affiliate_name ?? "no affiliate on file"}`}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          ) : (
            <p style={{ fontFamily: "Georgia, serif", color: "#4a5f54" }}>Loading this week…</p>
          )}
        </Panel>

        <Panel title="The Novice Pass">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div style={{ fontFamily: "Georgia, serif", color: C.forest }}>
              <div style={{ fontSize: 19, marginBottom: 6 }}>
                {pass ? `Active — ${pass.plan} plan, renews ${new Date(pass.expires_at).toLocaleDateString()}` : "Not currently active"}
              </div>
              <ul style={{ fontSize: 14, color: "#4a5f54", lineHeight: 1.7, paddingLeft: 18 }}>
                <li>Cosmetics only — outfits, armies, clubhouse décor, emotes.</li>
                <li>Zero pay-to-win: nothing you can buy makes the game easier or changes ratings, hints, or progress. The system blocks it outright.</li>
                <li>Coins are earned by playing chess, never sold.</li>
              </ul>
            </div>
            <div style={{
              border: `2px solid ${C.gold}`, color: C.forest, padding: "14px 20px",
              fontFamily: "Georgia, serif", textAlign: "center", minWidth: 130,
            }}>
              <div style={{ fontSize: 12, letterSpacing: "0.14em" }}>COSMETICS</div>
              <div style={{ fontSize: 26, margin: "4px 0" }}>ONLY</div>
              <div style={{ fontSize: 12 }}>ZERO PAY-TO-WIN</div>
            </div>
          </div>
        </Panel>
      </div>
    </main>
  );
}

const td: React.CSSProperties = { padding: "10px 0", borderBottom: `1px solid ${C.sage}`, fontSize: 15 };
const tdR: React.CSSProperties = { padding: "10px 0", borderBottom: `1px solid ${C.sage}`, fontSize: 15, textAlign: "right", fontWeight: 700 };
