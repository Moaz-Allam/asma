'use server';

import { z } from 'zod';

import { fail, guardedAction } from '@/lib/auth/action';
import { confirmEnrolment, startEnrolment, TOTP_CODE, verifySecondStep } from '@/lib/auth/mfa';
import { raiseAlert } from '@/lib/observability/alert';

/**
 * The admin's second step (spec 0011-21 AC-1, D240). These three are the only admin actions open before the second
 * step (`admin_first_step`): they enrol an authenticator app or check its code. Every other admin action names
 * `admin`, which asks for `aal2`, and every admin function in Postgres asks `is_admin()`, which does too.
 */

const Code = z.string().regex(TOTP_CODE);

const StartInput = z.object({}).strict();
const ConfirmInput = z.object({ factorId: z.string().uuid(), code: Code }).strict();
const VerifyInput = z.object({ code: Code }).strict();

/** Starts an enrolment, or refuses when an app is already verified (a second app is a runbook step). */
export const startEnrolmentAction = guardedAction(
  { name: 'startAdminEnrolment', access: 'admin_first_step', schema: StartInput },
  async (_input, user) => {
    if (user.secondStep !== 'enrol') return fail('already_enrolled');
    return startEnrolment();
  },
);

/** The first code from the new app: the factor is verified and this session is `aal2`. */
export const confirmEnrolmentAction = guardedAction(
  { name: 'confirmAdminEnrolment', access: 'admin_first_step', schema: ConfirmInput },
  async (input, user) => {
    if (user.secondStep !== 'enrol') return fail('already_enrolled');
    const result = await confirmEnrolment(input.factorId, input.code);
    if (result !== 'ok') return fail(result);
    // The first app wins, so the owner hears of every enrolment (security review: a first factor in the wrong hands).
    raiseAlert('admin_factor_enrolled', { recordId: user.id });
    return { done: true as const };
  },
);

/** The second step of a sign in. */
export const verifySecondStepAction = guardedAction(
  { name: 'verifyAdminSecondStep', access: 'admin_first_step', schema: VerifyInput },
  async (input, user) => {
    if (user.secondStep === 'enrol') return fail('no_factor');
    const result = await verifySecondStep(input.code);
    if (result !== 'ok') return fail(result);
    return { done: true as const };
  },
);
