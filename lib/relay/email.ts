import 'server-only';

import type { Db } from '@/lib/db/types';
import {
  AGREEMENT_TEMPLATES,
  EMAIL_CALL_TIMEOUT_MS,
  EmailContextSchema,
  EmailRenderError,
  renderEmail,
  type EmailContext,
  type EmailAttachment,
  type EmailDriver,
  type FinishOutcome,
  type RenderedEmail,
  type SendResult,
} from '@/lib/email';
import { raiseAlert } from '@/lib/observability/alert';
import { log } from '@/lib/observability/log';
import { isRegion } from '@/lib/region';
import { downloadAgreement } from '@/lib/storage/agreements';

import { call } from './db';

/**
 * The relay's `email` task (spec 0011-13 AC-8, R-8, R-11, R-12): the mail lane, apart from the payment lane so a
 * burst of mail never delays a payment. Claims 10 rows at a time through `claim_email_outbox`, checks a 25 second
 * deadline before each claim, asks `email_context` whether each mail still makes sense, renders and sends it with
 * the outbox key as the Idempotency-Key, and ends it through `finish_email`. Sends are paced to 2 a second
 * (Resend's default limit); skips cost nothing. Logs carry only the outbox id, the template and the outcome
 * (AC-9): never an address, a subject or a body.
 *
 * R18: `email_context` answers `email_off` itself while a region's `emails_enabled` is off, so a mail that reaches
 * the `off` driver means the switch is on but the deployment has no driver. Each such mail still ends `email_off`
 * (it is never sent later), and the run raises `email_driver_off` once, tagged with the row's region. So S43 sets
 * the driver before the switch.
 */

export const EMAIL_CLAIM_LIMIT = 10;
export const EMAIL_DEADLINE_MS = 25_000;
export const EMAIL_SEND_INTERVAL_MS = 500;
// Security review 2026-11-19 (item 1): every claimed row must finish inside the route's 60 second maxDuration, even
// if each send waits its full 15 second timeout, so a claim takes no more rows than the time left allows.
export const EMAIL_RUN_BUDGET_MS = 50_000;
// Spec 0011-20 AC-8: an agreement mail first downloads its PDF (up to 5 seconds more), so a row may take 20 seconds;
// the claim size counts every row at that worst case.
export const AGREEMENT_DOWNLOAD_MS = 5_000;
const WORST_ROW_MS = EMAIL_CALL_TIMEOUT_MS + AGREEMENT_DOWNLOAD_MS + EMAIL_SEND_INTERVAL_MS;

/** How many rows one claim may take with `left` milliseconds of the run's budget remaining: 1 to 10. */
export function claimLimit(left: number): number {
  return Math.max(1, Math.min(EMAIL_CLAIM_LIMIT, Math.floor(left / WORST_ROW_MS)));
}
// finish_email stores a detail only in this shape (D192); the relay sends nothing else.
const SAFE_DETAIL = /^[a-z0-9_:]{1,100}$/;

type EmailRow = {
  id: string;
  idempotency_key: string;
  claim_token: string;
  attempts: number;
  region?: string;
};

export type EmailRunOptions = {
  db: Db;
  driver: EmailDriver;
  worker: string;
  origin: string;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  deadlineMs?: number;
};

export type EmailRunResult = { sent: number; skipped: number; failed: number; retried: number };

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The promise's value, or null once `ms` pass (or when it throws). */
async function withTimeout<T>(promise: Promise<T | null>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([promise.catch(() => null), limit]);
  } finally {
    clearTimeout(timer);
  }
}

async function finish(db: Db, row: EmailRow, outcome: FinishOutcome, detail?: string): Promise<void> {
  try {
    const done = await call<{ stale?: boolean }>(db, 'finish_email', {
      p_id: row.id,
      p_outcome: outcome,
      p_claim_token: row.claim_token,
      p_detail: detail ?? null,
    });
    if (done?.stale === true) log.info('email_stale_finish', { request_id: row.id });
  } catch {
    // The lease runs out and another run takes the row again; Resend's key keeps that from sending twice.
    log.error('email_finish_failed', { request_id: row.id });
  }
}

export async function runEmail(options: EmailRunOptions): Promise<EmailRunResult> {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  const start = now();
  const deadline = start + (options.deadlineMs ?? EMAIL_DEADLINE_MS);
  const budgetEnd = start + EMAIL_RUN_BUDGET_MS;
  const result: EmailRunResult = { sent: 0, skipped: 0, failed: 0, retried: 0 };
  let lastSend = Number.NEGATIVE_INFINITY;
  let driverOffAlerted = false;

  while (now() < deadline) {
    const rows = await call<EmailRow[]>(options.db, 'claim_email_outbox', {
      p_limit: claimLimit(budgetEnd - now()),
      p_worker: options.worker,
    });
    if (!Array.isArray(rows) || rows.length === 0) break;

    for (const row of rows) {
      let context: EmailContext;
      try {
        context = EmailContextSchema.parse(
          await call<unknown>(options.db, 'email_context', { p_outbox_id: row.id }),
        );
      } catch {
        // A refusal or a shape we do not know: retried on 07's schedule, failed and alerted after the sixth try.
        log.warn('email_context_failed', { request_id: row.id });
        await finish(options.db, row, 'retry', 'context_invalid');
        result.retried += 1;
        continue;
      }
      if (context.status === 'skip') {
        await finish(options.db, row, context.reason);
        log.info('email_finished', { request_id: row.id, code: context.reason });
        result.skipped += 1;
        continue;
      }
      if (options.driver.name === 'off') {
        if (!driverOffAlerted) {
          raiseAlert('email_driver_off', {
            recordId: 'email',
            ...(isRegion(row.region) ? { region: row.region } : {}),
          });
          driverOffAlerted = true;
        }
        await finish(options.db, row, 'email_off');
        log.info('email_finished', { request_id: row.id, code: `${context.template}:email_off` });
        result.skipped += 1;
        continue;
      }

      let rendered: RenderedEmail;
      try {
        rendered = renderEmail(context, options.origin);
      } catch (error) {
        const code = error instanceof EmailRenderError ? error.code : 'render_failed';
        await finish(
          options.db,
          row,
          'rejected',
          `render:${code}`.replace(/[^a-z0-9_:]/g, '_').slice(0, 100),
        );
        log.error('email_render_failed', { request_id: row.id, code: context.template });
        result.failed += 1;
        continue;
      }

      // Spec 0011-20 AC-8: the agreement PDF, read through lib/storage (the path comes from the row) and checked
      // against its hash; a read that fails now ends the row as retry.
      let attachments: EmailAttachment[] | undefined;
      if (AGREEMENT_TEMPLATES.includes(context.template)) {
        const agreementId = context.values.agreement_id;
        const file = agreementId
          ? await withTimeout(downloadAgreement(options.db, agreementId), AGREEMENT_DOWNLOAD_MS)
          : null;
        if (!file) {
          await finish(options.db, row, 'retry', 'attachment_unavailable');
          log.warn('agreement_attachment_failed', { request_id: row.id });
          result.retried += 1;
          continue;
        }
        attachments = [{ filename: `Hizmet-Sozlesmesi-${file.number}.pdf`, content: file.bytes }];
      }

      const wait = lastSend + EMAIL_SEND_INTERVAL_MS - now();
      if (wait > 0) await sleep(wait);
      lastSend = now();
      let sent: SendResult;
      try {
        sent = await options.driver.send({
          ...rendered,
          to: context.email,
          key: row.idempotency_key,
          template: context.template,
          locale: context.locale,
          ...(attachments ? { attachments } : {}),
        });
      } catch {
        sent = { outcome: 'retry', detail: 'driver_error' };
      }
      // R-11: only a code goes on (`http_422:validation_error`); anything else could quote the address.
      const detail = sent.detail !== undefined && SAFE_DETAIL.test(sent.detail) ? sent.detail : undefined;
      await finish(options.db, row, sent.outcome, detail);
      log.info('email_finished', { request_id: row.id, code: `${context.template}:${sent.outcome}` });
      if (sent.outcome === 'sent' || sent.outcome === 'already_sent') result.sent += 1;
      else if (sent.outcome === 'retry') result.retried += 1;
      else if (sent.outcome === 'rejected') result.failed += 1;
      else result.skipped += 1;
    }
  }
  return result;
}
