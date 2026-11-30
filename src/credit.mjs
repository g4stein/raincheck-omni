function validateInterval(start, end) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
      start < 0 || start >= end) {
    throw new RangeError('Expected a nonempty interval in integer Unix seconds');
  }
}

function merge(intervals) {
  const merged = [];
  for (const [start, end] of intervals.sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

// Recompute from original plan terms and authenticated downtime intervals.
export function creditedExpiry(plan, witnesses, observations) {
  validateInterval(plan.start, plan.paidThrough);
  if (typeof plan.network !== 'string' || !plan.network) {
    throw new TypeError('A network ID is required');
  }
  if (witnesses.length !== 2 || new Set(witnesses).size !== 2 ||
      witnesses.some(id => typeof id !== 'string' || !id)) {
    throw new TypeError('Two distinct enrolled witness IDs are required');
  }

  const intervals = new Map(witnesses.map(id => [id, []]));
  for (const report of observations) {
    const history = intervals.get(report.witness);
    if (!history || report.network !== plan.network) continue;
    validateInterval(report.start, report.end);
    const start = Math.max(report.start, plan.start);
    const end = Math.min(report.end, plan.paidThrough);
    if (start < end) history.push([start, end]);
  }

  const [left, right] = [...intervals.values()].map(merge);
  let i = 0, j = 0, credit = 0;
  while (i < left.length && j < right.length) {
    const [a, b] = left[i];
    const [c, d] = right[j];
    credit += Math.max(0, Math.min(b, d) - Math.max(a, c));
    if (b <= d) i++;
    if (d <= b) j++;
  }
  const expiry = plan.paidThrough + credit;
  if (!Number.isSafeInteger(expiry)) throw new RangeError('Expiry exceeds integer range');
  return expiry;
}
