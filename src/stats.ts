/**
 * In-memory running totals for the dashboard. Deliberately tiny and lossy: it
 * keeps aggregate counters plus a ring of the most recent events. The durable
 * record of per-request savings lives in the JSONL measurement log, not here.
 */

import type { ProxyEvent } from './proxy.js';

const RECENT_CAP = 50;

export interface StatsSnapshot {
  requests: number;
  transformed: number;
  pages: number;
  imagedChars: number;
  recent: ProxyEvent[];
}

export class LiveStats {
  private requests = 0;
  private transformed = 0;
  private pages = 0;
  private imagedChars = 0;
  private recent: ProxyEvent[] = [];

  record(event: ProxyEvent): void {
    this.requests += 1;
    if (event.transformed) this.transformed += 1;
    if (event.stats) {
      this.pages += event.stats.pageCount;
      this.imagedChars += event.stats.imagedChars;
    }
    this.recent.unshift(event);
    if (this.recent.length > RECENT_CAP) this.recent.length = RECENT_CAP;
  }

  snapshot(): StatsSnapshot {
    return {
      requests: this.requests,
      transformed: this.transformed,
      pages: this.pages,
      imagedChars: this.imagedChars,
      recent: [...this.recent],
    };
  }
}
