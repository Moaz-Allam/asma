// Pure helpers for scripts/load.mjs (spec 0011-21 AC-5), kept apart so unit tests can import them without a network.

/** Hosts the load script refuses: production takes no synthetic traffic, ever. */
export const PRODUCTION_HOSTS = ['aldebyani.vercel.app', 'aldebyanigroup.com', 'www.aldebyanigroup.com'];

export const PRODUCTION_SUPABASE_REFS = ['lrejqpcgsugjiijuakoq'];

/** Throws when either URL points at production. */
export function refuseProduction(baseUrl, supabaseUrl) {
  const base = new URL(baseUrl);
  const supabase = new URL(supabaseUrl);
  if (PRODUCTION_HOSTS.includes(base.hostname.toLowerCase())) {
    throw new Error(`refused: ${base.hostname} is production; the load check runs on staging only (S34)`);
  }
  if (PRODUCTION_SUPABASE_REFS.some((ref) => supabase.hostname.toLowerCase().startsWith(`${ref}.`))) {
    throw new Error(
      'refused: that Supabase project is production; the load check runs on staging only (S34)',
    );
  }
}

/** Nearest rank percentile of a list of milliseconds; 0 for an empty list. */
export function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil((p / 100) * sorted.length)));
  return sorted[rank - 1];
}

/** One sample per call: its operation, whether it is a page or an action, its time and its HTTP status. */
export function summarize(samples, budgetMs = 1000) {
  const byOp = new Map();
  for (const sample of samples) {
    const entry = byOp.get(sample.op) ?? {
      op: sample.op,
      kind: sample.kind,
      ms: [],
      s2: 0,
      s4: 0,
      s5: 0,
      net: 0,
    };
    entry.ms.push(sample.ms);
    if (sample.status === 0) entry.net += 1;
    else if (sample.status >= 500) entry.s5 += 1;
    else if (sample.status >= 400) entry.s4 += 1;
    else entry.s2 += 1;
    byOp.set(sample.op, entry);
  }
  const rows = [...byOp.values()]
    .map((entry) => ({
      op: entry.op,
      kind: entry.kind,
      count: entry.ms.length,
      p50: percentile(entry.ms, 50),
      p95: percentile(entry.ms, 95),
      max: Math.max(...entry.ms),
      ok: entry.s2,
      client: entry.s4,
      server: entry.s5,
      network: entry.net,
    }))
    .sort((a, b) => a.op.localeCompare(b.op));
  const failures = [];
  for (const row of rows) {
    if (row.p95 >= budgetMs) failures.push(`${row.op}: p95 ${row.p95} ms is not under ${budgetMs} ms`);
    if (row.server > 0) failures.push(`${row.op}: ${row.server} server errors (5xx)`);
    if (row.network > 0) failures.push(`${row.op}: ${row.network} calls got no answer`);
  }
  return { rows, failures, pass: failures.length === 0 };
}

/** The results as Markdown, for docs/reviews/<date>-load.md. Holds no id, phone or token. */
export function toMarkdown(result, meta) {
  const lines = [
    `# Load check ${meta.date}`,
    '',
    `Spec 0011-21 AC-5. Target \`${meta.host}\`, ${meta.vus} virtual users for ${meta.minutes} minutes, fake PSP.`,
    `Verdict: **${result.pass ? 'pass' : 'fail'}** (p95 under ${meta.budgetMs} ms for every page and action, no 5xx).`,
    '',
    '| Operation | Kind | Calls | p50 ms | p95 ms | Max ms | 2xx/3xx | 4xx | 5xx | No answer |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...result.rows.map(
      (row) =>
        `| ${row.op} | ${row.kind} | ${row.count} | ${row.p50} | ${row.p95} | ${row.max} | ${row.ok} | ${row.client} | ${row.server} | ${row.network} |`,
    ),
    '',
  ];
  if (result.failures.length > 0) lines.push('## Failures', '', ...result.failures.map((f) => `- ${f}`), '');
  return lines.join('\n');
}

/** The session cookie @supabase/ssr reads, for page requests as a signed in user. */
export function sessionCookie(supabaseUrl, session) {
  const ref = new URL(supabaseUrl).hostname.split('.')[0];
  const value = `base64-${Buffer.from(JSON.stringify(session), 'utf8').toString('base64url')}`;
  return `sb-${ref}-auth-token=${value}`;
}
