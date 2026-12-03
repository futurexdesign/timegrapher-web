/**
 * Mount tests of the quartz panel in motor mode with the default `repeat`
 * run mode: like the stand's OLED, the headline, state chip and inhibition
 * tile show the last complete result and stay steady while the next
 * measurement runs (they must not blank or flicker at each gate).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, type VueWrapper } from '@vue/test-utils';
import { nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { createVuetify } from 'vuetify';
import * as components from 'vuetify/components';
import * as directives from 'vuetify/directives';
import type { DspQuartz } from '@/protocol/types';
import { createRng } from '@/sim/rng';
import { QuartzEngine } from '@/sim/models/quartz';
import { DEFAULT_QUARTZ_SOURCE, type QuartzContext } from '@/sim/models/quartzTypes';
import { useQuartzStore } from '@/stores/quartz';
import QuartzPanel from './QuartzPanel.vue';

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  },
);

const CTX: QuartzContext = {
  attached: 'motor',
  sourceHz: 48000,
  timebaseOk: true,
  xtalPpm: 0,
  calPpm: 0,
  calSource: 'none',
};

/**
 * Snapshots of a simulated motor watch that inhibits every 10 s, every
 * 0.25 s, in the given run mode and gate.
 */
function motorSnapshots(seconds: number, runMode: 0 | 1 | 2, gateS = 0): DspQuartz[] {
  const e = new QuartzEngine(createRng(5), {
    ...DEFAULT_QUARTZ_SOURCE,
    inhibitionPeriodS: 10,
    inhibitionPhaseS: 3,
  });
  e.setParam('runMode', runMode);
  e.setMode('motor');
  e.setParam('gate', gateS);
  const out: DspQuartz[] = [];
  for (let t = 0; t < seconds; t += 0.25) {
    e.advance(0.25, CTX);
    out.push(e.snapshot(CTX));
  }
  return out;
}

function mountPanel(): VueWrapper {
  return mount(QuartzPanel, {
    global: {
      plugins: [createVuetify({ components, directives })],
      stubs: { PulseResidualChart: true },
    },
  });
}

/** Text of the first metric tile (the headline rate). */
function headline(w: VueWrapper): string {
  return w.findAll('.v-card').at(0)?.text() ?? '';
}

describe('QuartzPanel motor, repeat run mode', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('keeps the last result on screen between gates', async () => {
    const w = mountPanel();
    const store = useQuartzStore();
    const snaps = motorSnapshots(75, 1);
    let lastRuns = 0;
    let lastHeadline = '';
    let changes = 0;
    for (const s of snaps) {
      store.ingestQuartz(s);
      await nextTick();
      const h = headline(w);
      if (s.completedRuns === 0) continue;
      /* After the first result the headline is never blank... */
      expect(h).not.toContain('—');
      expect(w.text()).toContain(`Result ${s.completedRuns}`);
      expect(w.text()).not.toContain('Acquiring');
      /* ...and changes only when a run completes. */
      if (s.completedRuns === lastRuns) {
        expect(h).toBe(lastHeadline);
      } else {
        changes++;
      }
      lastRuns = s.completedRuns;
      lastHeadline = h;
    }
    expect(lastRuns).toBeGreaterThanOrEqual(2);
    expect(changes).toBe(lastRuns);
    expect(headline(w)).toContain('Rate with inhibition');
    expect(w.text()).toContain('every 10 s');
    expect(w.text()).toContain('Next result after 2 inhibition events');
  });

  it('flags a gate too short to correct for inhibition', async () => {
    const w = mountPanel();
    const store = useQuartzStore();
    for (const s of motorSnapshots(25, 1, 10)) store.ingestQuartz(s);
    await nextTick();
    expect(w.text()).toContain('shorter than two inhibition periods');
    expect(w.text()).toContain('Next result:');
  });

  it('continuous: one measurement, no result count', async () => {
    const w = mountPanel();
    const store = useQuartzStore();
    for (const s of motorSnapshots(30, 2, 10)) store.ingestQuartz(s);
    await nextTick();
    expect(w.text()).toContain('Continuous:');
    expect(w.text()).not.toContain('Result ');
  });
});
