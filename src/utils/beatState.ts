/**
 * Display names for the beat analysis state and cut reasons of `getBeat`
 * (HID_CONTROL_PLANE.md, `beat`), shared by the Time Grapher panel and the
 * Settings diagnostics.
 */
import type { BeatCutReason, BeatState } from '@/protocol/types';

/** Label of each {@link BeatState}. */
export const BEAT_STATE_LABELS: Readonly<Record<BeatState, string>> = {
  listening: 'Listening',
  locking: 'Locking',
  locked: 'Locked',
  noWatch: 'No watch',
};

/** Label of each {@link BeatCutReason}. */
export const CUT_REASON_LABELS: Readonly<Record<BeatCutReason, string>> = {
  none: 'none',
  reset: 'stream reset',
  gap: 'gap in beats',
  jump: 'timing jump',
  rate: 'rate change',
  clock: 'clock change',
  lockLost: 'lock lost',
  noWatch: 'no watch',
};
