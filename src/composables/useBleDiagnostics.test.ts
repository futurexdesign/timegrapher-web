/**
 * Tests for the Bluetooth diagnostics (the example app's probe / throughput
 * panel) and the Bluetooth write-mode preference.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import type { HidHelloResult, HidNotify } from '@/protocol/types';
import type { NotifyListener, Transport, TransportKind } from '@/transport/Transport';
import { BLE_WRITE_MODE_KEY, useConnectionStore, type ConnectOptions } from '@/stores/connection';
import { useSubscriptionsStore } from '@/stores/subscriptions';
import {
  pingStats,
  THROUGHPUT_OWNER,
  THROUGHPUT_PINGS,
  THROUGHPUT_WINDOW_S,
  useBleDiagnostics,
} from './useBleDiagnostics';

const hello = {
  protocolVersion: 1,
  fwVersion: '1',
  board: 'Pico2W',
  caps: { metricsHzMax: 20, beatHzMax: 5, timingHzMax: 5, quartzHzMax: 5, ble: true },
  link: { kind: 'ble', mtu: 185, frameMax: 63 },
  control: { owner: 'ble', self: true, leaseMs: 10000 },
} as unknown as HidHelloResult;

/** Connects with a fake transport; returns its request spy and a notify pusher. */
async function connect(kind: TransportKind) {
  let listener: NotifyListener | null = null;
  const request = vi.fn((op: string, body?: object) =>
    Promise.resolve(op === 'hello' ? hello : { ...body }),
  );
  const t: Transport = {
    kind,
    open: () => Promise.resolve(),
    close: () => Promise.resolve(),
    request: request as unknown as Transport['request'],
    onNotify: (cb) => {
      listener = cb;
      return () => (listener = null);
    },
    onDisconnect: () => () => undefined,
  };
  const connection = useConnectionStore();
  const seen: (ConnectOptions | undefined)[] = [];
  connection.setTransportFactory((_k, opts) => {
    seen.push(opts);
    return t;
  });
  await connection.connect(kind);
  const push = (op: string): void => listener?.({ op, data: {} } as unknown as HidNotify);
  return { request, push, seen, connection };
}

describe('pingStats', () => {
  it('summarises answered pings', () => {
    expect(pingStats([4, 2, 3, 1], 5)).toEqual({
      sent: 5,
      failed: 1,
      meanMs: 2.5,
      p95Ms: 4,
      minMs: 1,
      maxMs: 4,
    });
  });
  it('reports nulls with no answers', () => {
    expect(pingStats([], 3)).toMatchObject({ failed: 3, meanMs: null, p95Ms: null });
  });
});

describe('useBleDiagnostics', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('probe reports the link, control and write mode of the session', async () => {
    await connect('webble');
    const d = useBleDiagnostics();
    await d.probe();
    const p = d.report.value.probe as Record<string, unknown>;
    expect(p.connectedVia).toBe('webble');
    expect(p.writeMode).toBe('withResponse');
    expect(p.hello).toMatchObject({ link: { kind: 'ble' }, board: 'Pico2W', caps: { ble: true } });
  });

  it('throughput pings, claims the highest link rates, counts notifies, releases', async () => {
    const { request, push } = await connect('webble');
    const subs = useSubscriptionsStore();
    const d = useBleDiagnostics();
    vi.useFakeTimers();
    const run = d.throughput();
    await vi.waitFor(() => {
      expect(subs.claims.has(THROUGHPUT_OWNER)).toBe(true);
    });
    expect(request.mock.calls.filter(([op]) => op === 'ping')).toHaveLength(THROUGHPUT_PINGS);
    /* The device was asked for the webble-clamped rates; deliver 2 metrics a second. */
    for (let s = 0; s < THROUGHPUT_WINDOW_S; s++) {
      push('metrics');
      push('metrics');
      push('beat');
      await vi.advanceTimersByTimeAsync(1000);
    }
    await run;
    await flushPromises();
    const t = d.report.value.throughput as Record<string, unknown>;
    expect(t.ping).toMatchObject({ sent: THROUGHPUT_PINGS, failed: 0 });
    const n = t.notifies as Record<string, { requestedHz: number; count: number }>;
    expect(n.metrics).toMatchObject({ requestedHz: 10, count: 20 });
    expect(n.beat).toMatchObject({ requestedHz: 2, count: 10 });
    expect(subs.claims.has(THROUGHPUT_OWNER)).toBe(false);
    expect(d.status.value).toBeNull();
  });
});

describe('Bluetooth write-mode preference', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.removeItem(BLE_WRITE_MODE_KEY);
  });

  it('is saved and used for the next Bluetooth connection', async () => {
    const c = useConnectionStore();
    expect(c.bleWriteMode).toBe('withResponse');
    c.setBleWriteMode('withoutResponse');
    expect(localStorage.getItem(BLE_WRITE_MODE_KEY)).toBe('withoutResponse');
    const { seen, connection } = await connect('webble');
    expect(seen.at(-1)?.bleWriteMode).toBe('withoutResponse');
    expect(connection.sessionBleWriteMode).toBe('withoutResponse');
  });

  it('is not applied to USB', async () => {
    const { seen, connection } = await connect('webhid');
    expect(seen.at(-1)?.bleWriteMode).toBeUndefined();
    expect(connection.sessionBleWriteMode).toBeNull();
  });
});
