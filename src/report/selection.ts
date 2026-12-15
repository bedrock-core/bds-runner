import { parseReport, summarise, type Summary } from './parse.ts';

/** Aggregate separate native invocations without losing earlier verdicts at the next run anchor. */
export function summariseSelection(transcript: string, fragments: readonly string[], requested: readonly string[]): Summary {
  const full = parseReport(transcript);
  const parts = fragments.map((fragment, index) => {
    const report = parseReport(fragment);
    const requestedId = requested[index].toLowerCase();
    const matches = (id: string): boolean => id.toLowerCase() === requestedId;

    // An earlier invocation can still print a verdict after its idle timeout.
    return {
      ...report,
      loaded: report.loaded.filter(matches),
      passed: report.passed.filter(matches),
      failed: report.failed.filter(failure => matches(failure.id)),
    };
  });
  const summary = summarise({ ...full, tag: null, expected: parts.every(part => part.expected !== null) ? parts.reduce((sum, part) => sum + (part.expected ?? 0), 0) : null,
    batches: parts.flatMap(part => part.batches), loaded: [...new Set(parts.flatMap(part => part.loaded))],
    passed: [...new Set(parts.flatMap(part => part.passed))], failed: parts.flatMap(part => part.failed), noTestsForTag: parts.find(part => part.noTestsForTag !== null)?.noTestsForTag ?? null });
  const observed = new Set(summary.verdicts.map(verdict => verdict.id.toLowerCase()));

  for (const id of requested) {
    if (!observed.has(id.toLowerCase())) {
      summary.verdicts.push({ id, outcome: 'absent', error: 'The requested GameTest produced no native verdict.' });
      summary.absent++; summary.total++;
      summary.infraError ||= 'One or more requested GameTests produced no native verdict.';
    }
  }

  return summary;
}
