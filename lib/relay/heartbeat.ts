import 'server-only';

import type { Db } from '@/lib/db/types';
import { raiseAlert } from '@/lib/observability/alert';
import { isRegion } from '@/lib/region';

import { agreementGaveUp, alertAgreementGaps } from './agreement';
import { call } from './db';

/**
 * `heartbeat`, every 5 minutes (spec 0011-08 AC-13, R-12): alert `relay_stalled` when the oldest due row has
 * waited more than 5 minutes, and each row that ran out of tries once (`outbox_health` stamps it). A refund row
 * is marked failed first and alerts `refund_failed`, which also covers a refund `claim_outbox` failed with
 * `lease_expired`. An agreement render whose lease ran out is marked failed and alerts `agreement_render_failed` unless
 * its file exists, and every pick unlocked without an agreement alerts `agreement_missing` (spec 0011-20 AC-5, AC-7).
 * `jobs_health` then names stuck auto closes and expiries per region and disabled money triggers (R16, R17, R13).
 */

export const STALLED_AFTER_SECONDS = 5 * 60;

type Health = {
  oldest_due_seconds: number;
  failed: { id: string; kind: string; region: string; payload: Record<string, unknown> }[];
  /** D249: failed refund rows superseded by an admin retry; `outbox_health` left their refund alone. */
  stale_refund_rows?: string[];
};

export async function heartbeat(db: Db): Promise<{ stalled: boolean; failed: number }> {
  const health = await call<Health>(db, 'outbox_health');
  const stalled = health.oldest_due_seconds > STALLED_AFTER_SECONDS;
  if (stalled) raiseAlert('relay_stalled', { recordId: 'outbox' });
  for (const row of health.failed) {
    const region = isRegion(row.region) ? row.region : undefined;
    const refundId = row.payload.fee_refund_id;
    if (row.kind === 'refund.request' && typeof refundId === 'string') {
      // An older row of a refund admin retried: nothing to page about.
      if (health.stale_refund_rows?.includes(row.id)) continue;
      try {
        // D249: only the refund's current relay row may fail it; an older failed row is a no op.
        await call(db, 'mark_refund_failed', { p_fee_refund_id: refundId, p_outbox_id: row.id });
      } catch {
        // Alerted below either way.
      }
      raiseAlert('refund_failed', { recordId: refundId, region });
    } else if (row.kind === 'agreement.render') {
      try {
        await agreementGaveUp(db, row);
      } catch {
        raiseAlert('outbox_failed', { recordId: row.id, region });
      }
    } else {
      raiseAlert('outbox_failed', { recordId: row.id, region });
    }
  }
  try {
    await alertAgreementGaps(db);
  } catch {
    // A refusal here must not hide the outbox health above; the next beat asks again.
  }
  try {
    alertJobs(await call<JobsHealth>(db, 'jobs_health'));
  } catch {
    // Security review CD-2: a broken check must not look like a healthy one. The outbox alerts above already went out.
    raiseAlert('jobs_health_failed', { recordId: 'jobs_health', cause: 'error' });
  }
  return { stalled, failed: health.failed.length };
}

type JobsHealth = {
  auto_close_stuck: Record<string, number>;
  expiry_stuck: Record<string, number>;
  disabled_money_triggers: string[];
};

/**
 * R16 S11-3, R17 S12-3, R13 S10: the cron jobs catch a failing row and try it again next run, so a row that always
 * fails is seen here by the state it leaves behind; a money table's trigger switched off is seen by name.
 */
export function alertJobs(jobs: JobsHealth): void {
  for (const [reason, counts] of [
    ['auto_close_stuck', jobs.auto_close_stuck],
    ['expiry_stuck', jobs.expiry_stuck],
  ] as const) {
    for (const [region, count] of Object.entries(counts ?? {})) {
      if (count > 0) {
        raiseAlert(reason, { recordId: region, region: isRegion(region) ? region : undefined });
      }
    }
  }
  for (const trigger of jobs.disabled_money_triggers ?? []) {
    raiseAlert('money_trigger_disabled', { recordId: trigger });
  }
}
