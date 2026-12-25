"use client";
/**
 * /locker — THE LOCKER / cosmetic shop. Live inventory_items catalog, live
 * coin_ledger balance, one-click purchase through POST /api/store/purchase
 * (BFF), clear insufficient-funds feedback, category-exclusive equip state.
 */
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ItemArt } from "@/components/ItemArt";

const RARITY_FRAME: Record<string, { border: string; glow: string; label: string; chip: string }> = {
  legendary: { border: "#f4c542", glow: "0 0 18px rgba(244,197,66,0.45)", label: "LEGENDARY", chip: "#f4c542" },
  rare: { border: "#3be8ff", glow: "0 0 14px rgba(59,232,255,0.35)", label: "RARE", chip: "#3be8ff" },
  common: { border: "#5b6578", glow: "none", label: "COMMON", chip: "#9aa3ad" },
};

interface Item {
  item_key: string;
  display_name: string;
  category: string;
  rarity: string;
  price_coins: number;
  asset_uri: string;
}
interface InvItem extends Item {
  equipped: boolean;
}
interface Summary {
  coin_balance: number;
  inventory: InvItem[];
  novice_pass: { plan: string; status: string; expires_at: string } | null;
}

const CATEGORY_LABEL: Record<string, string> = {
  skin: "Avatar Skin", army_set: "Chess Army", clubhouse_upgrade: "Clubhouse",
  emote: "Emote", avatar_item: "Avatar Wear",
};

export default function LockerPage() {
  const router = useRouter();
  const [childId, setChildId] = useState("");
  const [name, setName] = useState("novice");
  const [items, setItems] = useState<Item[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [msg, setMsg] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);

  const refresh = useCallback(async () => {
    if (!childId) return;
    const [cat, s] = await Promise.all([
      fetch("/api/store/items").then((r) => r.json()) as Promise<{ items: Item[] }>,
      fetch(`/api/player/summary?child_id=${encodeURIComponent(childId)}`).then((r) => r.json()) as Promise<Summary>,
    ]);
    setItems(cat.items);
    setSummary(s);
  }, [childId]);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setChildId(q.get("childId") ?? "");
    setName(q.get("name") ?? "novice");
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  const buy = async (item: Item) => {
    setMsg(null);
    const res = await fetch("/api/store/purchase", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ child_id: childId, item_key: item.item_key }),
    });
    const body = (await res.json()) as { error?: string; balance_after?: number; coins_spent?: number };
    if (!res.ok) {
      setMsg({ kind: "bad", text:
        res.status === 402
          ? `Not enough coins — ${item.display_name} costs ${item.price_coins}, you have ${summary?.coin_balance ?? 0}. Earn more at the boss tables!`
          : body.error ?? `purchase rejected (${res.status})`
      });
      return;
    }
    setMsg({ kind: "ok", text: `Purchased ${item.display_name} — −${body.coins_spent} coins (balance ${body.balance_after}).` });
    await refresh();
  };

  const equip = async (item: InvItem) => {
    setMsg(null);
    const res = await fetch("/api/store/equip", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ child_id: childId, item_key: item.item_key }),
    });
    const body = (await res.json()) as { error?: string; equipped_item_key?: string };
    if (!res.ok) {
      setMsg({ kind: "bad", text: body.error ?? `equip rejected (${res.status})` });
      return;
    }
    setMsg({ kind: "ok", text: `Equipped ${item.display_name} — see it live on your avatar in the park.` });
    await refresh();
  };

  const owned = new Map((summary?.inventory ?? []).map((i) => [i.item_key, i]));
  const balance = summary?.coin_balance ?? 0;

  return (
    <main style={{ minHeight: "100vh", background: "radial-gradient(ellipse at top, #2a2140 0%, #12141c 60%)", color: "#f4f6f8", padding: "24px 20px", fontFamily: "'Liberation Sans', sans-serif" }}>
      <style>{`
        @keyframes lockerShimmer { 0% { transform: translateX(-120%) skewX(-20deg); } 60%,100% { transform: translateX(260%) skewX(-20deg); } }
        .rarity-legendary::after { content: ""; position: absolute; top: 0; left: 0; width: 40%; height: 100%;
          background: linear-gradient(90deg, transparent, rgba(255,230,140,0.22), transparent);
          animation: lockerShimmer 3.2s ease-in-out infinite; pointer-events: none; }
      `}</style>
      <div style={{ maxWidth: 1060, margin: "0 auto" }}>
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
          <div>
            <h1 style={{ fontSize: 30, margin: 0, color: "#E9ED4C", letterSpacing: "0.04em" }}>THE LOCKER</h1>
            <p style={{ margin: "4px 0 0", color: "#9aa3ad", fontSize: 13 }}>
              Cosmetics only. Coins are earned by playing, never bought.
            </p>
          </div>
          <div style={{ display: "flex", gap: 14, alignItems: "center" }}>
            <div data-testid="coin-balance" style={{ background: "#1e2230", border: "2px solid #f4cb77", color: "#f4cb77", padding: "8px 16px", fontWeight: 700, fontSize: 20 }}>
              ◉ {balance}
            </div>
            <button onClick={() => router.push(`/house?childId=${encodeURIComponent(childId)}&name=${encodeURIComponent(name)}`)}
              style={{ background: "#75A025", border: "none", color: "#fff", padding: "10px 18px", fontWeight: 700, cursor: "pointer" }}>
              ← Back to Park
            </button>
          </div>
        </header>

        {msg && (
          <div data-testid="locker-msg" style={{
            padding: "12px 16px", marginBottom: 16, fontWeight: 600,
            background: msg.kind === "ok" ? "#173a25" : "#3a1717",
            border: `1px solid ${msg.kind === "ok" ? "#75A025" : "#e05252"}`,
            color: msg.kind === "ok" ? "#c9f0a8" : "#ffc2c2",
          }}>
            {msg.text}
          </div>
        )}

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))", gap: 16 }}>
          {items.map((item) => {
            const own = owned.get(item.item_key);
            const afford = balance >= item.price_coins;
            return (
              <div key={item.item_key} data-testid={`item-${item.item_key}`}
                className={item.rarity === "legendary" ? "rarity-legendary" : undefined}
                style={{
                position: "relative", overflow: "hidden", borderRadius: 14,
                background: "linear-gradient(180deg,#1c2130,#141823)",
                border: `2px solid ${own?.equipped ? "#E9ED4C" : (RARITY_FRAME[item.rarity] ?? RARITY_FRAME.common!).border}`,
                boxShadow: (RARITY_FRAME[item.rarity] ?? RARITY_FRAME.common!).glow,
                padding: 14, display: "flex", flexDirection: "column", gap: 8,
              }}>
                <div style={{ position: "relative" }}>
                  <ItemArt itemKey={item.item_key} category={item.category} rarity={item.rarity} />
                  <span style={{
                    position: "absolute", top: 6, left: 6, fontSize: 10, fontWeight: 700, letterSpacing: "0.1em",
                    color: "#12141c", background: (RARITY_FRAME[item.rarity] ?? RARITY_FRAME.common!).chip, padding: "3px 7px", borderRadius: 999,
                  }}>{(RARITY_FRAME[item.rarity] ?? RARITY_FRAME.common!).label}</span>
                </div>
                <div style={{ fontWeight: 700, fontSize: 16 }}>{item.display_name}</div>
                <div style={{ fontSize: 12, color: "#9aa3ad" }}>
                  {CATEGORY_LABEL[item.category] ?? item.category}
                </div>
                <div style={{ color: "#f4cb77", fontWeight: 700 }}>◉ {item.price_coins}</div>
                {own ? (
                  own.equipped ? (
                    <div style={{ background: "#f4cb77", color: "#12141c", textAlign: "center", padding: "8px 0", fontWeight: 700 }} data-testid="equipped-badge">
                      EQUIPPED
                    </div>
                  ) : (
                    <button data-testid={`equip-${item.item_key}`} onClick={() => equip(own)}
                      style={{ background: "#0279EE", color: "#fff", border: "none", padding: "9px 0", fontWeight: 700, cursor: "pointer" }}>
                      EQUIP
                    </button>
                  )
                ) : (
                  <button data-testid={`buy-${item.item_key}`} onClick={() => buy(item)} disabled={!afford}
                    style={{
                      background: afford ? "#75A025" : "#333a2e", color: afford ? "#fff" : "#7c8570",
                      border: "none", padding: "9px 0", fontWeight: 700, cursor: afford ? "pointer" : "not-allowed",
                    }}>
                    {afford ? "BUY" : "TOO EXPENSIVE"}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </main>
  );
}
