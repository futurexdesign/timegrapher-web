<script setup lang="ts">
/**
 * Beat analysis diagnostics: the state of the beat analysis (`getBeat`), the
 * length of the current stretch of beats, how many cuts ended earlier
 * stretches and why the last one ended, and how the rate fit is timed (unlock
 * or drop, handovers, drop-timed and fallback beats), whether the device times
 * at all (`analysis`), where the beat error comes from and how many shape
 * windows the amplitudes rest on. Polled at 1 Hz only
 * while this component is mounted (the panel is expanded) and the browser tab
 * is visible.
 */
import { computed, onBeforeUnmount, onMounted } from 'vue';
import { useDiagnosticsStore } from '@/stores/diagnostics';
import { fmtFixed } from '@/utils/format';
import { BEAT_STATE_LABELS, CUT_REASON_LABELS } from '@/utils/beatState';

const diagnostics = useDiagnosticsStore();
const b = computed(() => diagnostics.beat);

/** Rows of the diagnostics grid. */
const rows = computed(() => {
  const v = b.value;
  if (!v) return [];
  return [
    { key: 'analysis', label: 'Analysis', value: v.analysis === 'on' ? 'on' : 'off (USB Audio)' },
    { key: 'state', label: 'State', value: BEAT_STATE_LABELS[v.state] },
    { key: 'stretch', label: 'Stretch', value: `${fmtFixed(v.stretchS, 1)} s` },
    { key: 'settled', label: 'Settled', value: v.settled ? 'yes' : 'no' },
    { key: 'cuts', label: 'Cuts', value: String(v.cuts) },
    { key: 'lastCut', label: 'Last cut', value: CUT_REASON_LABELS[v.lastCut] },
    { key: 'source', label: 'Timing source', value: v.timingSource },
    { key: 'beSource', label: 'Beat error source', value: v.beatErrorSource },
    {
      key: 'windows',
      label: 'Shape windows',
      value: `${v.amplitudeWindows.used} of ${v.amplitudeWindows.total}`,
    },
    { key: 'handovers', label: 'Handovers', value: String(v.handovers) },
    { key: 'dropTimed', label: 'Drop-timed beats', value: String(v.dropTimedBeats) },
    { key: 'fallbacks', label: 'Drop fallbacks', value: String(v.dropFallbacks) },
  ];
});

let polling = false;

function start(): void {
  if (polling) return;
  polling = true;
  diagnostics.startBeatPolling();
}
function stop(): void {
  if (!polling) return;
  polling = false;
  diagnostics.stopBeatPolling();
}
function onVisibility(): void {
  if (document.hidden) stop();
  else start();
}
onMounted(() => {
  if (!document.hidden) start();
  document.addEventListener('visibilitychange', onVisibility);
});
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onVisibility);
  stop();
});
</script>

<template>
  <div data-testid="beat-diagnostics">
    <v-row v-if="b" dense>
      <v-col v-for="row in rows" :key="row.key" cols="6" sm="4">
        <div class="text-caption text-medium-emphasis">{{ row.label }}</div>
        <div class="text-h6" :data-testid="`beat-${row.key}`">{{ row.value }}</div>
      </v-col>
    </v-row>
    <div v-else class="text-medium-emphasis">Waiting for beat data...</div>
  </div>
</template>
