/**
 * Pure helpers for the quartz panel: pulse residuals from a linear fit and
 * headline-rate / status-text selection from a {@link DspQuartz} snapshot.
 *
 * Motor mode in the `repeat` run mode (the firmware default) restarts the
 * measurement at every gate. Once one has completed the snapshot says
 * `headline: 'last'`; the panel then shows that last complete result (rate,
 * inhibition, period), which only changes when the next gate completes, and
 * uses the running measurement for progress only, as the stand's OLED does.
 */
import type {
  DspQuartz,
  DspQuartzPulse,
  QuartzInhibitionStatus,
  QuartzStateName,
} from '@/protocol/types';
import { fmtFixed, fmtRate } from './format';
import { linearFit } from './tickTock';

/** One residual point of the pulse chart. */
export interface PulseResidual {
  /** Pulse sequence number. */
  seq: number;
  /** Leading-edge time (s since the measurement started). */
  tS: number;
  /** Residual of tS against the fitted line tS = a + b*seq (µs). */
  resUs: number;
  /** Leading-spike polarity. */
  polarity: 1 | -1;
}

/**
 * Residuals of pulse times against a least-squares line over the pulse
 * sequence number. A jump of the inhibition circuit shows as a step; the
 * polarity offset of the two coil halves as two parallel bands.
 * @param pulses Pulses of ONE measurement, ordered by sequence.
 * @returns Residuals (empty with fewer than 3 pulses).
 */
export function pulseResiduals(pulses: readonly DspQuartzPulse[]): PulseResidual[] {
  if (pulses.length < 3) return [];
  const fit = linearFit(
    pulses.map((p) => p.sequence),
    pulses.map((p) => p.tS),
  );
  if (!fit) return [];
  return pulses.map((p) => ({
    seq: p.sequence,
    tS: p.tS,
    resUs: (p.tS - (fit.intercept + fit.slope * p.sequence)) * 1e6,
    polarity: p.polarity,
  }));
}

/** Rates (s/d, + = gaining) selected for the active quartz mode. */
export interface QuartzRates {
  /** Headline, calibrated (motor: with inhibition). */
  headline: number;
  /** Raw oscillator rate without inhibition, calibrated. */
  raw: number;
  /** Headline against the board clock (no sample-clock correction). */
  uncal: number;
  /** The headline is meaningful. */
  valid: boolean;
}

/**
 * Removes a sample-clock correction from a calibrated rate (the inverse of
 * the firmware's `cal = (uncal + 86400)·(1 + ppm·1e-6) − 86400`).
 * @param cal Calibrated rate (s/d).
 * @param ppm Correction it carries.
 */
export function uncalibrate(cal: number, ppm: number): number {
  return (cal + 86400) / (1 + ppm * 1e-6) - 86400;
}

/**
 * Picks headline / raw / uncal rates for the snapshot's mode. In motor mode
 * with `headline: 'last'` they come from the last complete result.
 * @param q Quartz snapshot.
 * @returns Rates, or null in mechanical mode.
 */
export function quartzRates(q: DspQuartz): QuartzRates | null {
  if (q.mode === 'motor' && q.headline === 'last' && q.last) {
    const l = q.last;
    return {
      headline: l.rateSDay,
      raw: l.rateWithoutSDay,
      uncal: uncalibrate(l.rateSDay, l.calPpm),
      valid: l.rateValid,
    };
  }
  if (q.mode === 'motor' && q.motor) {
    return {
      headline: q.motor.rateWithSDay,
      raw: q.motor.rateWithoutSDay,
      uncal: q.motor.rateWithUncalSDay,
      valid: q.rateValid && q.motor.valid,
    };
  }
  const d = q.mode === 'lcd' ? q.lcd : q.mode === 'fork' ? q.fork : null;
  if (!d) return null;
  return {
    headline: d.rateSDay,
    raw: d.rateSDay,
    uncal: d.rateUncalSDay,
    valid: q.rateValid && d.valid,
  };
}

/** Short label for the measurement state chip. */
export const QUARTZ_STATE_LABEL: Record<QuartzStateName, string> = {
  idle: 'Idle',
  waitTimebase: 'Checking clock',
  unsupportedRate: 'Unsupported rate',
  acquiring: 'Acquiring',
  measuring: 'Measuring',
  done: 'Done',
};

/**
 * Human text for the motor inhibition status.
 * @param s Status from the firmware.
 */
export function inhibitionText(s: QuartzInhibitionStatus): string {
  switch (s) {
    case 'none':
      return 'Not enough pulses yet';
    case 'no_jump_long_gate':
      return 'Rate (no inhibition detected)';
    case 'may_include_inhibition':
      return 'Raw rate, may include inhibition: try a longer gate';
    case 'need_one_more_cycle':
      return 'Raw rate, need one more inhibition cycle';
    case 'correction_pending':
      return 'Correcting: waiting for the next pulse';
    case 'corrected':
      return 'Rate corrected for inhibition';
  }
}

/**
 * Validates a custom motor gate.
 * @param s Candidate gate (s).
 * @returns True for 0 (until two inhibition events) or an integer 3..960.
 */
export function isValidGate(s: number): boolean {
  return Number.isInteger(s) && (s === 0 || (s >= 3 && s <= 960));
}

/** What the motor tiles describe: the last complete result or the running one. */
export interface QuartzDisplay {
  /** The values come from `last` (repeat run mode, after the first result). */
  fromLast: boolean;
  /** Inhibition status to show. */
  inhibition: QuartzInhibitionStatus;
  /** Inhibition period (s); 0 when none is known. */
  inhibitionPeriodS: number;
  /** Pulses behind the result. */
  pulses: number;
  /** Length of the measurement behind the result (s). */
  lengthS: number;
}

/**
 * Selects the motor result the panel shows.
 * @param q Snapshot (motor mode).
 * @returns The display values, or null outside motor mode.
 */
export function quartzDisplay(q: DspQuartz): QuartzDisplay | null {
  if (q.mode !== 'motor') return null;
  if (q.headline === 'last' && q.last) {
    return {
      fromLast: true,
      inhibition: q.last.inhibition,
      inhibitionPeriodS: q.last.inhibitionPeriodS,
      pulses: q.last.pulses,
      lengthS: q.last.elapsedS,
    };
  }
  const m = q.motor;
  if (!m) return null;
  return {
    fromLast: false,
    inhibition: m.inhibition,
    inhibitionPeriodS: m.inhibitionPeriodValid ? m.inhibitionPeriodS : 0,
    pulses: m.pulses,
    lengthS: q.elapsedS,
  };
}

/** Progress of the running motor measurement towards its gate. */
export interface GateProgress {
  /** 0..100, or null for an open-ended run (continuous). */
  percent: number | null;
  /** One-line description. */
  text: string;
}

/**
 * Progress of the running motor measurement: how far it is towards the gate
 * (a time, or the second inhibition event) and what happens there.
 * @param q Snapshot (motor mode).
 * @returns Progress, or null outside motor mode.
 */
export function gateProgress(q: DspQuartz): GateProgress | null {
  const m = q.motor;
  if (q.mode !== 'motor' || !m) return null;
  const run = q.runMode;
  const secs = (s: number): string => `${Math.round(s)} s`;
  if (run === 'continuous') {
    return { percent: null, text: `Continuous: ${secs(q.elapsedS)} · ${m.pulses} pulses` };
  }
  if (q.state === 'done') {
    return { percent: 100, text: 'Done: press Restart for a new measurement' };
  }
  const head = run === 'repeat' ? 'Next result' : 'Gate';
  if (q.gateS > 0) {
    return {
      percent: Math.min(100, (q.elapsedS / q.gateS) * 100),
      text: `${head}: ${secs(q.elapsedS)} of ${secs(q.gateS)} · ${m.pulses} pulses`,
    };
  }
  return {
    percent: Math.min(100, (Math.min(m.events, 2) / 2) * 100),
    text: `${head} after 2 inhibition events (${Math.min(m.events, 2)} seen) · ${secs(q.elapsedS)} · ${m.pulses} pulses`,
  };
}

/**
 * Whether the gate is too short to ever correct for inhibition: the last
 * result of a timed gate still lacked a second inhibition event, or the gate
 * is shorter than two periods of an inhibition the firmware has seen.
 * @param q Snapshot (motor mode).
 */
export function gateTooShort(q: DspQuartz): boolean {
  if (q.mode !== 'motor' || q.gateS <= 0 || q.runMode === 'continuous') return false;
  const period =
    q.last?.inhibitionPeriodS || (q.motor?.inhibitionPeriodValid ? q.motor.inhibitionPeriodS : 0);
  if (period > 0 && q.gateS < 2 * period) return true;
  const s = q.last?.inhibition;
  return s === 'need_one_more_cycle' || s === 'may_include_inhibition';
}

/** One row of the quartz detail table: label, value, optional tone. */
export interface DetailRow {
  label: string;
  value: string;
  tone?: 'good' | 'warn' | 'bad';
}

/**
 * Every detail field of the active quartz mode (the example app's detail
 * grid), for the troubleshooting table.
 * @param q Snapshot.
 * @returns Rows; empty in mechanical mode.
 */
export function quartzDetailRows(q: DspQuartz): DetailRow[] {
  const rows: DetailRow[] = [];
  const m = q.motor;
  const l = q.lcd;
  const f = q.fork;
  const uncal = (v: number): string => (q.calibrated ? ` (uncal ${fmtRate(v, true, 4)})` : '');
  if (m) {
    rows.push(
      {
        label: 'Rate with inhibition',
        value: m.valid
          ? `${fmtRate(m.rateWithSDay, true, 4)} s/d${uncal(m.rateWithUncalSDay)}`
          : '\u2014',
      },
      {
        label: 'Rate without (raw)',
        value: m.valid
          ? `${fmtRate(m.rateWithoutSDay, true, 4)} s/d${uncal(m.rateWithoutUncalSDay)}`
          : '\u2014',
      },
      {
        label: 'Inhibition status',
        value: m.inhibition,
        tone: m.inhibition === 'corrected' ? 'good' : m.inhibition === 'none' ? undefined : 'warn',
      },
      {
        label: 'Inhibition period',
        value: m.inhibitionPeriodValid
          ? `${fmtFixed(m.inhibitionPeriodS, 1)} s`
          : `not yet seen (span ${fmtFixed(m.spanS, 0)} / ${fmtFixed(m.noJumpSpanS, 0)} s)`,
      },
      {
        label: 'Inhibition events',
        value: `${m.events} (cycles used ${m.cyclesUsed}; jump > ${fmtFixed(m.jumpThresholdUs, 0)} \u00B5s)`,
      },
      {
        label: 'Jump last',
        value: m.jumpLastUs
          ? `${fmtFixed(m.jumpLastUs, 1)} \u00B5s \u00B7 n = ${m.jumpLastN} at 8192 Hz`
          : '\u2014',
      },
      {
        label: 'Jump mean',
        value: m.jumpMeanUs
          ? `${fmtFixed(m.jumpMeanUs, 1)} \u00B5s \u00B7 n = ${m.jumpMeanN}`
          : '\u2014',
      },
      { label: 'Pulses (in fit)', value: `${m.pulses} (${m.fitPulses})` },
      {
        label: 'Step / span',
        value: `${m.stepS ? `${fmtFixed(m.stepS, 1)} s` : '\u2014'} / ${fmtFixed(m.spanS, 1)} s`,
      },
      {
        label: 'Residual (jitter)',
        value: `${fmtFixed(m.residualRmsUs, 2)} \u00B5s rms`,
        tone: m.residualRmsUs > 2 ? 'warn' : undefined,
      },
      { label: 'Polarity offset', value: `${fmtFixed(m.polarityOffsetUs, 2)} \u00B5s` },
      {
        label: 'Peak SNR',
        value: fmtFixed(m.peakSnr, 1),
        tone: m.hintWeakSignal ? 'warn' : m.peakSnr ? 'good' : undefined,
      },
      {
        label: 'Noise \u03C3 / threshold',
        value: `${fmtFixed(m.noiseSigma, 0)} / ${fmtFixed(m.threshold, 0)} codes`,
      },
      {
        label: 'Extra / gated pulses',
        value: `${m.extraPulses} / ${m.gatedPulses}`,
        tone: m.extraPulses ? 'warn' : undefined,
      },
      { label: 'Timed lobe', value: m.secondLobe ? 'second' : 'first (reference)' },
      {
        label: 'Clipped (pulses)',
        value: m.clipped ? `yes (${m.clippedPulses})` : 'no',
        tone: m.clipped ? 'bad' : 'good',
      },
      { label: 'Refitting', value: m.rebuilding ? 'yes (rates are the last good result)' : 'no' },
    );
  } else if (l) {
    rows.push(
      {
        label: 'Status',
        value: l.status,
        tone: l.status === 'tracking' ? 'good' : l.status === 'unsupported_rate' ? 'bad' : 'warn',
      },
      { label: 'Rate', value: l.valid ? `${fmtRate(l.rateSDay, true, 4)} s/d` : '\u2014' },
      {
        label: 'Rate uncal',
        value: l.valid ? `${fmtRate(l.rateUncalSDay, true, 4)} s/d` : '\u2014',
      },
      { label: 'Pattern f0', value: l.f0Hz ? `${l.f0Hz} Hz` : '\u2014' },
      { label: 'Harmonics k', value: l.harmonics.length ? l.harmonics.join(', ') : '\u2014' },
      { label: 'Phase blocks', value: String(l.blocks) },
      { label: 'Retries', value: String(l.retries), tone: l.retries ? 'warn' : undefined },
      { label: 'Clipped', value: l.clipped ? 'yes' : 'no', tone: l.clipped ? 'bad' : 'good' },
      { label: 'Note', value: 'LCD cannot see inhibition' },
    );
  } else if (f) {
    rows.push(
      { label: 'Rate', value: f.valid ? `${fmtRate(f.rateSDay, true, 4)} s/d` : '\u2014' },
      {
        label: 'Rate uncal',
        value: f.valid ? `${fmtRate(f.rateUncalSDay, true, 4)} s/d` : '\u2014',
      },
      { label: 'Nominal', value: `${fmtFixed(f.fNomHz, 3)} Hz` },
      { label: 'Phase blocks', value: String(f.blocks) },
      { label: 'Clipped', value: f.clipped ? 'yes' : 'no', tone: f.clipped ? 'bad' : 'good' },
    );
  }
  if (q.mode === 'mechanical') return rows;
  rows.push(
    { label: 'Elapsed', value: `${fmtFixed(q.elapsedS, 1)} s` },
    {
      label: 'Capture rate / timebase',
      value: `${q.sourceHz} Hz / ${q.timebaseOk ? 'ok' : 'unverified'}`,
      tone: q.timebaseOk ? 'good' : 'warn',
    },
    {
      label: 'Calibration',
      value: q.calibrated ? `${fmtFixed(q.calPpm, 3)} ppm (${q.calSource})` : 'none (UNCALIBRATED)',
      tone: q.calibrated ? 'good' : 'bad',
    },
    {
      label: 'Sample-loss restarts',
      value: String(q.sampleLossRestarts),
      tone: q.sampleLossRestarts ? 'warn' : undefined,
    },
    { label: 'Measurement id', value: String(q.measurementId) },
  );
  return rows;
}

/** One row of the recent-pulse table. */
export interface PulseRow {
  seq: number;
  tS: string;
  /** Interval to the previous pulse (s), or a dash when not consecutive. */
  dtS: string;
  polarity: '+' | '\u2212';
  snr: string;
  flags: string;
}

/**
 * The newest pulses as table rows, newest first (the example app's
 * "recent pulses" table).
 * @param pulses Pulses of one measurement, ordered by sequence.
 * @param max Rows.
 */
export function recentPulseRows(pulses: readonly DspQuartzPulse[], max = 16): PulseRow[] {
  const out: PulseRow[] = [];
  for (let i = pulses.length - 1; i >= 0 && out.length < max; i--) {
    const p = pulses[i];
    if (!p) continue;
    const prev = pulses[i - 1];
    const dt = prev && prev.sequence === p.sequence - 1 ? (p.tS - prev.tS).toFixed(6) : '\u2014';
    const flags = [p.clipped ? 'clip' : '', p.extras ? `+${p.extras}` : '', p.closed ? '' : 'open']
      .filter(Boolean)
      .join(' ');
    out.push({
      seq: p.sequence,
      tS: p.tS.toFixed(6),
      dtS: dt,
      polarity: p.polarity > 0 ? '+' : '\u2212',
      snr: p.snr.toFixed(1),
      flags,
    });
  }
  return out;
}
