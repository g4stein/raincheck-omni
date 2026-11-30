// Credit only the span between actual failures in a contiguous sampling run.
// A suspended or restarted observer cannot report its unobserved time as down.
export class OutageSampler {
  constructor(maxGap = 10) {
    this.maxGap = maxGap;
    this.first = null;
    this.last = null;
  }
  sample(time, reachable) {
    const interrupted = this.last !== null &&
      (time < this.last || time - this.last > this.maxGap);
    const closed = reachable || interrupted;
    let interval = null;
    if (closed && this.first !== null && this.last > this.first) {
      interval = { start: this.first, end: this.last };
    }
    if (closed) this.first = null;
    if (!reachable && this.first === null) this.first = time;
    this.last = time;
    return interval;
  }
}

export async function reachable(url, timeout = 2500) {
  try {
    const response = await fetch(url, {
      method: 'HEAD', redirect: 'error', cache: 'no-store',
      signal: AbortSignal.timeout(timeout)
    });
    // An HTTP error from the authenticated HTTPS origin still proves connectivity.
    return response.status >= 100;
  } catch {
    return false;
  }
}
