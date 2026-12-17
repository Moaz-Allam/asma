import { readFileSync } from 'node:fs';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Db } from '@/lib/db/types';

const mocks = vi.hoisted(() => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/observability/log', () => ({ log: mocks.log }));

const { runRetention } = await import('@/lib/relay/retention');

type Answers = Record<string, unknown | ((args: Record<string, unknown>) => unknown)>;

function fakeDb(answers: Answers) {
  const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
    const answer = answers[fn];
    const data =
      typeof answer === 'function' ? (answer as (a: Record<string, unknown>) => unknown)(args) : answer;
    return { data: data ?? null, error: null };
  });
  return { db: { rpc } as unknown as Db, rpc };
}

const CANDIDATES = {
  signups: ['u-old', 'u-onboarded-meanwhile', 'u-auth-fails'],
  documents: [
    { id: 'd1', bucket: 'provider-documents', path: 'p1/id.pdf' },
    { id: 'd2', bucket: 'provider-photos', path: 'p1/photo.jpg' },
    { id: 'd3', bucket: null, path: 'p2/gone.pdf' },
    { id: 'd4', bucket: 'service-agreements', path: 'never.pdf' },
  ],
  photos: [{ id: 'ph1', path: 'r1/a.jpg' }],
  orphans: ['r9/stray.jpg', 'r9/stray2.jpg'],
};

describe('the retention task (spec 0011-21 AC-6)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('removes users and objects through their doors, then forgets only through the database', async () => {
    const { db, rpc } = fakeDb({
      retention_candidates: CANDIDATES,
      retention_signup_due: (args: Record<string, unknown>) => args.p_user !== 'u-onboarded-meanwhile',
      retention_forget: { documents: 3, photos: 1 },
    });
    const deleteUser = vi.fn(async (_db: Db, id: string) => id !== 'u-auth-fails');
    const remove = vi.fn(async (_db: Db, _bucket: string, paths: readonly string[]) => ({
      removed: paths.length,
      failed: 0,
    }));

    const counts = await runRetention(db, { deleteUser, remove });

    expect(rpc).toHaveBeenCalledWith('retention_candidates', { p_limit: 200 });
    // Each sign up is checked again right before its delete; one onboarded in the meantime is kept.
    expect(deleteUser.mock.calls.map((call) => call[1])).toEqual(['u-old', 'u-auth-fails']);
    // Files go to the bucket Storage recorded; a row with no object is only forgotten; never the agreements bucket.
    expect(remove.mock.calls.map((call) => [call[1], call[2]])).toEqual([
      ['provider-documents', ['p1/id.pdf']],
      ['provider-photos', ['p1/photo.jpg']],
      ['report-photos', ['r1/a.jpg']],
      ['report-photos', ['r9/stray.jpg', 'r9/stray2.jpg']],
    ]);
    expect(rpc).toHaveBeenCalledWith('retention_forget', {
      p_documents: ['d1', 'd2', 'd3', 'd4'],
      p_photos: ['ph1'],
    });
    expect(counts).toEqual({ signups: 1, files: 3, photos: 1, orphans: 2, factors: 0, failed: 1 });
  });

  it('logs counts only, never an id or a path', async () => {
    const { db } = fakeDb({
      retention_candidates: CANDIDATES,
      retention_signup_due: true,
      retention_forget: { documents: 0, photos: 0 },
    });
    await runRetention(db, {
      deleteUser: async () => true,
      remove: async (_db, _bucket, paths) => ({ removed: 0, failed: paths.length }),
    });
    expect(mocks.log.info).toHaveBeenCalledTimes(1);
    const [event, ids] = mocks.log.info.mock.calls[0] ?? [];
    expect(event).toBe('retention_done');
    expect(ids).toEqual({ code: 'signups:3:files:0:photos:0:orphans:0:factors:0:failed:5' });
    expect(JSON.stringify(mocks.log.info.mock.calls)).not.toMatch(/u-old|p1\/|r9\/|d1/);
  });

  it('does nothing harmful when nothing is due', async () => {
    const { db, rpc } = fakeDb({
      retention_candidates: { signups: [], documents: [], photos: [], orphans: [] },
      retention_forget: { documents: 0, photos: 0 },
    });
    const deleteUser = vi.fn();
    const remove = vi.fn(async () => ({ removed: 0, failed: 0 }));
    const counts = await runRetention(db, { deleteUser, remove });
    expect(deleteUser).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalledWith('retention_signup_due', expect.anything());
    expect(counts).toEqual({ signups: 0, files: 0, photos: 0, orphans: 0, factors: 0, failed: 0 });
  });

  it('is wired as a relay task, scheduled daily, and kicked by name', () => {
    const task = readFileSync('lib/relay/task.ts', 'utf8');
    expect(task).toContain("task === 'retention'");
    const sql = readFileSync('supabase/migrations/20270101090000_retention_jobs.sql', 'utf8');
    expect(sql).toContain("cron.schedule('relay-retention', '41 3 * * *'");
    expect(sql).toContain("'email', 'retention')");
  });
});

describe('the retention doors stay narrow', () => {
  it('the storage remover never names the agreements bucket', () => {
    const source = readFileSync('lib/storage/retention.ts', 'utf8');
    expect(source).not.toMatch(/AGREEMENTS_BUCKET|service-agreements/);
  });

  it('the Auth door takes the relay handle and never imports the service role', () => {
    const source = readFileSync('lib/auth/admin-users.ts', 'utf8');
    expect(source).not.toContain('lib/db/admin');
    expect(source).toContain('auth.admin.deleteUser');
  });
});
