/**
 * Bluetooth diagnostics (the example app's "BLE probe" panel):
 *
 *  - {@link probe}: what this browser offers (Web Bluetooth, radio
 *    availability) and what the open session reports (`hello.link`,
 *    `hello.control`, board, `caps.ble`, the write mode in use);
 *  - {@link throughput}: 100 `ping` round trips, then 10 s subscribed at the
 *    highest rates the link allows, counting the delivered notifies.
 *
 * Runs on the app's own session (no second connection). The throughput test
 * claims its rates through the subscription manager like any view, so the
 * app's other subscriptions are kept, and releases the claim afterwards.
 */
import { ref } from 'vue';
import type { HidSubscribePatch } from '@/protocol/types';
import { useConnectionStore } from '@/stores/connection';
import { useSubscriptionsStore } from '@/stores/subscriptions';

/** Subscription owner of the throughput test. */
export const THROUGHPUT_OWNER = 'settings.bleThroughput';
/** Pings sent by the throughput test. */
export const THROUGHPUT_PINGS = 100;
/** Seconds subscribed at the highest rates. */
export const THROUGHPUT_WINDOW_S = 10;

/** Notifies counted by the throughput test and their rate fields. */
const RATE_FIELDS = [
  ['metrics', 'metricsHz', 'metricsHzMax'],
  ['beat', 'beatHz', 'beatHzMax'],
  ['timing', 'timingHz', 'timingHzMax'],
  ['quartz', 'quartzHz', 'quartzHzMax'],
] as const;

/** Ping round-trip statistics (ms). */
export interface PingStats {
  sent: number;
  failed: number;
  meanMs: number | null;
  p95Ms: number | null;
  minMs: number | null;
  maxMs: number | null;
}

/**
 * Round-trip statistics of a set of samples.
 * @param rtts Round trips (ms) of the answered pings.
 * @param sent Pings sent.
 */
export function pingStats(rtts: readonly number[], sent: number): PingStats {
  const s = [...rtts].sort((a, b) => a - b);
  const n = s.length;
  const r2 = (v: number | undefined): number | null =>
    v === undefined ? null : Math.round(v * 100) / 100;
  return {
    sent,
    failed: sent - n,
    meanMs: n ? r2(s.reduce((a, b) => a + b, 0) / n) : null,
    p95Ms: n ? r2(s[Math.min(n - 1, Math.ceil(0.95 * n) - 1)]) : null,
    minMs: n ? r2(s[0]) : null,
    maxMs: n ? r2(s[n - 1]) : null,
  };
}

/** Composable state and actions for the diagnostics panel. */
export function useBleDiagnostics() {
  const connection = useConnectionStore();
  const subs = useSubscriptionsStore();
  /** Last report (probe and throughput merged), shown as JSON. */
  const report = ref<Record<string, unknown>>({});
  /** Progress text while a task runs, else null. */
  const status = ref<string | null>(null);

  /** Collects the browser and link capability report. */
  async function probe(): Promise<void> {
    status.value = 'probing…';
    try {
      const bt = typeof navigator !== 'undefined' ? navigator.bluetooth : undefined;
      const rep: Record<string, unknown> = {
        time: new Date().toISOString(),
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
        bluetoothPresent: bt !== undefined,
        getAvailability: typeof bt?.getAvailability === 'function' ? 'present' : 'missing',
      };
      if (typeof bt?.getAvailability === 'function') {
        try {
          rep.availability = await bt.getAvailability();
        } catch (e) {
          rep.availability = `error: ${e instanceof Error ? e.message : String(e)}`;
        }
      }
      rep.connectedVia = connection.kind ?? 'not connected';
      rep.writeMode =
        connection.sessionBleWriteMode ?? `n/a (next BLE connect: ${connection.bleWriteMode})`;
      if (connection.isConnected) {
        try {
          const h = await connection.requireTransport().request('hello');
          rep.hello = {
            link: h.link ?? null,
            control: h.control ?? null,
            board: h.board,
            caps: { ble: h.caps.ble === true },
          };
        } catch (e) {
          rep.hello = `error: ${e instanceof Error ? e.message : String(e)}`;
        }
      }
      report.value = { ...report.value, probe: rep };
    } finally {
      status.value = null;
    }
  }

  /** Ping round trips, then delivered notify rates at the highest allowed rates. */
  async function throughput(): Promise<void> {
    if (!connection.isConnected) return;
    const t = connection.requireTransport();
    const out: Record<string, unknown> = { time: new Date().toISOString(), link: connection.kind };
    try {
      const rtts: number[] = [];
      for (let i = 0; i < THROUGHPUT_PINGS; i++) {
        status.value = `ping ${i + 1}/${THROUGHPUT_PINGS}`;
        const t0 = performance.now();
        try {
          await t.request('ping', { t: Math.floor(t0) }, 2000);
          rtts.push(performance.now() - t0);
        } catch {
          /* counted as failed */
        }
      }
      out.ping = pingStats(rtts, THROUGHPUT_PINGS);

      const caps = connection.caps;
      const want: HidSubscribePatch = {};
      for (const [, field, capKey] of RATE_FIELDS) {
        const max = caps?.[capKey];
        if (typeof max === 'number' && max > 0) want[field] = max;
      }
      const counts: Record<string, number> = {};
      const offs = RATE_FIELDS.map(([op]) =>
        subs.on(op, () => {
          counts[op] = (counts[op] ?? 0) + 1;
        }),
      );
      try {
        await subs.claim(THROUGHPUT_OWNER, want);
        /* What the device was asked for after link clamping (BLE runs lower). */
        const requested = { ...subs.desired };
        const t0 = performance.now();
        for (let s = THROUGHPUT_WINDOW_S; s > 0; s--) {
          status.value = `subscribed at the highest rates, ${s} s left`;
          await new Promise((r) => setTimeout(r, 1000));
        }
        const elapsedS = (performance.now() - t0) / 1000;
        out.windowS = Math.round(elapsedS * 100) / 100;
        const notifies: Record<string, unknown> = {};
        for (const [op, field] of RATE_FIELDS) {
          const hz = requested[field];
          if (typeof hz !== 'number' || hz <= 0) continue;
          const n = counts[op] ?? 0;
          notifies[op] = {
            requestedHz: hz,
            count: n,
            deliveredHz: Math.round((n / elapsedS) * 100) / 100,
          };
        }
        out.notifies = notifies;
      } finally {
        for (const off of offs) off();
        await subs.release(THROUGHPUT_OWNER);
      }
    } catch (e) {
      out.error = e instanceof Error ? e.message : String(e);
    } finally {
      status.value = null;
      report.value = { ...report.value, throughput: out };
    }
  }

  return { report, status, probe, throughput };
}
