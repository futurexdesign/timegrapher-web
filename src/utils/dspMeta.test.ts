/** Tests that the metadata table covers the firmware blocks and is self-consistent. */
import { describe, expect, it } from 'vitest';
import type { DspBlockKey } from '@/protocol/types';
import {
  BLOCK_META,
  STATIC_PIPELINE,
  blockGroup,
  blocksInGroup,
  pipelineForDevice,
  validateParam,
} from './dspMeta';

/** Sample `caps.blocks` as advertised by current firmware. */
const SAMPLE_CAPS_BLOCKS: DspBlockKey[] = [
  'levelMeter',
  'gain',
  'limiter',
  'filterBank',
  'eventDetect',
  'beatRate',
  'noiseFloor',
  'eventLog',
  'softGate',
  'notch',
  'agc',
  'firBank',
  'spectrum',
  'detectFilter',
];

describe('BLOCK_META', () => {
  it('covers every block in a sample caps.blocks list', () => {
    for (const k of SAMPLE_CAPS_BLOCKS) {
      expect(BLOCK_META[k], k).toBeDefined();
      expect(BLOCK_META[k].key).toBe(k);
      expect(BLOCK_META[k].description.length).toBeGreaterThan(20);
    }
  });

  it('has valid param definitions', () => {
    for (const b of Object.values(BLOCK_META)) {
      for (const p of b.params) {
        expect(p.readOnly).toBe(p.kind === 'readonly');
        if (p.kind === 'slider') {
          expect(p.min).toBeDefined();
          expect(p.max).toBeDefined();
          expect(p.step).toBeGreaterThan(0);
          expect(p.default).toBeGreaterThanOrEqual(p.min ?? 0);
          expect(p.default).toBeLessThanOrEqual(p.max ?? 0);
        }
        if (p.kind === 'select') {
          expect(p.options?.some((o) => o.value === p.default)).toBe(true);
        }
      }
    }
  });

  it('matches the firmware ranges and read-only flags', () => {
    const p = (b: DspBlockKey, k: string) => BLOCK_META[b].params.find((x) => x.key === k);
    expect([p('gain', 'db')?.min, p('gain', 'db')?.max]).toEqual([-40, 40]);
    expect([p('eventDetect', 'threshold')?.min, p('eventDetect', 'threshold')?.max]).toEqual([
      1, 100,
    ]);
    expect([p('softGate', 'releaseMs')?.min, p('softGate', 'releaseMs')?.max]).toEqual([1, 500]);
    expect([p('beatRate', 'liftAngle')?.min, p('beatRate', 'liftAngle')?.max]).toEqual([10, 90]);
    expect([p('agc', 'tauS')?.min, p('agc', 'tauS')?.max]).toEqual([0.05, 30]);
    expect(p('filterBank', 'preset')?.options?.map((o) => o.value)).toEqual([0, 1, 2, 3]);
    expect(p('notch', 'hz')?.options?.map((o) => o.value)).toEqual([50, 60]);
    expect(p('detectFilter', 'notchHz')).toMatchObject({
      kind: 'select',
      default: 0,
      options: [
        { value: 0, title: 'Off' },
        { value: 50, title: '50 Hz' },
        { value: 60, title: '60 Hz' },
      ],
    });
    expect(p('detectFilter', 'preset')).toMatchObject({ kind: 'select', default: 1 });
    expect(p('detectFilter', 'preset')?.options?.map((o) => o.value)).toEqual([0, 1, 2, 3]);
    for (const [b, k] of [
      ['agc', 'gainDb'],
      ['beatRate', 'calPpm'],
    ] as const) {
      expect(p(b, k)?.readOnly).toBe(true);
    }
  });
});

describe('groups', () => {
  it('prefers the device group and falls back to the table', () => {
    expect(blockGroup('gain')).toBe('process');
    expect(blockGroup('gain', [{ key: 'gain', group: 'analysis', order: 1, inputs: [] }])).toBe(
      'analysis',
    );
    expect(blockGroup('unknownBlock')).toBeUndefined();
  });

  it('lists present blocks in order, hiding absent ones', () => {
    const keys = blocksInGroup('process', ['agc', 'gain', 'notch', 'spectrum']).map((b) => b.key);
    expect(keys).toEqual(['notch', 'gain', 'agc']);
    expect(blocksInGroup('analysis', SAMPLE_CAPS_BLOCKS, STATIC_PIPELINE)[0]?.key).toBe(
      'levelMeter',
    );
  });
});

describe('pipelineForDevice', () => {
  it('keeps the detector and USB audio on separate branches', () => {
    const graph = pipelineForDevice(SAMPLE_CAPS_BLOCKS, STATIC_PIPELINE);
    const byKey = new Map(graph.map((node) => [node.key, node]));
    expect(byKey.get('detectFilter')).toMatchObject({ group: 'analysis', inputs: ['input'] });
    expect(byKey.get('noiseFloor')?.inputs).toEqual(['detectFilter']);
    expect(byKey.get('eventDetect')?.inputs).toEqual(['detectFilter', 'noiseFloor']);
    expect(byKey.get('notch')).toMatchObject({ group: 'process', inputs: ['input'] });
  });

  it('routes older devices without a detection filter from the raw input in the fallback', () => {
    const blocks = SAMPLE_CAPS_BLOCKS.filter((key) => key !== 'detectFilter');
    const graph = pipelineForDevice(blocks);
    expect(graph.some((node) => node.key === 'detectFilter')).toBe(false);
    expect(graph.find((node) => node.key === 'noiseFloor')?.inputs).toEqual(['input']);
    expect(graph.find((node) => node.key === 'eventDetect')?.inputs).toEqual(['input', 'noiseFloor']);
  });
});

describe('validateParam', () => {
  const vph = BLOCK_META.beatRate.params.find((x) => x.key === 'vph');
  it('accepts auto and 3600..72000 integers only', () => {
    if (!vph) throw new Error('vph missing');
    expect(validateParam(vph, 0)).toBeNull();
    expect(validateParam(vph, 21600)).toBeNull();
    expect(validateParam(vph, 3599)).not.toBeNull();
    expect(validateParam(vph, 72001)).not.toBeNull();
    expect(validateParam(vph, 21600.5)).not.toBeNull();
    expect(validateParam(vph, NaN)).not.toBeNull();
  });
});

describe('beatRate timing params', () => {
  it('offers timingLandmark as an Unlock / Drop select and settleS as a 0..60 s slider', () => {
    const land = BLOCK_META.beatRate.params.find((x) => x.key === 'timingLandmark');
    expect(land?.kind).toBe('select');
    expect(land?.options?.map((o) => o.title)).toEqual(['Unlock', 'Drop']);
    const settle = BLOCK_META.beatRate.params.find((x) => x.key === 'settleS');
    expect([settle?.kind, settle?.min, settle?.max, settle?.default]).toEqual(['slider', 0, 60, 0]);
  });

  it('has no matched filter block', () => {
    expect(Object.keys(BLOCK_META)).not.toContain('matchedFilter');
  });
});
