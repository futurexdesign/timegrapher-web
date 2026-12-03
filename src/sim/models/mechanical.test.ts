/** Unit tests for the mechanical watch model (seeded PRNG, no clock). */
import { describe, expect, it } from 'vitest';
import { createRng } from '../rng';
import {
  DEFAULT_MECHANICAL,
  MechanicalModel,
  amplitudeFromLift,
  beatErrorAngle,
  liftTimeFromAmplitude,
  type MechanicalConfig,
  type MechanicalParams,
} from './mechanical';
import type { DspBeat } from '@/protocol/types';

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

const QUIET: Partial<MechanicalParams> = { rateWanderSDay: 0, jitterUs: 10 };

function run(
  seed: number,
  seconds: number,
  p: Partial<MechanicalParams>,
  cfg: MechanicalConfig = CFG,
) {
  const m = new MechanicalModel(createRng(seed), { ...DEFAULT_MECHANICAL, ...QUIET, ...p });
  const beats: DspBeat[] = [];
  let events = 0;
  for (let t = 0; t < seconds; t += 0.25) {
    const o = m.advance(0.25, cfg);
    beats.push(...o.beats);
    events += o.events.length;
  }
  return { m, beats, events };
}

describe('MechanicalModel', () => {
  it('is deterministic for a seed', () => {
    const a = run(7, 10, {});
    const b = run(7, 10, {});
    expect(a.beats).toEqual(b.beats);
    const c = run(8, 10, {});
    expect(c.beats).not.toEqual(a.beats);
  });

  it('emits no beats until the acquisition time has passed, then locks', () => {
    const early = run(1, 2, {});
    expect(early.beats).toHaveLength(0);
    expect(early.events).toBeGreaterThan(5);
    const { m, beats } = run(1, 12, {});
    expect(beats[0]?.status).toBe('started');
    expect(beats[0]?.k).toBe(0);
    expect(beats[0]?.uUs).toBe(0);
    const snap = m.snapshot(CFG);
    expect(snap.locked).toBe(true);
    expect(snap.vphNearest).toBe(28800);
    expect(snap.ratePoints).toBeGreaterThanOrEqual(8);
  });

  it('a gaining watch has u decreasing with slope -rate/86400*nominal per beat', () => {
    const { beats } = run(3, 40, { rateSDay: 20, beatErrorMs: 0 });
    const pts = beats.filter((b) => b.status === 'accepted');
    const n = pts.length;
    const kbar = pts.reduce((s, b) => s + b.k, 0) / n;
    const ubar = pts.reduce((s, b) => s + b.uUs, 0) / n;
    let sku = 0;
    let skk = 0;
    for (const b of pts) {
      sku += (b.k - kbar) * (b.uUs - ubar);
      skk += (b.k - kbar) ** 2;
    }
    expect((sku / skk / 125000) * -86400).toBeCloseTo(20, 0);
    expect(sku / skk).toBeLessThan(0);
  });

  it('separates the parity clouds by the beat error', () => {
    const { beats } = run(4, 30, { beatErrorMs: 2 });
    const even = beats.filter((b) => b.parity === 0).map((b) => b.uUs);
    const odd = beats.filter((b) => b.parity === 1).map((b) => b.uUs);
    const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
    expect(Math.abs(mean(even) - mean(odd))).toBeGreaterThan(1900);
    expect(Math.abs(mean(even) - mean(odd))).toBeLessThan(2100);
  });

  it('reports the true rate when calibrated and a crystal-induced offset when not', () => {
    const base = { rateSDay: 5, beatErrorMs: 0.2 };
    const cal = run(5, 30, base, { ...CFG, xtalPpm: 10, calPpm: 10 }).m.snapshot({
      ...CFG,
      xtalPpm: 10,
      calPpm: 10,
    });
    expect(cal.rateSDay).toBeCloseTo(5, 0);
    const uncal = run(5, 30, base, { ...CFG, xtalPpm: 10 }).m.snapshot({ ...CFG, xtalPpm: 10 });
    expect(uncal.rateSDay).toBeCloseTo(5 - 0.864, 0);
  });

  it('does not lock without a verified timebase', () => {
    const cfg = { ...CFG, timebaseOk: false };
    const { m, beats } = run(6, 15, {}, cfg);
    expect(beats).toHaveLength(0);
    expect(m.snapshot(cfg).locked).toBe(false);
  });

  it('honours a manual vph and a mismatching one never locks', () => {
    const { m } = run(9, 12, {}, { ...CFG, vph: 21600 });
    expect(m.snapshot({ ...CFG, vph: 21600 }).locked).toBe(false);
  });

  it('missed beats leave gaps in k', () => {
    const { beats } = run(10, 30, { missedBeatProb: 0.2 });
    const gaps = beats.filter(
      (b, i) => i > 0 && b.status === 'accepted' && b.k - (beats[i - 1]?.k ?? 0) > 1,
    );
    expect(gaps.length).toBeGreaterThan(0);
  });

  it('converts between lift time and amplitude consistently', () => {
    const lift = liftTimeFromAmplitude(285, 28800, 51);
    expect(amplitudeFromLift(lift, 28800, 51)).toBeCloseTo(285, 3);
    expect(amplitudeFromLift(0, 28800, 51)).toBe(0);
  });

  it('reset restarts seq at 0 and drops the lock', () => {
    const { m } = run(11, 12, {});
    m.reset();
    expect(m.snapshot(CFG).locked).toBe(false);
    const o = m.advance(0.25, CFG);
    expect(o.beats).toHaveLength(0);
  });
});

describe('MechanicalModel beat state', () => {
  it('goes listening -> locking -> locked and is settled after 10 s of stretch', () => {
    const m = new MechanicalModel(createRng(1), { ...DEFAULT_MECHANICAL, ...QUIET });
    expect(m.snapshot(CFG).state).toBe('listening');
    const seen = new Set<string>();
    let settledAt = -1;
    for (let t = 0; t < 30; t += 0.25) {
      m.advance(0.25, CFG);
      const snap = m.snapshot(CFG);
      seen.add(snap.state);
      if (snap.settled && settledAt < 0) settledAt = t;
      if (snap.state === 'locked') expect(snap.stretchS).toBeGreaterThanOrEqual(5);
      expect(snap.rateValid).toBe(snap.stretchS >= 5 && snap.ratePoints >= 8);
    }
    expect([...seen]).toEqual(['listening', 'locking', 'locked']);
    const end = m.snapshot(CFG);
    expect(end.settled).toBe(true);
    expect(end.stretchS).toBeGreaterThan(10);
    expect(end.cuts).toBe(0);
    expect(end.lastCut).toBe('reset');
    // Lock after ~3 s acquisition + 10 s stretch.
    expect(settledAt).toBeGreaterThan(12);
    expect(settledAt).toBeLessThan(15);
  });

  it('goes to noWatch and counts a cut when the ticks stop, then recovers', () => {
    const m = new MechanicalModel(createRng(2), { ...DEFAULT_MECHANICAL, ...QUIET });
    for (let t = 0; t < 15; t += 0.25) m.advance(0.25, CFG);
    for (let t = 0; t < 5; t += 0.25) m.advance(0.25, { ...CFG, attached: false });
    const off = m.snapshot(CFG);
    expect(off.state).toBe('noWatch');
    expect(off.cuts).toBe(1);
    expect(off.lastCut).toBe('noWatch');
    expect(off.settled).toBe(false);
    expect(off.rateValid).toBe(false);
    for (let t = 0; t < 12; t += 0.25) m.advance(0.25, CFG);
    expect(m.snapshot(CFG).state).not.toBe('noWatch');
  });

  it('reset clears the counters', () => {
    const { m } = run(3, 15, {});
    m.reset();
    const snap = m.snapshot(CFG);
    expect([snap.cuts, snap.lastCut, snap.state, snap.stretchS]).toEqual([
      0,
      'reset',
      'listening',
      0,
    ]);
  });

  it('times on unlock, then hands over to drop after ~6 s when timingLandmark is 1', () => {
    const cfg = { ...CFG, timingLandmark: 1 };
    const m = new MechanicalModel(createRng(4), { ...DEFAULT_MECHANICAL, ...QUIET });
    let sawUnlock = false;
    for (let t = 0; t < 25; t += 0.25) {
      m.advance(0.25, cfg);
      const s = m.snapshot(cfg);
      if (s.timingSource === 'unlock' && s.state !== 'listening') sawUnlock = true;
    }
    const s = m.snapshot(cfg);
    expect(sawUnlock).toBe(true);
    expect(s.timingSource).toBe('drop');
    expect(s.handovers).toBe(1);
    expect(s.dropTimedBeats).toBeGreaterThan(50);
    expect(s.dropFallbacks).toBeGreaterThan(10);
    const unlock = run(4, 25, {}).m.snapshot(CFG);
    expect(unlock.timingSource).toBe('unlock');
    expect([unlock.handovers, unlock.dropTimedBeats, unlock.dropFallbacks]).toEqual([0, 0, 0]);
    expect(s.jitterUs).toBeLessThan(unlock.jitterUs);
  });

  it('switching the landmark restarts the fit', () => {
    const m = new MechanicalModel(createRng(5), { ...DEFAULT_MECHANICAL, ...QUIET });
    const drop = { ...CFG, timingLandmark: 1 };
    for (let t = 0; t < 25; t += 0.25) m.advance(0.25, drop);
    expect(m.snapshot(drop).timingSource).toBe('drop');
    m.advance(0.25, CFG);
    expect(m.snapshot(CFG).timingSource).toBe('unlock');
    expect(m.snapshot(CFG).avgLong.samples).toBeLessThan(3);
  });

  it('computes the beat-error angle from amplitude, BE and A/h', () => {
    expect(beatErrorAngle(300, 1, 28800)).toBeCloseTo(300 * Math.PI * 4 * 0.001, 6);
    const { m } = run(6, 40, { beatErrorMs: 1.2, amplitudeDeg: 280 });
    const s = m.snapshot(CFG);
    expect(s.beatErrorAngleValid).toBe(true);
    expect(s.beatErrorAngleDeg).toBeCloseTo(
      beatErrorAngle(s.amplitudeDeg, s.beatErrorMs, s.vphNearest),
      6,
    );
    expect(s.avgLong.beatErrorAngleValid).toBe(true);
    expect(s.avgLong.beatErrorAngleDeg).toBeGreaterThan(3);
    expect(s.avgLong.beatErrorAngleDeg).toBeLessThan(6);
  });

  it('settleS keeps the start of a stretch out of the rolling means', () => {
    const run2 = (settleS: number) => {
      const cfg = { ...CFG, settleS };
      const m = new MechanicalModel(createRng(7), { ...DEFAULT_MECHANICAL, ...QUIET });
      for (let t = 0; t < 12; t += 0.25) m.advance(0.25, cfg);
      return m.snapshot(cfg).avgLong.samples;
    };
    expect(run2(0)).toBeGreaterThan(0);
    expect(run2(30)).toBe(0);
  });

  it('gives the uncertainty and spread only once the span holds enough windows', () => {
    const short = run(8, 40, {}).m.snapshot(CFG).avgLong;
    expect(short.rateValid).toBe(true);
    expect(short.rateUncertaintySDay).toBeNull();
    expect(short.rateP5SDay).toBeNull();
    const cfg = { ...CFG, avgS: 30 };
    const long = run(8, 60, { rateWanderSDay: 1 }, cfg).m.snapshot(cfg).avgLong;
    expect(long.rateUncertaintySDay).toBeGreaterThan(0);
    expect(long.rateP5SDay).not.toBeNull();
    expect(long.rateP95SDay).not.toBeNull();
    expect(long.rateP5SDay as number).toBeLessThanOrEqual(long.rateP95SDay as number);
    expect(long.rateSDay).toBeGreaterThanOrEqual((long.rateP5SDay as number) - 2);
  });

  it('counts the beats of the span and the shape windows', () => {
    const cfg = { ...CFG, timingLandmark: 1 };
    const s = run(9, 40, {}, cfg).m.snapshot(cfg).avgLong;
    expect(s.beatsExpected).toBeGreaterThan(70);
    expect(s.beatsUsed).toBeGreaterThan(0);
    expect(s.beatsUsed).toBeLessThanOrEqual(s.beatsExpected);
    expect(s.windowsTotal).toBeGreaterThanOrEqual(5);
    expect(s.windowsUsed).toBeGreaterThan(0);
    expect(s.windowsUsed).toBeLessThanOrEqual(s.windowsTotal);
    const missed = run(9, 40, { missedBeatProb: 0.2 }, cfg).m.snapshot(cfg).avgLong;
    expect(missed.beatsUsed).toBeLessThan(missed.beatsExpected);
  });

  it('zeroes the support counters while the rate is invalid', () => {
    const m = new MechanicalModel(createRng(9), { ...DEFAULT_MECHANICAL, ...QUIET });
    for (let t = 0; t < 2; t += 0.25) m.advance(0.25, CFG);
    const s = m.snapshot(CFG).avgLong;
    expect(s.rateValid).toBe(false);
    expect([s.beatsUsed, s.beatsExpected]).toEqual([0, 0]);
    expect([s.rateUncertaintySDay, s.rateP5SDay, s.rateP95SDay]).toEqual([null, null, null]);
  });

  it('reports the per-side amplitudes with the drop landmark only', () => {
    const drop = { ...CFG, timingLandmark: 1 };
    const d = run(10, 40, { amplitudeDeg: 280 }, drop).m.snapshot(drop);
    expect(d.amplitudeTickDeg).toBeGreaterThan(250);
    expect(d.amplitudeTockDeg).toBeGreaterThan(250);
    expect(d.amplitudeWindows.used).toBeGreaterThan(0);
    expect(d.amplitudeWindows.used).toBe(d.avgLong.windowsUsed);
    expect(d.amplitudeWindows.total).toBe(d.avgLong.windowsTotal);
    const u = run(10, 40, { amplitudeDeg: 280 }).m.snapshot(CFG);
    expect(u.amplitudeTickDeg).toBeNull();
    expect(u.amplitudeTockDeg).toBeNull();
    expect(u.amplitudeWindows.used).toBe(0);
  });

  it('signs the beat error with the Tick label and names its source', () => {
    const unlock = run(11, 30, { beatErrorMs: 1 }).m.snapshot(CFG);
    expect(unlock.beatErrorValid).toBe(true);
    expect(unlock.beatErrorSignedMs).toBeCloseTo(unlock.beatErrorMs, 6);
    expect(unlock.beatErrorSource).toBe('unlock');
    const drop = { ...CFG, timingLandmark: 1 };
    const m = new MechanicalModel(createRng(11), { ...DEFAULT_MECHANICAL, ...QUIET });
    for (let t = 0; t < 30; t += 0.25) m.advance(0.25, drop);
    expect(m.snapshot(drop).beatErrorSignedMs).toBeGreaterThan(0);
    // The side that was late flips: the label holds, so the sign turns negative.
    m.params.beatErrorMs = -1;
    for (let t = 0; t < 30; t += 0.25) m.advance(0.25, drop);
    const flipped = m.snapshot(drop);
    expect(flipped.beatErrorValid).toBe(true);
    expect(flipped.beatErrorSignedMs).toBeLessThan(0);
    expect(Math.abs(flipped.beatErrorSignedMs)).toBeCloseTo(flipped.beatErrorMs, 6);
  });

  it('reports analysis off with every reading invalid and the lock still live', () => {
    const cfg = { ...CFG, analysis: 'off' as const, timingLandmark: 1 };
    const s = run(12, 30, {}, cfg).m.snapshot(cfg);
    expect(s.analysis).toBe('off');
    expect(s.locked).toBe(true);
    expect(s.vphNearest).toBe(28800);
    expect(s.state).toBe('locked');
    expect([s.rateValid, s.beatErrorValid, s.amplitudeValid]).toEqual([false, false, false]);
    expect([s.rateSDay, s.beatErrorMs, s.amplitudeDeg, s.stretchS]).toEqual([0, 0, 0, 0]);
    expect(s.avgLong).toMatchObject({ rateValid: false, beatsExpected: 0, windowsTotal: 0 });
    expect(s.amplitudeTickDeg).toBeNull();
  });
});
