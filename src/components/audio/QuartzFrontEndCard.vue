<script setup lang="ts">
/**
 * Quartz motor front end on the DSP page: the filter chain the quartz engine
 * runs on the LEFT (inductive) channel before pulse detection, and the
 * detection settings that go with it (HID_CONTROL_PLANE.md §6.1, getQuartz
 * `filter`). The firmware reports it outside `caps.pipeline`, so it has its
 * own card (and an app-drawn "Motor filter" node in the graph).
 *
 *  - High-pass 400 Hz, 4th order: always on.
 *  - Low-pass (`lpfHz`), 8th-order Butterworth: default 15 kHz at 48 kHz,
 *    off at 24 kHz; 0 or 4000..0.35·fs.
 *  - Notch (`notchHz`, `notchQ`): off by default; 0 or 450..0.45·fs, Q 5..50.
 *  - Pulse gate (`pulseGate`): drops pulses far below the typical peak.
 *  - Timestamp method and detection threshold (`tsMethod`, `kSigma`).
 *
 * It runs only in motor mode (`filter.on`); the mechanical graph and the USB
 * stream never pass through it. Reads the settings (`getState.quartz`) and
 * polls `getQuartz` once a second while shown.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { QuartzStatePatch, QuartzTsMethod } from '@/protocol/types';
import { useConnectionStore } from '@/stores/connection';
import { useQuartzStore } from '@/stores/quartz';

defineProps<{
  /** Draw the highlight ring (picked in the graph). */
  highlighted?: boolean;
}>();

const connection = useConnectionStore();
const store = useQuartzStore();

const s = computed(() => store.settings);
const q = computed(() => store.quartz);
/** Capture rate the limits are computed at (48 kHz until known). */
const fs = computed(() => (q.value?.sourceHz ? q.value.sourceHz : 48000));
const lpfMax = computed(() => Math.floor(0.35 * fs.value));
const notchMax = computed(() => Math.floor(0.45 * fs.value));

const active = computed(() => q.value?.filter.on === true);
const statusText = computed(() => {
  const v = q.value;
  if (!v || !s.value) return 'Reading…';
  if (v.filter.on) return 'Active (motor mode)';
  if (v.mode !== 'motor') return `Inactive: used in motor mode only (now ${v.mode})`;
  if (v.analysis === 'off') return 'Inactive: timing is off in USB microphone mode';
  return 'Inactive';
});

let timer: ReturnType<typeof setInterval> | null = null;
onMounted(() => {
  void store.syncSettings();
  void store.refresh();
  timer = setInterval(() => void store.refresh(), 1000);
});
onBeforeUnmount(() => {
  if (timer !== null) clearInterval(timer);
});

async function set(patch: QuartzStatePatch): Promise<void> {
  await store.patch(patch);
  await store.refresh();
}

/* Low-pass: presets or a custom corner. */
const LPF_PRESETS = [0, 8000, 10000, 12000, 15000];
const lpfText = ref('');
watch(
  () => s.value?.lpfHz,
  (v) => {
    if (v !== undefined) lpfText.value = String(v);
  },
  { immediate: true },
);
const lpfItems = computed(() =>
  LPF_PRESETS.filter((f) => f <= lpfMax.value).map((f) => ({
    value: f,
    title: f === 0 ? 'Off' : `${f / 1000} kHz`,
  })),
);
function lpfError(v: number): string | null {
  if (!Number.isFinite(v)) return 'Enter a number';
  return v === 0 || (v >= 4000 && v <= lpfMax.value) ? null : `0 or 4000..${lpfMax.value}`;
}
const lpfErr = ref<string | null>(null);
function setLpf(raw: unknown): void {
  const v = typeof raw === 'number' ? raw : Number(raw);
  lpfErr.value = lpfError(v);
  if (lpfErr.value === null && v !== s.value?.lpfHz) void set({ lpfHz: v });
}

/* Notch: off, or a centre and Q. */
const notchText = ref('0');
const qText = ref('20');
watch(
  () => [s.value?.notchHz, s.value?.notchQ] as const,
  ([hz, qv]) => {
    if (hz !== undefined) notchText.value = String(hz);
    if (qv !== undefined) qText.value = String(qv);
  },
  { immediate: true },
);
const notchErr = computed(() => {
  const v = Number(notchText.value);
  if (!Number.isFinite(v)) return 'Enter a number';
  return v === 0 || (v >= 450 && v <= notchMax.value) ? null : `0 or 450..${notchMax.value}`;
});
const qErr = computed(() => {
  const v = Number(qText.value);
  return Number.isFinite(v) && v >= 5 && v <= 50 ? null : '5..50';
});
function applyNotch(): void {
  if (notchErr.value !== null || qErr.value !== null) return;
  const patch: QuartzStatePatch = {};
  const hz = Number(notchText.value);
  const qv = Number(qText.value);
  if (hz !== s.value?.notchHz) patch.notchHz = hz;
  if (qv !== s.value?.notchQ) patch.notchQ = qv;
  if (Object.keys(patch).length) void set(patch);
}

/* Pulse gate. */
const GATE_ITEMS = [
  { value: 0, title: 'Off' },
  { value: 0.1, title: '0.1' },
  { value: 0.25, title: '0.25 (default)' },
  { value: 0.5, title: '0.5' },
];
const gateErr = ref<string | null>(null);
function setGate(raw: unknown): void {
  const v = typeof raw === 'number' ? raw : Number(raw);
  gateErr.value =
    Number.isFinite(v) && (v === 0 || (v >= 0.05 && v <= 0.9)) ? null : '0 or 0.05..0.9';
  if (gateErr.value === null && v !== s.value?.pulseGate) void set({ pulseGate: v });
}

const TS_ITEMS: { value: QuartzTsMethod; title: string }[] = [
  { value: 'xcorr', title: 'Cross-correlation' },
  { value: 'threshold', title: 'Threshold (50 %)' },
];
const kSigma = ref(8);
watch(
  () => s.value?.kSigma,
  (v) => {
    if (v !== undefined) kSigma.value = v;
  },
  { immediate: true },
);
</script>

<template>
  <v-card
    id="block-motorFilter"
    variant="outlined"
    :class="['fe-card', { highlighted }]"
    data-testid="quartz-front-end"
  >
    <v-card-item>
      <v-card-title class="text-subtitle-1">Quartz motor front end</v-card-title>
      <v-card-subtitle>Inductive pickup (LEFT), before pulse detection</v-card-subtitle>
      <template #append>
        <v-chip
          size="small"
          :color="active ? 'success' : 'default'"
          variant="flat"
          data-testid="fe-status"
        >
          {{ statusText }}
        </v-chip>
      </template>
    </v-card-item>
    <v-card-text v-if="s">
      <p class="text-body-2 text-medium-emphasis mb-3">
        High-pass, optional low-pass and notch, then pulse detection. Used in quartz motor mode
        only; the mechanical analysis and the USB audio never pass through it.
      </p>
      <v-row density="compact">
        <v-col cols="12" sm="6" md="4">
          <v-text-field
            model-value="400 Hz, 4th order (always on)"
            label="High-pass"
            density="compact"
            variant="outlined"
            readonly
            hide-details
          />
        </v-col>
        <v-col cols="12" sm="6" md="4">
          <v-combobox
            v-model="lpfText"
            :items="lpfItems"
            :return-object="false"
            label="Low-pass corner"
            suffix="Hz"
            density="compact"
            variant="outlined"
            :error-messages="lpfErr ?? undefined"
            :hint="`8th-order Butterworth; 0 = off, else 4000..${lpfMax} Hz`"
            persistent-hint
            data-testid="fe-lpf"
            @update:model-value="setLpf"
          />
        </v-col>
        <v-col cols="12" sm="6" md="4">
          <div class="d-flex ga-2">
            <v-text-field
              v-model="notchText"
              type="number"
              label="Notch"
              suffix="Hz"
              density="compact"
              variant="outlined"
              :error-messages="notchErr ?? undefined"
              hint="0 = off"
              persistent-hint
              data-testid="fe-notch"
              @keydown.enter="applyNotch"
              @blur="applyNotch"
            />
            <v-text-field
              v-model="qText"
              type="number"
              label="Q"
              density="compact"
              variant="outlined"
              :error-messages="qErr ?? undefined"
              style="max-width: 90px"
              @keydown.enter="applyNotch"
              @blur="applyNotch"
            />
          </div>
        </v-col>
        <v-col cols="12" sm="6" md="4">
          <v-combobox
            :model-value="s.pulseGate"
            :items="GATE_ITEMS"
            :return-object="false"
            label="Pulse gate"
            density="compact"
            variant="outlined"
            :error-messages="gateErr ?? undefined"
            hint="Drops pulses below this fraction of the typical peak (interference)"
            persistent-hint
            data-testid="fe-gate"
            @update:model-value="setGate"
          />
        </v-col>
        <v-col cols="12" sm="6" md="4">
          <v-select
            :model-value="s.tsMethod"
            :items="TS_ITEMS"
            label="Timestamp method"
            density="compact"
            variant="outlined"
            hint="Default: cross-correlation behind the low-pass or at 24 kHz"
            persistent-hint
            data-testid="fe-ts"
            @update:model-value="(v: QuartzTsMethod) => set({ tsMethod: v })"
          />
        </v-col>
        <v-col cols="12" sm="6" md="4">
          <div class="text-body-2">Detection threshold: {{ kSigma }} σ</div>
          <v-slider
            v-model="kSigma"
            :min="4"
            :max="20"
            :step="0.5"
            density="compact"
            hide-details
            color="primary"
            data-testid="fe-ksigma"
            @end="(v: number) => set({ kSigma: v })"
          />
        </v-col>
      </v-row>
      <div class="text-caption text-medium-emphasis mt-2" data-testid="fe-live">
        <template v-if="q?.motor">
          Timed lobe: {{ q.motor.secondLobe ? 'second' : 'first (reference)' }} · noise σ
          {{ Math.round(q.motor.noiseSigma) }} codes · threshold
          {{ Math.round(q.motor.threshold) }} · gated pulses {{ q.motor.gatedPulses }}
        </template>
        <template v-else>Live values appear in motor mode.</template>
      </div>
    </v-card-text>
    <v-card-text v-else-if="!connection.features.quartz">
      This firmware build has no quartz engine.
    </v-card-text>
  </v-card>
</template>

<style scoped>
.fe-card {
  transition:
    box-shadow 0.3s,
    border-color 0.3s;
}
.fe-card.highlighted {
  border-color: rgb(var(--v-theme-primary));
  box-shadow: 0 0 0 3px rgba(var(--v-theme-primary), 0.35);
}
</style>
