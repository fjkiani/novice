-- 003_phase2_ui.sql — Phase 2 equip state + category exclusivity.
-- Equip = equipped_at timestamp on player_inventory (no new table). A child can
-- equip AT MOST ONE item per cosmetic category; enforced by a DEFERRABLE
-- CONSTRAINT TRIGGER so the equip endpoint's clear-then-set runs atomically.
BEGIN;

ALTER TABLE player_inventory ADD COLUMN IF NOT EXISTS equipped_at TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION enforce_one_equipped_per_category() RETURNS trigger AS $$
BEGIN
  -- corrective UPDATEs issued from inside trigger context are allowed through
  IF pg_trigger_depth() > 1 THEN
    RETURN NULL;
  END IF;
  IF EXISTS (
    SELECT 1
    FROM player_inventory p1
    JOIN player_inventory p2 ON p1.child_id = p2.child_id AND p1.holding_id < p2.holding_id
    JOIN inventory_items i1 ON i1.item_id = p1.item_id
    JOIN inventory_items i2 ON i2.item_id = p2.item_id
    WHERE p1.equipped_at IS NOT NULL
      AND p2.equipped_at IS NOT NULL
      AND i1.category = i2.category
  ) THEN
    RAISE EXCEPTION 'category-exclusive equip violated: two items of one category equipped';
  END IF;
  RETURN NULL;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS player_inventory_one_equipped ON player_inventory;
CREATE CONSTRAINT TRIGGER player_inventory_one_equipped
  AFTER INSERT OR UPDATE OF equipped_at ON player_inventory
  DEFERRABLE INITIALLY IMMEDIATE
  FOR EACH ROW
  EXECUTE FUNCTION enforce_one_equipped_per_category();

COMMIT;

-- Phase 2 catalog additions (idempotent): crown + neon skin so the live 3D
-- equip render path has real items (asset_uri points at procedural in-code
-- renderers, not external files).
INSERT INTO inventory_items (item_key, display_name, category, rarity, asset_uri, price_coins, metadata)
VALUES
  ('avatar_golden_crown', 'Golden Crown', 'avatar_item', 'legendary', 'procedural://avatar/golden_crown', 250, '{"render":"crown"}'::jsonb),
  ('skin_neon_army', 'Neon Army Skin', 'skin', 'rare', 'procedural://avatar/neon_army', 300, '{"render":"skin_color","color":"#39FF14"}'::jsonb)
ON CONFLICT (item_key) DO NOTHING;
