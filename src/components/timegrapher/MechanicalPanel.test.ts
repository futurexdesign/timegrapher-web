/** Mount tests of the mechanical panel's beat state display. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createVuetify } from 'vuetify';
import * as components from 'vuetify/components';
import * as directives from 'vuetify/directives';
import type { DspBeatRate, DspBeatSpanWindow } from '@/protocol/types';
import { createRng } from '@/sim/rng';
import {
  DEFAULT_MECHANICAL,
  MechanicalModel,
  type MechanicalConfig,
} from '@/sim/models/mechanical';
import { useMechanicalStore } from '@/stores/mechanical';
import MechanicalPanel from './MechanicalPanel.vue';

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  },
);

const CFG: MechanicalConfig = {
  attached: true,
  sourceHz: 48000,
  timebaseOk: true,
  xtalPpm: 0,
  calPpm: 0,
  calSource: 'none',
  liftAngleDeg: 51,
  vph: 0,
  windowS: 6,
  avgS: 10,
  timingLandmark: 0,
  settleS: 0,
  eventDetectEnabled: true,
  prerollMs: 25,
  tailMs: 25,
  threshold: 6,
  beatRateEnabled: true,
  noiseFloor: 1e-4,
};

/** Runs the model for `seconds` and returns its snapshot with `over` applied. */
function snapshot(seconds: number, over: Partial<DspBeatRate> = {}): DspBeatRate {
  const m = new MechanicalModel(createRng(1), {
    ...DEFAULT_MECHANICAL,
    rateWanderSDay: 0,
    jitterUs: 10,
    beatErrorMs: 1,
  });
  for (let t = 0; t < seconds; t += 0.25) m.advance(0.25, CFG);
  return { ...m.snapshot(CFG), ...over };
}

/** A settled snapshot whose long average is overridden. */
function withAvg(over: Partial<DspBeatSpanWindow>, top: Partial<DspBeatRate> = {}): DspBeatRate {
  const base = snapshot(30);
  return { ...base, ...top, avgLong: { ...base.avgLong, ...over } };
}

function mountPanel(rate: DspBeatRate): ReturnType<typeof mount> {
  const store = useMechanicalStore();
  store.ingestRate(rate);
  return mount(MechanicalPanel, {
    global: {
      plugins: [createVuetify({ components, directives })],
      stubs: { TickTockChart: true, TrendChart: true, BalanceWheel: true },
    },
  });
}

describe('MechanicalPanel beat state', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('shows Listening before any tick', () => {
    const w = mountPanel(snapshot(0));
    expect(w.text()).toContain('Listening');
    expect(w.find('[data-testid="no-watch"]').exists()).toBe(false);
  });

  it('shows Locking while the stretch is short', () => {
    const w = mountPanel(snapshot(6));
    expect(w.text()).toContain('Locking');
  });

  it('greys and italicises the readings while not settled, shows the BE angle and timing', () => {
    const rate = snapshot(11);
    expect(rate.settled).toBe(false);
    expect(rate.state).toBe('locked');
    const w = mountPanel(rate);
    expect(w.text()).toContain('Locked (provisional)');
    const tiles = w.findAll('[data-provisional="true"]');
    expect(tiles).toHaveLength(3);
    expect(tiles.every((t) => t.classes().includes('font-italic'))).toBe(true);
    expect(w.text()).toContain('angle');
    expect(w.find('[data-testid="timing-source"]').text()).toBe('timing: unlock');
  });

  it('shows settled readings normally and the drop timing source', () => {
    const w = mountPanel(snapshot(30, { timingSource: 'drop' }));
    expect(w.text()).toContain('Locked');
    expect(w.text()).not.toContain('provisional');
    expect(w.findAll('[data-provisional="true"]')).toHaveLength(0);
    expect(w.find('[data-testid="timing-source"]').text()).toBe('timing: drop');
    expect(w.text()).toMatch(/angle \d+\.\d°/);
  });

  it('shows the No watch banner', () => {
    const w = mountPanel(snapshot(0, { state: 'noWatch' }));
    expect(w.find('[data-testid="no-watch"]').exists()).toBe(true);
    expect(w.text()).toContain('No watch');
  });
});

describe('MechanicalPanel firmware readings', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('shows the signed beat error with its source', () => {
    const base = snapshot(30);
    const w = mountPanel({
      ...base,
      beatErrorSignedMs: -base.beatErrorMs,
      beatErrorSource: 'drop',
      beatErrorValid: true,
    });
    const tile = w.text();
    expect(tile).toMatch(/-\d\.\d\d/);
    expect(w.find('[data-testid="be-source"]').text()).toContain('source drop');
    expect(w.find('[data-testid="be-source"]').text()).toContain('Tick late');
  });

  it('shows a plus sign when the Tick comes late', () => {
    const w = mountPanel(snapshot(30));
    expect(w.text()).toMatch(/\+\d\.\d\d/);
    expect(w.find('[data-testid="be-source"]').exists()).toBe(true);
  });

  it('shows the per-side amplitudes when valid and leaves them out when null', () => {
    const w = mountPanel(snapshot(30, { amplitudeTickDeg: 289.4, amplitudeTockDeg: 281.2 }));
    expect(w.find('[data-testid="amplitude-sides"]').text()).toBe('Tick 289° · Tock 281°');
    const one = mountPanel(snapshot(30, { amplitudeTickDeg: 289.4, amplitudeTockDeg: null }));
    expect(one.find('[data-testid="amplitude-sides"]').text()).toBe('Tick 289° · Tock —');
    const none = mountPanel(snapshot(30, { amplitudeTickDeg: null, amplitudeTockDeg: null }));
    expect(none.find('[data-testid="amplitude-sides"]').exists()).toBe(false);
  });

  it('shows ± and the 5 to 95 % spread of the rate, and hides them when null', () => {
    const w = mountPanel(
      withAvg({ rateUncertaintySDay: 0.42, rateP5SDay: -1.24, rateP95SDay: 3.4 }),
    );
    expect(w.find('[data-testid="rate-uncertainty"]').text()).toBe('± 0.4 s/d');
    expect(w.find('[data-testid="rate-spread"]').text()).toBe('5 to 95 %: -1.2 to +3.4 s/d');
    const none = mountPanel(
      withAvg({ rateUncertaintySDay: null, rateP5SDay: null, rateP95SDay: null }),
    );
    expect(none.find('[data-testid="rate-uncertainty"]').exists()).toBe(false);
    expect(none.find('[data-testid="rate-spread"]').exists()).toBe(false);
  });

  it('shows the support chips and greys the windows chip when none gave both sides', () => {
    const w = mountPanel(
      withAvg({ beatsUsed: 79, beatsExpected: 79, windowsUsed: 6, windowsTotal: 7 }),
    );
    expect(w.find('[data-testid="support-beats"]').text()).toBe('79 of 79 beats');
    const windows = w.find('[data-testid="support-windows"]');
    expect(windows.text()).toBe('6 of 7 windows');
    expect(windows.classes()).not.toContain('text-disabled');
    const grey = mountPanel(withAvg({ windowsUsed: 0, windowsTotal: 7 }));
    expect(grey.find('[data-testid="support-windows"]').classes()).toContain('text-disabled');
  });

  it('hides the support chips when nothing is expected or the rate is invalid', () => {
    const none = mountPanel(withAvg({ beatsExpected: 0, beatsUsed: 0, windowsTotal: 0 }));
    expect(none.find('[data-testid="support-chips"]').exists()).toBe(false);
    const invalid = mountPanel(withAvg({ rateValid: false, beatsUsed: 79, beatsExpected: 79 }));
    expect(invalid.find('[data-testid="support-chips"]').exists()).toBe(false);
  });

  it('replaces the readings with the USB Audio note when analysis is off', () => {
    const base = snapshot(30);
    const w = mountPanel({
      ...base,
      analysis: 'off',
      settled: false,
      rateValid: false,
      beatErrorValid: false,
      amplitudeValid: false,
      rateSDay: 0,
      avgLong: { ...base.avgLong, rateValid: false, rateSDay: 0, beatsExpected: 0 },
    });
    expect(w.find('[data-testid="usb-audio-mode"]').text()).toContain(
      'USB Audio mode: timing runs on the host',
    );
    expect(w.text()).not.toContain('Locked (provisional)');
    expect(w.text()).not.toContain('Amplitude');
    expect(w.text()).not.toContain('s/d');
    expect(w.find('[data-testid="timing-source"]').exists()).toBe(false);
    expect(w.find('[data-testid="support-chips"]').exists()).toBe(false);
    // The lock figures stay live.
    expect(w.text()).toMatch(/28\s800/);
  });
});
