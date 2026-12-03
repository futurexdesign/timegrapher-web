/** Tests for quartz pulse residuals and rate selection. */
import { describe, expect, it } from 'vitest';
import type { DspQuartz, DspQuartzPulse } from '@/protocol/types';
import {
  gateProgress,
  gateTooShort,
  quartzDetailRows,
  recentPulseRows,
  inhibitionText,
  isValidGate,
  pulseResiduals,
  quartzDisplay,
  quartzRates,
  uncalibrate,
} from './quartzPulses';

function pulse(seq: number, tS: number): DspQuartzPulse {
  return {
    measurementId: 1,
    sequence: seq,
    sampleIndex: '0',
    tS,
    peak: 1,
    snr: 20,
    polarity: seq % 2 === 0 ? 1 : -1,
    extras: 0,
    clipped: false,
    closed: true,
  };
}

describe('pulseResiduals', () => {
  it('is flat for evenly spaced pulses', () => {
    const r = pulseResiduals(Array.from({ length: 10 }, (_, i) => pulse(i, i * 2 + 0.5)));
    expect(r).toHaveLength(10);
    for (const p of r) expect(Math.abs(p.resUs)).toBeLessThan(1e-3);
  });
  it('shows an offset of one polarity in microseconds', () => {
    const ps = Array.from({ length: 20 }, (_, i) => pulse(i, i * 2 + (i % 2 ? 100e-6 : 0)));
    const r = pulseResiduals(ps);
    const even = r.filter((p) => p.polarity === 1).map((p) => p.resUs);
    const odd = r.filter((p) => p.polarity === -1).map((p) => p.resUs);
    // the common line leaks a little of the offset into the slope
    expect(Math.abs((odd[0] ?? 0) - (even[0] ?? 0) - 100)).toBeLessThan(2);
  });
  it('needs three pulses', () => {
    expect(pulseResiduals([pulse(0, 0), pulse(1, 2)])).toEqual([]);
  });
});

describe('quartzRates / helpers', () => {
  it('selects motor headline with inhibition', () => {
    const q = {
      mode: 'motor',
      rateValid: true,
      motor: {
        valid: true,
        rateWithSDay: 1,
        rateWithoutSDay: 2,
        rateWithUncalSDay: 3,
      },
      lcd: null,
      fork: null,
    } as unknown as DspQuartz;
    expect(quartzRates(q)).toEqual({ headline: 1, raw: 2, uncal: 3, valid: true });
  });
  it('is null in mechanical mode', () => {
    expect(
      quartzRates({
        mode: 'mechanical',
        motor: null,
        lcd: null,
        fork: null,
      } as unknown as DspQuartz),
    ).toBeNull();
  });
  it('validates gates', () => {
    expect([0, 3, 10, 960].every(isValidGate)).toBe(true);
    expect([1, 2, 961, 5.5].some(isValidGate)).toBe(false);
  });
  it('texts', () => {
    expect(inhibitionText('corrected')).toMatch(/corrected/);
  });
});

/** A motor snapshot in the repeat run mode, optionally with a last result. */
function repeatSnap(over: Partial<DspQuartz> = {}, withLast = true): DspQuartz {
  return {
    mode: 'motor',
    state: 'measuring',
    runMode: 'repeat',
    gateS: 0,
    elapsedS: 7,
    completedRuns: withLast ? 2 : 0,
    headline: withLast ? 'last' : 'current',
    rateSDay: withLast ? 0.2 : 4.4,
    rateValid: true,
    motor: {
      valid: true,
      rateWithSDay: 4.4,
      rateWithoutSDay: 4.4,
      rateWithUncalSDay: 4.4,
      inhibition: 'need_one_more_cycle',
      inhibitionPeriodValid: false,
      inhibitionPeriodS: 0,
      events: 1,
      pulses: 7,
    },
    last: withLast
      ? {
          measurementId: 5,
          elapsedS: 19,
          rateSDay: 0.2,
          rateWithoutSDay: 4.43,
          rateValid: true,
          inhibition: 'corrected',
          inhibitionPeriodS: 10,
          pulses: 19,
          calPpm: 0,
          reason: 'two inhibition events seen',
        }
      : null,
    lcd: null,
    fork: null,
    ...over,
  } as unknown as DspQuartz;
}

describe('repeat run mode display', () => {
  it('takes the headline rates from the last complete result', () => {
    const r = quartzRates(repeatSnap());
    expect(r).toMatchObject({ headline: 0.2, raw: 4.43, valid: true });
    expect(r?.uncal).toBeCloseTo(0.2, 9);
  });
  it('uses the running measurement before the first result', () => {
    expect(quartzRates(repeatSnap({}, false))?.headline).toBe(4.4);
    expect(quartzDisplay(repeatSnap({}, false))).toMatchObject({
      fromLast: false,
      inhibition: 'need_one_more_cycle',
      pulses: 7,
    });
  });
  it('describes the last result while the next one runs', () => {
    expect(quartzDisplay(repeatSnap())).toEqual({
      fromLast: true,
      inhibition: 'corrected',
      inhibitionPeriodS: 10,
      pulses: 19,
      lengthS: 19,
    });
  });
  it('removes the frozen correction for the uncal rate', () => {
    expect(uncalibrate(0.0864 + 1e-9, 1)).toBeCloseTo(0, 6);
    expect(uncalibrate(1.5, 0)).toBeCloseTo(1.5, 12);
  });
});

describe('gateProgress / gateTooShort', () => {
  it('counts inhibition events towards the next result', () => {
    expect(gateProgress(repeatSnap())).toEqual({
      percent: 50,
      text: 'Next result after 2 inhibition events (1 seen) · 7 s · 7 pulses',
    });
  });
  it('shows a timed gate as time of gate', () => {
    expect(gateProgress(repeatSnap({ gateS: 10 }))?.percent).toBe(70);
    expect(gateProgress(repeatSnap({ gateS: 10 }))?.text).toBe(
      'Next result: 7 s of 10 s · 7 pulses',
    );
  });
  it('is open-ended in continuous and full when single is done', () => {
    expect(gateProgress(repeatSnap({ runMode: 'continuous' }))?.percent).toBeNull();
    expect(gateProgress(repeatSnap({ runMode: 'single', state: 'done' }))?.percent).toBe(100);
  });
  it('flags a gate shorter than two inhibition periods', () => {
    expect(gateTooShort(repeatSnap({ gateS: 10 }))).toBe(true);
    expect(gateTooShort(repeatSnap({ gateS: 60 }))).toBe(false);
    expect(gateTooShort(repeatSnap({ gateS: 0 }))).toBe(false);
    expect(gateTooShort(repeatSnap({ gateS: 10, runMode: 'continuous' }))).toBe(false);
  });
});

describe('quartzDetailRows / recentPulseRows', () => {
  it('lists the motor fields and the common ones', () => {
    const q = repeatSnap();
    const m = q.motor as unknown as Record<string, unknown>;
    Object.assign(m, {
      fitPulses: 7,
      stepS: 1,
      spanS: 6,
      cyclesUsed: 0,
      jumpLastUs: 488.3,
      jumpLastN: 4,
      jumpMeanUs: 0,
      jumpMeanN: 0,
      residualRmsUs: 1.2,
      polarityOffsetUs: 5.5,
      peakSnr: 190,
      hintWeakSignal: false,
      noiseSigma: 10000,
      threshold: 80000,
      extraPulses: 0,
      gatedPulses: 3,
      secondLobe: true,
      clipped: false,
      clippedPulses: 0,
      rebuilding: false,
      noJumpSpanS: 120,
      jumpThresholdUs: 20,
    });
    Object.assign(q, {
      sourceHz: 48000,
      timebaseOk: true,
      calibrated: false,
      calPpm: 0,
      calSource: 'none',
      sampleLossRestarts: 0,
      measurementId: 9,
    });
    const rows = quartzDetailRows(q);
    const get = (l: string) => rows.find((r) => r.label === l)?.value;
    expect(get('Timed lobe')).toBe('second');
    expect(get('Extra / gated pulses')).toBe('0 / 3');
    expect(get('Jump last')).toContain('n = 4');
    expect(get('Calibration')).toBe('none (UNCALIBRATED)');
    expect(get('Measurement id')).toBe('9');
  });
  it('is empty in mechanical mode', () => {
    expect(
      quartzDetailRows({
        mode: 'mechanical',
        motor: null,
        lcd: null,
        fork: null,
      } as unknown as DspQuartz),
    ).toEqual([]);
  });
  it('lists the newest pulses first with consecutive intervals', () => {
    const ps = Array.from({ length: 20 }, (_, i) => pulse(i, i * 1.0001));
    const rows = recentPulseRows(ps, 16);
    expect(rows).toHaveLength(16);
    expect(rows[0]?.seq).toBe(19);
    expect(rows[0]?.dtS).toBe('1.000100');
    expect(rows[15]?.seq).toBe(4);
    const gap = recentPulseRows([pulse(0, 0), pulse(2, 2)]);
    expect(gap[0]?.dtS).toBe('\u2014');
  });
});
