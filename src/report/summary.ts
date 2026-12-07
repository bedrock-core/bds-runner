import type { Summary } from './parse.ts';

export interface FormatOptions {
  summary: Summary;
  durationMs: number;
  bdsVersion: string;

  /** Server output, so a failure can be shown with the lines around it. */
  transcript?: string;

  /** Ids expected to fail. Reported as `known` rather than as regressions. */
  knownFailures?: string[];
}

/** Shows the console lines around a failing test; the pack's own logging usually says what led to it. */
function contextFor(transcript: string, id: string, radius = 6): string[] {
  const lines = transcript.split(/\r?\n/);
  const at = lines.findIndex(line => line.includes(id) && /onTestFailed/.test(line));

  if (at < 0) { return []; }

  return lines
    .slice(Math.max(0, at - radius), at + 2)
    .filter(line => line.trim() !== '');
}

export function formatSummary(options: FormatOptions): string {
  const { summary, durationMs, bdsVersion, transcript = '', knownFailures = [] } = options;
  const out: string[] = [];
  const seconds = (durationMs / 1000).toFixed(1);

  const failures = summary.verdicts.filter(v => v.outcome === 'fail' || v.outcome === 'absent');
  const regressions = failures.filter(v => !knownFailures.includes(v.id));

  for (const verdict of failures) {
    const known = knownFailures.includes(verdict.id) ? ' (known)' : '';

    out.push(`  ${verdict.outcome === 'fail' ? '✗' : '?'} ${verdict.id}${known}`);

    if (verdict.error) { out.push(`      ${verdict.error}`); }

    for (const line of contextFor(transcript, verdict.id)) {
      out.push(`      ${line}`);
    }

    out.push('');
  }

  const parts = [
    `${summary.passed} passed`,
    `${summary.failed} failed`,
  ];

  if (summary.absent > 0) { parts.push(`${summary.absent} absent`); }

  const headline = regressions.length === 0 && !summary.infraError ? '✓' : '✗';

  out.push(
    `${headline} ${parts.join(', ')}`
    + `   (${summary.tag ?? 'no tag'}, BDS ${bdsVersion}, ${seconds}s)`,
  );

  if (knownFailures.length > 0 && failures.length > 0) {
    const knownHit = failures.filter(v => knownFailures.includes(v.id)).length;

    out.push(`  ${knownHit} of ${failures.length} failure(s) are known and expected`);
  }

  // Shown whether or not they fail the run: an exception no test could see is worth reading even
  // when the caller has opted out of failing on it.
  if (summary.scriptErrors.length > 0) {
    out.push('');
    out.push(`  ${summary.scriptErrors.length} uncaught script error(s), seen by no test:`);

    for (const error of summary.scriptErrors) { out.push(`      ${error}`); }
  }

  if (summary.infraError) {
    out.push('');
    out.push(`  infrastructure: ${summary.infraError}`);
  }

  return out.join('\n');
}
