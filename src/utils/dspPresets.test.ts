/** Tests for the DSP presets, the app-drawn motor-filter node and the knock-gate validation. */
import { describe, expect, it } from 'vitest';
import type { PipelineNode } from '@/protocol/types';
import { blockMeta, DSP_PRESETS, validateParam, withMotorFilter } from './dspMeta';

const ALL = [
  'levelMeter',
  'noiseFloor',
  'eventDetect',
  'beatRate',
  'eventLog',
  'spectrum',
  'gain',
  'limiter',
  'filterBank',
  'firBank',
  'softGate',
  'notch',
  'agc',
  'detectFilter',
];

const preset = (id: string) => {
  const p = DSP_PRESETS.find((x) => x.id === id);
  if (!p) throw new Error(id);
  return p;
};

describe('DSP_PRESETS', () => {
  it('analysis only: bypass, timing on, process and spectrum off', () => {
    const p = preset('analysisOnly').patch(ALL);
    expect(p.bypass).toBe(true);
    expect(p.blocks?.beatRate).toEqual({ enabled: true });
    expect(p.blocks?.limiter).toEqual({ enabled: true });
    expect(p.blocks?.spectrum).toEqual({ enabled: false });
    expect(p.blocks?.agc).toEqual({ enabled: false });
  });
  it('all process off covers every process block', () => {
    const p = preset('processOff').patch(ALL);
    for (const k of ALL) {
      if (blockMeta(k)?.group === 'process')
        expect(p.blocks?.[k as 'gain']).toEqual({ enabled: false });
    }
    expect(p.blocks?.levelMeter).toBeUndefined();
  });
  it('only names blocks the device offers', () => {
    const p = preset('timingSoak').patch(['spectrum', 'gain']);
    expect(Object.keys(p.blocks ?? {}).sort()).toEqual(['gain', 'spectrum']);
  });
});

describe('withMotorFilter', () => {
  const nodes: PipelineNode[] = [
    { key: 'input', group: 'source', order: 0, inputs: [] },
    { key: 'quartz', group: 'quartz', order: 0, inputs: ['input'] },
  ];
  it('puts the motor filter between input and quartz', () => {
    const out = withMotorFilter(nodes);
    expect(out.find((n) => n.key === 'motorFilter')).toEqual({
      key: 'motorFilter',
      group: 'quartz',
      order: 0,
      inputs: ['input'],
    });
    expect(out.find((n) => n.key === 'quartz')?.inputs).toEqual(['input', 'motorFilter']);
  });
  it('leaves a graph without quartz, or with the node already, alone', () => {
    expect(withMotorFilter(nodes.slice(0, 1))).toHaveLength(1);
    const once = withMotorFilter(nodes);
    expect(withMotorFilter(once)).toEqual(once);
  });
});

describe('knockRatio validation', () => {
  const knock = blockMeta('beatRate')?.params.find((p) => p.key === 'knockRatio');
  it('accepts 0 (off) and 1.2..20', () => {
    expect(knock).toBeDefined();
    if (!knock) return;
    expect(validateParam(knock, 0)).toBeNull();
    expect(validateParam(knock, 2.3)).toBeNull();
    expect(validateParam(knock, 1)).not.toBeNull();
    expect(validateParam(knock, 21)).not.toBeNull();
  });
  it('detectSource is a raw / envelope select', () => {
    const p = blockMeta('eventDetect')?.params.find((x) => x.key === 'detectSource');
    expect(p?.options?.map((o) => o.value)).toEqual([0, 1]);
  });
});
