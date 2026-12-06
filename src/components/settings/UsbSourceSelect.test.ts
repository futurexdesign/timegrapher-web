/**
 * Tests of the USB audio source (`setUsbSource`): the virtual device's op,
 * the device store, and the select in the header bar / settings.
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
import UsbSourceSelect from './UsbSourceSelect.vue';

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  },
);

let device: VirtualDevice;
let wrapper: VueWrapper | null = null;

/** Connects the stores to a fresh virtual device. */
async function connect(opts: { mode?: DeviceMode; quartz?: boolean } = {}): Promise<void> {
  const connection = useConnectionStore();
  connection.setTransportFactory(() => {
    device = new VirtualDevice({ mode: opts.mode ?? 'usbMic', quartz: opts.quartz ?? true });
    return new VirtualTransport({ device, register: false, latencyMs: 0 });
  });
  await connection.connect('virtual');
  await vi.waitFor(() => {
    expect(useDeviceStore().status).not.toBeNull();
  });
}

function mountSelect(): VueWrapper {
  return mount(UsbSourceSelect, {
    props: { hint: true },
    global: { plugins: [createVuetify({ components, directives })] },
  });
}

beforeEach(() => {
  setActivePinia(createPinia());
});
afterEach(async () => {
  wrapper?.unmount();
  wrapper = null;
  await useConnectionStore().disconnect();
});

describe('setUsbSource', () => {
  it('reports the sources and starts on the mechanical pickup', async () => {
    await connect();
    const d = useDeviceStore();
    expect(d.usbSource).toBe('mechanical');
    expect(d.usbSources).toEqual(['mechanical', 'motor', 'lcd']);
  });

  it('switches the source while the PC records (no flash write)', async () => {
    await connect();
    const d = useDeviceStore();
    device.setUsbStreaming(true);
    expect(await d.setUsbSource('lcd')).toBe(true);
    expect(d.usbSource).toBe('lcd');
    expect(await d.setUsbSource('motor')).toBe(true);
    expect(d.status).toMatchObject({ usbSource: 'motor', usbStreaming: true });
  });

  it('refuses a source the board cannot stream', async () => {
    await connect({ quartz: false });
    const d = useDeviceStore();
    expect(d.usbSources).toEqual(['mechanical']);
    expect(await d.setUsbSource('lcd')).toBe(false);
    expect(d.usbSource).toBe('mechanical');
  });

  it('treats firmware without the keys as mechanical-only', async () => {
    await connect();
    const d = useDeviceStore();
    d.status = { ...d.status!, usbSource: undefined, usbSources: undefined };
    expect(d.usbSource).toBe('mechanical');
    expect(d.usbSources).toEqual([]);
  });
});

describe('UsbSourceSelect', () => {
  it('is shown in usbMic mode and applies a choice', async () => {
    await connect();
    wrapper = mountSelect();
    await flushPromises();
    expect(wrapper.find('[data-testid="usb-source"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('Mechanical pickup');
    await wrapper.findComponent({ name: 'VSelect' }).setValue('motor');
    await flushPromises();
    expect(useDeviceStore().usbSource).toBe('motor');
    expect(device.status().usbSource).toBe('motor');
  });

  it('is hidden in standalone mode', async () => {
    await connect({ mode: 'standalone' });
    wrapper = mountSelect();
    await flushPromises();
    expect(wrapper.find('[data-testid="usb-source"]').exists()).toBe(false);
  });

  it('is hidden when the board streams only the mechanical pickup', async () => {
    await connect({ quartz: false });
    wrapper = mountSelect();
    await flushPromises();
    expect(wrapper.find('[data-testid="usb-source"]').exists()).toBe(false);
  });
});
