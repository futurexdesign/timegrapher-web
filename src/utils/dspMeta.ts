/**
 * Typed metadata table for the firmware DSP blocks, mirroring
 * `src/dsp_blocks.cpp` (block / param names, group) and the `patchState`
 * validation in `dsp_graph.cpp` / `beat_analysis.cpp` (ranges). The UI renders
 * every block card from this table; the device's `caps.pipeline` (group) and
 * `caps.blocks` (presence) take precedence when available.
 */
import type { DspBlockKey, DspStatePatch, PipelineNode } from '@/protocol/types';

/** How a parameter is edited. */
export type ParamKind = 'slider' | 'select' | 'combo' | 'switch' | 'readonly';

/** Block group: analysis taps never modify audio; process blocks do. */
export type BlockGroup = 'analysis' | 'process';

/** One option of a `select` parameter. */
export interface ParamOption {
  /** Numeric wire value. */
  value: number;
  /** Display name. */
  title: string;
}

/** Metadata for one block parameter. */
export interface ParamMeta {
  /** Wire key (camelCase) in `params`. */
  key: string;
  /** Human label. */
  label: string;
  /** Unit suffix ('' when unitless). */
  unit: string;
  /** Control kind. */
  kind: ParamKind;
  /** Inclusive minimum (slider; also the validation bound). */
  min?: number;
  /** Inclusive maximum. */
  max?: number;
  /** Slider step. */
  step?: number;
  /** Options for `select`. */
  options?: ParamOption[];
  /** Firmware default (used by "reset to default"). */
  default: number;
  /** True when `patchState` ignores writes (live telemetry). */
  readOnly: boolean;
  /** Short help text. */
  help: string;
}

/** Metadata for one DSP block. */
export interface BlockMeta {
  /** Block key. */
  key: DspBlockKey;
  /** Card title. */
  title: string;
  /** One-paragraph user description. */
  description: string;
  /** Fallback group (device `caps.pipeline` wins). */
  group: BlockGroup;
  /** Processing order within the group (from the firmware node table). */
  order: number;
  /** Parameters in display order. */
  params: ParamMeta[];
}

/** Filter preset names shared by the listening and detection filters. */
export const PRESET_OPTIONS: ParamOption[] = [
  { value: 0, title: 'Bypass' },
  { value: 1, title: 'Wide (~160 Hz - 16 kHz)' },
  { value: 2, title: 'Medium (~400 Hz - 12 kHz)' },
  { value: 3, title: 'Narrow (~800 Hz - 8 kHz)' },
];

/** Landmarks offered for the beatRate.timingLandmark select. */
export const TIMING_LANDMARK_OPTIONS: ParamOption[] = [
  { value: 0, title: 'Unlock' },
  { value: 1, title: 'Drop' },
];

/** Common movement rates (A/h) offered for the beatRate.vph select; 0 = auto. */
export const VPH_OPTIONS: ParamOption[] = [
  { value: 0, title: 'Auto' },
  { value: 14400, title: '14 400' },
  { value: 18000, title: '18 000' },
  { value: 19800, title: '19 800' },
  { value: 21600, title: '21 600' },
  { value: 25200, title: '25 200' },
  { value: 28800, title: '28 800' },
  { value: 36000, title: '36 000' },
];

const presetParam = (what: string): ParamMeta => ({
  key: 'preset',
  label: 'Passband',
  unit: '',
  kind: 'select',
  min: 0,
  max: 3,
  options: PRESET_OPTIONS,
  default: 0,
  readOnly: false,
  help: `Bandwidth of the ${what}. Narrower removes more noise but can soften the tick.`,
});

/** Metadata for every block, in firmware pipeline order (process chain, then taps). */
export const BLOCK_META: Record<DspBlockKey, BlockMeta> = {
  notch: {
    key: 'notch',
    title: 'Mains notch',
    group: 'process',
    order: 1,
    description:
      'A narrow notch filter that removes mains hum at 50 or 60 Hz from the audio. Enable it if you see a steady low-frequency buzz in the spectrum or a raised noise floor; pick the frequency of your local mains.',
    params: [
      {
        key: 'hz',
        label: 'Mains frequency',
        unit: 'Hz',
        kind: 'select',
        min: 50,
        max: 60,
        options: [
          { value: 50, title: '50 Hz' },
          { value: 60, title: '60 Hz' },
        ],
        default: 60,
        readOnly: false,
        help: 'Only 50 or 60 Hz are accepted.',
      },
    ],
  },
  filterBank: {
    key: 'filterBank',
    title: 'Filter bank (IIR)',
    group: 'process',
    order: 2,
    description:
      'Cascaded high-pass and low-pass filters that trim rumble and hiss around the watch tick. Start with Wide and narrow it only if noise still hides the ticks. Choosing Bypass turns the block off.',
    params: [presetParam('high-pass / low-pass pair')],
  },
  firBank: {
    key: 'firBank',
    title: 'FIR bank',
    group: 'process',
    order: 3,
    description:
      'A 64-tap linear-phase band-pass with the same presets as the filter bank. It does not distort timing between frequencies, at the cost of a little more CPU. Use it instead of, or after, the IIR filter for the cleanest tick shape.',
    params: [presetParam('FIR band-pass')],
  },
  softGate: {
    key: 'softGate',
    title: 'Soft gate',
    group: 'process',
    order: 4,
    description:
      'Opens instantly on a tick and then fades the signal down towards a floor between ticks, so the quiet gaps between beats stay quiet. Useful for listening and for noisy rooms; it does not affect the timing analysis taps.',
    params: [
      {
        key: 'floorDb',
        label: 'Floor',
        unit: 'dB',
        kind: 'slider',
        min: -60,
        max: 0,
        step: 1,
        default: -12,
        readOnly: false,
        help: 'Gain applied between ticks.',
      },
      {
        key: 'attackMs',
        label: 'Attack',
        unit: 'ms',
        kind: 'slider',
        min: 0.1,
        max: 50,
        step: 0.1,
        default: 1,
        readOnly: false,
        help: 'How fast the gate opens on a tick.',
      },
      {
        key: 'releaseMs',
        label: 'Release',
        unit: 'ms',
        kind: 'slider',
        min: 1,
        max: 500,
        step: 1,
        default: 40,
        readOnly: false,
        help: 'How fast the gate closes after a tick.',
      },
    ],
  },
  gain: {
    key: 'gain',
    title: 'Gain',
    group: 'process',
    order: 5,
    description:
      'Fixed make-up gain for quiet pickups. Raise it until ticks are clearly visible without clipping; use the AGC instead if the level changes between watches.',
    params: [
      {
        key: 'db',
        label: 'Gain',
        unit: 'dB',
        kind: 'slider',
        min: -40,
        max: 40,
        step: 0.5,
        default: 0,
        readOnly: false,
        help: 'Make-up gain, -40..+40 dB.',
      },
    ],
  },
  agc: {
    key: 'agc',
    title: 'Auto gain (AGC)',
    group: 'process',
    order: 6,
    description:
      'A slow peak follower that adjusts gain (within plus or minus 12 dB) so tick peaks sit near a target level. Handy when swapping watches with different loudness. Choose a longer time constant to avoid pumping.',
    params: [
      {
        key: 'target',
        label: 'Target peak',
        unit: 'FS',
        kind: 'slider',
        min: 0.01,
        max: 1,
        step: 0.01,
        default: 0.35,
        readOnly: false,
        help: 'Desired tick peak as a fraction of full scale (above 0, up to 1).',
      },
      {
        key: 'tauS',
        label: 'Time constant',
        unit: 's',
        kind: 'slider',
        min: 0.05,
        max: 30,
        step: 0.05,
        default: 1.5,
        readOnly: false,
        help: 'Follower speed; larger is slower.',
      },
      {
        key: 'gainDb',
        label: 'Live gain',
        unit: 'dB',
        kind: 'readonly',
        default: 0,
        readOnly: true,
        help: 'Gain the AGC is applying right now.',
      },
    ],
  },
  limiter: {
    key: 'limiter',
    title: 'Limiter',
    group: 'process',
    order: 7,
    description:
      'A hard clamp at full scale just before the audio is quantised to 24 bit. It protects the USB output from overs; the limiter counter in the meters shows how often it acted. Leave it on.',
    params: [],
  },
  levelMeter: {
    key: 'levelMeter',
    title: 'Level meter',
    group: 'analysis',
    order: 0,
    description:
      'Measures peak and RMS level of the raw input (pre) and of the final output after the filtering chain (post). Drives the meters at the top of this page and the clip counter.',
    params: [],
  },
  spectrum: {
    key: 'spectrum',
    title: 'Spectrum',
    group: 'analysis',
    order: 2,
    description:
      'A 512-point FFT of the raw input that finds the strongest tonal peaks. Use it to spot hum, whine or the tick resonance and decide where to set the filters. It costs some CPU, so it is off by default.',
    params: [
      {
        key: 'stride',
        label: 'Block stride',
        unit: 'blocks',
        kind: 'slider',
        min: 1,
        max: 16,
        step: 1,
        default: 1,
        readOnly: false,
        help: 'Analyse every Nth block; higher saves CPU.',
      },
    ],
  },
  detectFilter: {
    key: 'detectFilter',
    title: 'Detection filter',
    group: 'analysis',
    order: 1,
    description:
      'Filters the signal used to detect ticks without changing the USB audio. Use the mains notch to remove hum and a narrower passband if noise still hides the ticks.',
    params: [
      {
        key: 'notchHz',
        label: 'Mains notch',
        unit: 'Hz',
        kind: 'select',
        options: [
          { value: 0, title: 'Off' },
          { value: 50, title: '50 Hz' },
          { value: 60, title: '60 Hz' },
        ],
        default: 0,
        readOnly: false,
        help: 'Choose the frequency of your local mains if you hear hum.',
      },
      {
        ...presetParam('detection filter'),
        default: 1,
      },
    ],
  },
  noiseFloor: {
    key: 'noiseFloor',
    title: 'Noise floor',
    group: 'analysis',
    order: 3,
    description:
      'Tracks the background noise level between ticks. The tick detector and the soft gate work relative to it, so it adapts to quiet and noisy rooms automatically.',
    params: [],
  },
  eventDetect: {
    key: 'eventDetect',
    title: 'Tick detector',
    group: 'analysis',
    order: 4,
    description:
      'Finds tick events: a sound opens an event when it exceeds the noise floor by the threshold factor. Lower the threshold for faint ticks; raise it if noise causes false events. Pre-roll and tail set how much audio is kept around each event.',
    params: [
      {
        key: 'threshold',
        label: 'Threshold',
        unit: 'x noise',
        kind: 'slider',
        min: 1,
        max: 100,
        step: 0.5,
        default: 6,
        readOnly: false,
        help: 'Detect when the signal exceeds noise floor times this.',
      },
      {
        key: 'prerollMs',
        label: 'Pre-roll',
        unit: 'ms',
        kind: 'slider',
        min: 0,
        max: 100,
        step: 1,
        default: 25,
        readOnly: false,
        help: 'Audio kept before the trigger.',
      },
      {
        key: 'tailMs',
        label: 'Tail',
        unit: 'ms',
        kind: 'slider',
        min: 1,
        max: 200,
        step: 1,
        default: 25,
        readOnly: false,
        help: 'Audio kept after the event.',
      },
      {
        key: 'detectSource',
        label: 'Detect on',
        unit: '',
        kind: 'select',
        min: 0,
        max: 1,
        options: [
          { value: 0, title: 'Raw signal' },
          { value: 1, title: '1.5 kHz envelope' },
        ],
        default: 0,
        readOnly: false,
        help: "What opens a tick event. The 1.5 kHz envelope ignores mains hum and rumble but reacts seconds later when the watch is lifted; for hum, prefer the detection filter's mains notch. Changing it drops the event in progress.",
      },
    ],
  },
  eventLog: {
    key: 'eventLog',
    title: 'Event log',
    group: 'analysis',
    order: 5,
    description:
      'Keeps a ring of the last 32 detected events (rise, SNR, energy) for diagnostics. Turn it on when troubleshooting detection.',
    params: [],
  },
  beatRate: {
    key: 'beatRate',
    title: 'Beat analysis',
    group: 'analysis',
    order: 6,
    description:
      'Turns detected ticks into rate (s/d), beat error and amplitude. Set the beat rate and lift angle of the movement under test for correct amplitude; leave the rate on Auto to pick the nearest common beat rate.',
    params: [
      {
        key: 'liftAngle',
        label: 'Lift angle',
        unit: '°',
        kind: 'slider',
        min: 10,
        max: 90,
        step: 1,
        default: 51,
        readOnly: false,
        help: 'Used to compute amplitude; check the movement spec.',
      },
      {
        key: 'vph',
        label: 'Beat rate',
        unit: 'A/h',
        kind: 'combo',
        min: 3600,
        max: 72000,
        options: VPH_OPTIONS,
        default: 0,
        readOnly: false,
        help: 'Nominal alternations per hour: pick a common rate or type any whole number 3600..72000; 0 = auto.',
      },
      {
        key: 'windowS',
        label: 'Fit window',
        unit: 's',
        kind: 'slider',
        min: 2,
        max: 30,
        step: 1,
        default: 6,
        readOnly: false,
        help: 'Window for the rate / beat-error fit.',
      },
      {
        key: 'avgS',
        label: 'Average time',
        unit: 's',
        kind: 'slider',
        min: 1,
        max: 60,
        step: 1,
        default: 10,
        readOnly: false,
        help: 'Integration time of the long average (also on the OLED).',
      },
      {
        key: 'timingLandmark',
        label: 'Timing landmark',
        unit: '',
        kind: 'select',
        min: 0,
        max: 1,
        options: TIMING_LANDMARK_OPTIONS,
        default: 1,
        readOnly: false,
        help: 'Tick edge the rate is timed on. Drop (hybrid, the default) times on the unlock until the beat templates are learned (about 6 s), then on the drop for much lower jitter; per-side amplitudes and the signed beat error come with it. Changing it restarts the fit and the averages.',
      },
      {
        key: 'settleS',
        label: 'Settle time',
        unit: 's',
        kind: 'slider',
        min: 0,
        max: 60,
        step: 1,
        default: 0,
        readOnly: false,
        help: 'After a cut, the first seconds of the new stretch are kept out of the rolling averages. Instant values are not affected.',
      },
      {
        key: 'knockRatio',
        label: 'Knock gate',
        unit: '\u00D7',
        kind: 'combo',
        min: 1.2,
        max: 20,
        options: [
          { value: 0, title: 'Off' },
          { value: 2.3, title: '2.3 (default)' },
          { value: 3, title: '3' },
          { value: 5, title: '5' },
        ],
        default: 2.3,
        readOnly: false,
        help: 'Refuses an event louder than this multiple of the recent ticks (a knock or handling thump, not a tick); 0 = off, else 1.2..20. Changing it forgets the history.',
      },
      {
        key: 'calPpm',
        label: 'Clock correction',
        unit: 'ppm',
        kind: 'readonly',
        default: 0,
        readOnly: true,
        help: 'Sample-clock correction in effect (+ = board clock fast). Change it on the Timebase page.',
      },
    ],
  },
};

/** Fallback static pipeline (firmware order) used when `caps.pipeline` is absent. */
export const STATIC_PIPELINE: PipelineNode[] = [
  { key: 'input', group: 'source', order: 0, inputs: [] },
  { key: 'levelMeter', group: 'analysis', order: 0, inputs: ['input', 'limiter'] },
  { key: 'spectrum', group: 'analysis', order: 2, inputs: ['input'] },
  { key: 'detectFilter', group: 'analysis', order: 1, inputs: ['input'] },
  { key: 'noiseFloor', group: 'analysis', order: 3, inputs: ['detectFilter'] },
  {
    key: 'eventDetect',
    group: 'analysis',
    order: 4,
    inputs: ['detectFilter', 'noiseFloor'],
  },
  { key: 'eventLog', group: 'analysis', order: 5, inputs: ['eventDetect'] },
  { key: 'beatRate', group: 'analysis', order: 6, inputs: ['eventDetect'] },
  { key: 'notch', group: 'process', order: 1, inputs: ['input'] },
  { key: 'filterBank', group: 'process', order: 2, inputs: ['notch'] },
  { key: 'firBank', group: 'process', order: 3, inputs: ['filterBank'] },
  { key: 'softGate', group: 'process', order: 4, inputs: ['firBank'] },
  { key: 'gain', group: 'process', order: 5, inputs: ['softGate'] },
  { key: 'agc', group: 'process', order: 6, inputs: ['gain'] },
  { key: 'limiter', group: 'process', order: 7, inputs: ['agc'] },
  { key: 'pcm24', group: 'sink', order: 8, inputs: ['limiter'] },
  { key: 'usb', group: 'sink', order: 9, inputs: ['pcm24'] },
];

/**
 * Looks up metadata for a block key.
 * @param key Block key.
 * @returns The metadata, or `undefined` for keys this UI does not know (newer firmware).
 */
export function blockMeta(key: string): BlockMeta | undefined {
  return (BLOCK_META as Record<string, BlockMeta | undefined>)[key];
}

/**
 * Uses the advertised graph or the fallback, omitting unsupported blocks.
 * Older firmware without the detection filter feeds the detector from raw input.
 * @param blocks Supported blocks from `caps.blocks`.
 * @param pipeline Graph from `caps.pipeline`, if available.
 */
export function pipelineForDevice(
  blocks: readonly string[],
  pipeline?: readonly PipelineNode[],
): PipelineNode[] {
  const present = new Set(blocks);
  const supported = (n: PipelineNode): boolean =>
    blockMeta(n.key) === undefined || present.has(n.key);
  if (pipeline?.length) return pipeline.filter(supported);
  const nodes = STATIC_PIPELINE.filter(supported);
  if (present.has('detectFilter')) return nodes;
  return nodes.map((n) =>
    n.inputs.includes('detectFilter')
      ? { ...n, inputs: n.inputs.map((key) => (key === 'detectFilter' ? 'input' : key)) }
      : n,
  );
}

/**
 * Effective group of a block: device `caps.pipeline` wins, else the table.
 * @param key Block key.
 * @param pipeline `caps.pipeline` if advertised.
 * @returns `'analysis'` or `'process'`, or `undefined` if unknown.
 */
export function blockGroup(key: string, pipeline?: PipelineNode[]): BlockGroup | undefined {
  const node = pipeline?.find((n) => n.key === key);
  if (node?.group === 'analysis' || node?.group === 'process') return node.group;
  return blockMeta(key)?.group;
}

/**
 * Blocks of one group that the device offers, in processing order.
 * @param group Group to list.
 * @param blocks `caps.blocks` (absent blocks are omitted).
 * @param pipeline `caps.pipeline` if advertised (provides group and order).
 */
export function blocksInGroup(
  group: BlockGroup,
  blocks: readonly string[],
  pipeline?: PipelineNode[],
): BlockMeta[] {
  const out: { meta: BlockMeta; order: number }[] = [];
  for (const key of blocks) {
    const meta = blockMeta(key);
    if (!meta || blockGroup(key, pipeline) !== group) continue;
    const order = pipeline?.find((n) => n.key === key)?.order ?? meta.order;
    out.push({ meta, order });
  }
  return out.sort((a, b) => a.order - b.order).map((e) => e.meta);
}

/**
 * Clamps a value to a parameter's range and snaps to its step.
 * @param p Param metadata.
 * @param v Raw value.
 */
export function clampParam(p: ParamMeta, v: number): number {
  let x = v;
  if (p.min !== undefined) x = Math.max(p.min, x);
  if (p.max !== undefined) x = Math.min(p.max, x);
  return x;
}

/**
 * Validates a typed value for a parameter against the firmware range.
 * `beatRate.vph` accepts 0 (auto) or an integer 3600..72000; other params
 * must lie within min..max.
 * @param p Param metadata.
 * @param v Candidate value.
 * @returns An error message, or `null` when valid.
 */
export function validateParam(p: ParamMeta, v: number): string | null {
  if (!Number.isFinite(v)) return 'Enter a number';
  if (p.key === 'vph') {
    if (!Number.isInteger(v)) return 'Whole number only';
    return v === 0 || (v >= 3600 && v <= 72000) ? null : 'Use 0 (auto) or 3600..72000';
  }
  if (p.key === 'knockRatio') {
    return v === 0 || (v >= 1.2 && v <= 20) ? null : 'Use 0 (off) or 1.2..20';
  }
  if ((p.min !== undefined && v < p.min) || (p.max !== undefined && v > p.max)) {
    return `Must be ${p.min ?? '-inf'}..${p.max ?? 'inf'}`;
  }
  return null;
}

/** One DSP preset: a whole-state patch applied in one `patchState`. */
export interface DspPreset {
  /** Stable id. */
  id: 'analysisOnly' | 'timingSoak' | 'processOff';
  /** Button label. */
  label: string;
  /** What it does. */
  help: string;
  /**
   * The patch for the blocks the device offers.
   * @param blocks `caps.blocks`.
   */
  patch(blocks: readonly string[]): DspStatePatch;
}

/** Keeps only the blocks the device offers. */
function only(
  blocks: readonly string[],
  entries: Record<string, { enabled: boolean }>,
): DspStatePatch['blocks'] {
  const out: Record<string, { enabled: boolean }> = {};
  for (const [k, v] of Object.entries(entries)) if (blocks.includes(k)) out[k] = v;
  return out;
}

/** The example app's DSP presets (docs/hid/example.html, "DSP state"). */
export const DSP_PRESETS: readonly DspPreset[] = [
  {
    id: 'analysisOnly',
    label: 'Analysis only',
    help: 'Bypass on; timing analysis and the limiter on; spectrum and every other process block off.',
    patch: (blocks) => ({
      bypass: true,
      blocks: only(blocks, {
        levelMeter: { enabled: true },
        noiseFloor: { enabled: true },
        eventDetect: { enabled: true },
        beatRate: { enabled: true },
        eventLog: { enabled: true },
        spectrum: { enabled: false },
        gain: { enabled: false },
        limiter: { enabled: true },
        filterBank: { enabled: false },
        firBank: { enabled: false },
        softGate: { enabled: false },
        notch: { enabled: false },
        agc: { enabled: false },
      }),
    }),
  },
  {
    id: 'timingSoak',
    label: 'Timing soak',
    help: 'Bypass on; the heavy process blocks and the spectrum FFT off, for long timing runs.',
    patch: (blocks) => ({
      bypass: true,
      blocks: only(blocks, {
        spectrum: { enabled: false },
        softGate: { enabled: false },
        agc: { enabled: false },
        firBank: { enabled: false },
        filterBank: { enabled: false },
        notch: { enabled: false },
        gain: { enabled: false },
      }),
    }),
  },
  {
    id: 'processOff',
    label: 'All process off',
    help: 'Bypass on; every process block and the spectrum off.',
    patch: (blocks) => {
      const entries: Record<string, { enabled: boolean }> = { spectrum: { enabled: false } };
      for (const m of Object.values(BLOCK_META)) {
        if (m.group === 'process') entries[m.key] = { enabled: false };
      }
      return { bypass: true, blocks: only(blocks, entries) };
    },
  },
];

/**
 * Adds the quartz engine's motor front end to a pipeline as a node of its
 * own. The firmware reports it in `getQuartz.filter`, not in `caps.pipeline`
 * (one more node would not fit the longest `hello` reply), so the app draws
 * it: `input` -> `motorFilter` -> `quartz`.
 * @param nodes Pipeline nodes.
 * @returns The nodes, with `motorFilter` when there is a `quartz` node.
 */
export function withMotorFilter(nodes: PipelineNode[]): PipelineNode[] {
  if (!nodes.some((n) => n.key === 'quartz') || nodes.some((n) => n.key === 'motorFilter')) {
    return nodes;
  }
  const out: PipelineNode[] = [];
  for (const n of nodes) {
    if (n.key === 'quartz') {
      out.push({ key: 'motorFilter', group: 'quartz', order: 0, inputs: ['input'] });
      out.push({ ...n, order: n.order + 1, inputs: [...n.inputs, 'motorFilter'] });
    } else {
      out.push(n);
    }
  }
  return out;
}
