/**
 * Mount tests of the DSP page's quartz parts against the virtual device: the
 * app-drawn "Motor filter" node in the pipeline graph and the quartz motor
 * front-end card (settings, status, a write).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createVuetify } from 'vuetify';
import * as components from 'vuetify/components';
import * as directives from 'vuetify/directives';
import { useConnectionStore } from '@/stores/connection';
import { useQuartzStore } from '@/stores/quartz';
import PipelineGraph from './PipelineGraph.vue';
import QuartzFrontEndCard from './QuartzFrontEndCard.vue';

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  },
);

const vuetify = (): ReturnType<typeof createVuetify> => createVuetify({ components, directives });
let wrapper: VueWrapper | null = null;

beforeEach(async () => {
  setActivePinia(createPinia());
  await useConnectionStore().connect('virtual');
});
afterEach(async () => {
  wrapper?.unmount();
  wrapper = null;
  await useConnectionStore().disconnect();
});

describe('PipelineGraph on a quartz build', () => {
  it('draws the motor filter in front of the quartz engine', async () => {
    wrapper = mount(PipelineGraph, { global: { plugins: [vuetify()] } });
    await flushPromises();
    const labels = wrapper.findAll('[aria-label]').map((e) => e.attributes('aria-label') ?? '');
    expect(labels.some((l) => l.startsWith('Quartz motor front end'))).toBe(true);
    expect(labels.some((l) => l.startsWith('Quartz timing engine'))).toBe(true);
  });
});

describe('QuartzFrontEndCard', () => {
  it('shows the device settings and that it only runs in motor mode', async () => {
    wrapper = mount(QuartzFrontEndCard, { global: { plugins: [vuetify()] } });
    await vi.waitFor(() => {
      expect(useQuartzStore().settings?.lpfHz).toBe(15000);
    });
    await flushPromises();
    expect(wrapper.get('[data-testid="fe-status"]').text()).toContain('motor mode only');
    const values = wrapper.findAll('input').map((i) => (i.element as HTMLInputElement).value);
    expect(values).toContain('400 Hz, 4th order (always on)');
    expect(values).toContain('15000');
  });

  it('writes a setting through patchState and re-reads the snapshot', async () => {
    wrapper = mount(QuartzFrontEndCard, { global: { plugins: [vuetify()] } });
    const store = useQuartzStore();
    await vi.waitFor(() => {
      expect(store.settings).not.toBeNull();
    });
    expect(await store.patch({ lpfHz: 0, pulseGate: 0.5, notchHz: 2500 })).toBe(true);
    await store.refresh();
    expect(store.settings).toMatchObject({ lpfHz: 0, pulseGate: 0.5, notchHz: 2500 });
    expect(store.quartz?.filter).toMatchObject({ lpfHz: 0, notchHz: 2500 });
  });
});
