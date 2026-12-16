import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * D247: relay_kick calls the site only with work waiting, so the drain no longer runs every minute and the Sentry
 * cron monitor rides the heartbeat's liveness beat. These source checks keep the three places in step: the
 * migration's beat (minutes 0 and 30), the monitor's schedule, and the task that checks in.
 */
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

describe('relay kick gate (D247)', () => {
  const migration = read('supabase/migrations/20270102090000_relay_kick_gate.sql');
  const task = read('lib/relay/task.ts');
  const server = read('lib/observability/server.ts');

  it('beats at minutes 0 and 30, the schedule the monitor expects', () => {
    expect(migration).toContain('extract(minute from p_at)::integer % 30 = 0');
    expect(server).toMatch(
      /'relay-heartbeat': \{\s*schedule: \{ type: 'crontab', value: '\*\/30 \* \* \* \*' \}/,
    );
  });

  it('checks in from the heartbeat only, never from the drain', () => {
    expect(server).not.toContain("'relay-drain'");
    expect(task).not.toContain("checkIn('relay-drain'");
    const heartbeatBranch = task.slice(task.indexOf('} else {', task.indexOf("task === 'retention'")));
    expect(heartbeatBranch).toContain("checkIn('relay-heartbeat', 'in_progress')");
    expect(heartbeatBranch).toContain('await heartbeat(db)');
  });

  it('asks Postgres before every post, and runs reconcile_pending in Postgres', () => {
    const kick = migration.slice(migration.indexOf('create or replace function public.relay_kick'));
    expect(kick.indexOf('relay_has_work(p_task)')).toBeGreaterThan(-1);
    expect(kick.indexOf('relay_has_work(p_task)')).toBeLessThan(kick.indexOf('net.http_post'));
    expect(migration).toContain('$$select public.reconcile_pending()$$');
  });
});
