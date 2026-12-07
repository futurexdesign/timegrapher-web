/**
 * The Time Grapher view holds the shown panel's subscription whenever the
 * device runs, however the run was started (not only by its Start button).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createVuetify } from 'vuetify';
import * as components from 'vuetify/components';
import * as directives from 'vuetify/directives';
import type { DeviceMode } from '@/protocol/types';
import { VirtualDevice, VirtualTransport } from '@/sim';
import { useConnectionStore } from '@/stores/connection';
import { useDeviceStore } from '@/stores/device';
import { MECHANICAL_OWNER, useMechanicalStore } from '@/stores/mechanical';
import { QUARTZ_OWNER, useQuartzStore } from '@/stores/quartz';
import { useSubscriptionsStore } from '@/stores/subscriptions';
import TimeGrapherView from './TimeGrapherView.vue';

let device: VirtualDevice;
let wrapper: VueWrapper | null = null;

async function connect(mode: DeviceMode): Promise<void> {
  const connection = useConnectionStore();
  connection.setTransportFactory(() => {
    device = new VirtualDevice({ mode });
    return new VirtualTransport({ device, register: false, latencyMs: 0 });
  });
  await connection.connect('virtual');
}

/** Mounts the view and waits until its connect-time init has finished. */
async function mountView(): Promise<VueWrapper> {
  const w = mount(TimeGrapherView, {
    global: {
      plugins: [createVuetify({ components, directives })],
      stubs: { HeaderBar: true, MechanicalPanel: true, QuartzPanel: true, ConnectPrompt: true },
    },
  });
  await vi.waitFor(() => {
    expect(useQuartzStore().settings).not.toBeNull();
  });
  await flushPromises();
  await new Promise((r) => setTimeout(r, 20));
  await flushPromises();
  return w;
}

beforeEach(() => {
  setActivePinia(createPinia());
});
afterEach(async () => {
  wrapper?.unmount();
  wrapper = null;
  await useConnectionStore().disconnect();
});

describe('TimeGrapherView subscription', () => {
  it('claims when the device already runs at connect', async () => {
    await connect('standalone');
    wrapper = await mountView();
    await vi.waitFor(() => {
      expect(useSubscriptionsStore().claims.has(MECHANICAL_OWNER)).toBe(true);
    });
  });

  it('claims when switching to standalone starts the run', async () => {
    await connect('usbMic');
    wrapper = await mountView();
    const d = useDeviceStore();
    expect(d.running).toBe(false);
    expect(useMechanicalStore().claimed).toBe(false);
    expect(await d.setMode('standalone')).toBe(true);
    await vi.waitFor(() => {
      expect(useSubscriptionsStore().claims.has(MECHANICAL_OWNER)).toBe(true);
    });
    expect(useSubscriptionsStore().claims.has(QUARTZ_OWNER)).toBe(false);
  });

  it('claims when the run is started outside the Start button', async () => {
    await connect('usbMic');
    wrapper = await mountView();
    /* Started from another client or the stand; the poll picks it up. */
    device.handle('start', {});
    await useDeviceStore().refresh();
    await vi.waitFor(() => {
      expect(useMechanicalStore().claimed).toBe(true);
    });
  });
});
