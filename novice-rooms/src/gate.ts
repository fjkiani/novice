/**
 * gate.ts — Postgres-backed parent-gating queries used by ChessHouseRoom.
 *
 * Authorization source of truth: parent_whitelist_approvals (db/sql/001_novice_3d_world.sql).
 * A child peer is approved for a pod when at least one APPROVED row exists
 * where an owning pod child (approverChildIds) whitelisted that peer:
 *   - scope 'direct_friend'  → whitelisted_child_id = peer
 *   - scope 'crew'           → peer is a child member of whitelisted_crew_id
 * Coach ghosts join via scope 'coach' (whitelisted_guardian_coach_id).
 */
import { Pool } from "pg";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(s: string): boolean {
  return UUID_RE.test(s);
}

let gatePoolSingleton: Pool | undefined;

export function makeGatePool(): Pool {
  // PROCESS-LIFETIME shared pool: rooms come and go, but ending a pool while
  // an in-flight revoke-poll query runs causes an unhandled rejection that
  // kills the worker. One pool lives for the whole server instead.
  gatePoolSingleton ??= new Pool({
    connectionString:
      process.env.DATABASE_URL ??
      "postgresql://postgres@/novice_slice?host=/workspace/pgtmp&port=5433",
    max: 4,
  });
  return gatePoolSingleton;
}

export interface GateVerdict {
  /** peer row exists in child_profiles */
  exists: boolean;
  /** an APPROVED whitelist row covers this peer for this pod */
  approved: boolean;
  /** approval came via scope 'coach' (vetted coach ghost) */
  isCoach: boolean;
}

export async function isPeerApprovedForPod(
  pool: Pool,
  childId: string,
  approverChildIds: string[],
  coachGuardianId?: string
): Promise<GateVerdict> {
  if (!isUuid(childId) || approverChildIds.length === 0) {
    return { exists: false, approved: false, isCoach: false };
  }
  const approvers = approverChildIds.filter(isUuid);
  if (approvers.length === 0) {
    return { exists: false, approved: false, isCoach: false };
  }

  // Child/friend/crew-scope approval + child existence, and (optionally) coach
  // scope, computed in ONE round trip. No client-supplied approval is trusted.
  const sql = `
    SELECT
      EXISTS (SELECT 1 FROM child_profiles cp WHERE cp.child_id = $1::uuid) AS exists_,
      EXISTS (
        SELECT 1
        FROM parent_whitelist_approvals pwa
        WHERE pwa.status = 'approved'
          AND pwa.approving_child_id = ANY($2::uuid[])
          AND (
               (pwa.scope = 'direct_friend' AND pwa.whitelisted_child_id = $1::uuid)
            OR (pwa.scope = 'crew' AND pwa.whitelisted_crew_id IN (
                 SELECT cm.crew_id
                 FROM crew_memberships cm
                 WHERE cm.child_id = $1::uuid AND cm.member_type = 'child'))
          )
      ) AS approved_,
      COALESCE(
        $3::uuid IS NOT NULL AND EXISTS (
          SELECT 1
          FROM parent_whitelist_approvals pwa
          WHERE pwa.status = 'approved'
            AND pwa.scope = 'coach'
            AND pwa.whitelisted_guardian_coach_id = $3::uuid
            AND pwa.approving_child_id = ANY($2::uuid[])
        ), false) AS coach_
  `;
  const { rows } = await pool.query(sql, [childId, approvers, coachGuardianId ?? null]);
  const row = rows[0] ?? {};
  return {
    exists: row.exists_ === true,
    approved: row.approved_ === true,
    isCoach: row.coach_ === true,
  };
}

/** true when the child holds a non-revoked, unexpired livekit_voice_grants row. */
export async function hasActiveVoiceGrant(pool: Pool, childId: string): Promise<boolean> {
  if (!isUuid(childId)) return false;
  const { rows } = await pool.query(
    `SELECT EXISTS (
       SELECT 1 FROM livekit_voice_grants
       WHERE child_id = $1::uuid
         AND revoked_at IS NULL
         AND expires_at > now()
     ) AS granted`,
    [childId]
  );
  return rows[0]?.granted === true;
}
