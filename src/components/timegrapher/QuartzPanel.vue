<script setup lang="ts">
/**
 * Quartz panel (motor / LCD / fork): headline rate (motor: with inhibition;
 * LCD / fork: oscillator rate), raw and uncalibrated rates, state chip and the
 * firmware `reason`, motor inhibition details, gate progress and selector,
 * run mode, fork frequency, and SNR / weak-signal / clipping hints. The motor
 * pulse residual chart is shown in motor mode.
 *
 * Motor mode runs free by default (`runMode: 'repeat'`): the stand starts a
 * new measurement at every gate. Like the stand's OLED, the headline, state
 * chip and inhibition tile then show the last complete result and change
 * only when the next gate completes; the running measurement drives the
 * progress bar and the "this run" signal tile (utils/quartzPulses.ts
 * quartzDisplay / gateProgress).
 *
 * A collapsed "Details" card lists every field of the active mode and the
 * recent motor pulses (troubleshooting); the motor front end and detection
 * settings are on the DSP page.
 */
import { computed, ref, watch } from 'vue';
import { useQuartzStore } from '@/stores/quartz';
import { useDeviceStore } from '@/stores/device';
import { fmtDuration, fmtFixed, fmtRate } from '@/utils/format';
import type { QuartzRunMode } from '@/protocol/types';
import {
  gateProgress,
  gateTooShort,
  inhibitionText,
  isValidGate,
  QUARTZ_STATE_LABEL,
  quartzDetailRows,
  quartzDisplay,
  quartzRates,
  recentPulseRows,
} from '@/utils/quartzPulses';
import MetricTile from './MetricTile.vue';
import PulseResidualChart from './PulseResidualChart.vue';

const store = useQuartzStore();
const device = useDeviceStore();
const q = computed(() => store.quartz);
const rates = computed(() => (q.value ? quartzRates(q.value) : null));
const motor = computed(() => q.value?.motor ?? null);
/** The motor result shown: the last complete one (repeat) or the running one. */
const disp = computed(() => (q.value ? quartzDisplay(q.value) : null));
const fromLast = computed(() => disp.value?.fromLast === true);
const prog = computed(() => (q.value ? gateProgress(q.value) : null));
const showDetails = ref(false);
const detailRows = computed(() => (q.value ? quartzDetailRows(q.value) : []));
const pulseRows = computed(() =>
  /* Read pulseVersion first: pulses is mutated in place. */
  store.pulseVersion >= 0 ? recentPulseRows(store.pulses) : [],
);
const TONE_CLASS = { good: 'text-success', warn: 'text-warning', bad: 'text-error' } as const;
const shortGate = computed(() => (q.value ? gateTooShort(q.value) : false));

const stateLabel = computed(() => {
  const v = q.value;
  if (!v) return '';
  return fromLast.value ? `Result ${v.completedRuns}` : QUARTZ_STATE_LABEL[v.state];
});

const stateColor = computed(() => {
  if (fromLast.value) return 'success';
  switch (q.value?.state) {
    case 'measuring':
      return 'success';
    case 'acquiring':
    case 'waitTimebase':
      return 'info';
    case 'unsupportedRate':
      return 'error';
    case 'done':
      return 'primary';
    default:
      return 'default';
  }
});

const headlineLabel = computed(() => {
  if (q.value?.mode !== 'motor') return 'Oscillator rate';
  return disp.value?.inhibition === 'corrected' ? 'Rate with inhibition' : 'Rate';
});

const headlineSub = computed(() => {
  const r = rates.value;
  if (!r) return '';
  const base = `raw ${fmtRate(r.raw, r.valid, 2)} \u00B7 uncal ${fmtRate(r.uncal, r.valid, 2)} \u00B7 + = gaining`;
  const d = disp.value;
  return d?.fromLast ? `${base} \u00B7 last ${fmtDuration(d.lengthS)}, ${d.pulses} pulses` : base;
});

const inhibitionSub = computed(() => {
  const d = disp.value;
  const m = motor.value;
  if (!d || !m) return '';
  const period =
    d.inhibitionPeriodS > 0 ? `every ${fmtFixed(d.inhibitionPeriodS, 0)} s` : 'period \u2014';
  const jump =
    m.jumpLastUs > 0
      ? ` \u00B7 last jump ${fmtFixed(m.jumpLastUs, 0)} \u00B5s (n = ${m.jumpLastN} at 8192 Hz)`
      : '';
  return `${period}${jump} \u00B7 this run: ${m.events} event${m.events === 1 ? '' : 's'}`;
});

const RUN_MODES: { value: QuartzRunMode; label: string; title: string }[] = [
  { value: 'repeat', label: 'Repeat', title: 'Free-running: a new result at every gate' },
  { value: 'continuous', label: 'Continuous', title: 'One measurement that keeps refining' },
  { value: 'single', label: 'Single', title: 'Stop at the gate until Restart' },
];

/* Gate selector: presets 0 / 10 / 60 or custom 3..960. */
const GATE_PRESETS = [0, 10, 60];
const gateChoice = ref<number | 'custom'>(0);
const customGate = ref('120');
watch(
  () => store.settings?.gateS ?? q.value?.gateS,
  (g) => {
    if (g === undefined) return;
    if (GATE_PRESETS.includes(g)) gateChoice.value = g;
    else {
      gateChoice.value = 'custom';
      customGate.value = String(g);
    }
  },
  { immediate: true },
);
const customValid = computed(
  () => isValidGate(Number(customGate.value)) && Number(customGate.value) > 0,
);
async function onGate(v: number | 'custom'): Promise<void> {
  gateChoice.value = v;
  if (v !== 'custom') await store.setGate(v);
}
async function applyCustom(): Promise<void> {
  if (customValid.value) await store.setGate(Number(customGate.value));
}

const FORK_HZ = [300, 341.333, 360, 480, 720];

const hints = computed(() => {
  const out: { text: string; color: string }[] = [];
  const v = q.value;
  if (!v) return out;
  if (v.motor?.hintWeakSignal) {
    out.push({ text: 'Weak signal: reposition the watch closer to the coil', color: 'warning' });
  }
  if (v.motor?.hintClipped) {
    out.push({ text: 'Signal clipping: open jumper JP1 (reduce gain)', color: 'error' });
  } else if (v.motor?.clipped || v.lcd?.clipped || v.fork?.clipped) {
    out.push({ text: 'Input clipped', color: 'warning' });
  }
  if (v.lcd?.status === 'no_pattern') {
    out.push({ text: 'No LCD pattern found: adjust the pickup', color: 'warning' });
  }
  return out;
});

const idleHint = computed(() =>
  device.running
    ? 'Measuring: keep the watch steady near the pickup.'
    : 'Place the watch on the stand and press Start.',
);
</script>

<template>
  <div>
    <v-alert
      v-if="!q || q.state === 'idle'"
      type="info"
      variant="tonal"
      density="compact"
      class="mb-3"
    >
      {{ idleHint }}
    </v-alert>

    <div v-if="q" class="d-flex flex-wrap align-center ga-2 mb-2">
      <v-chip :color="stateColor" size="small" variant="flat">
        {{ stateLabel }}
      </v-chip>
      <v-chip v-if="!q.calibrated" color="amber-darken-2" size="small" variant="flat">
        <v-icon start icon="mdi-alert" />UNCALIBRATED
      </v-chip>
      <v-chip v-else size="small" variant="tonal">
        cal {{ q.calSource }} {{ fmtRate(q.calPpm, true, 2) }} ppm
      </v-chip>
      <v-chip v-if="motor?.rebuilding" size="small" variant="tonal">refitting</v-chip>
      <span v-if="q.reason && !fromLast" class="text-body-2 text-medium-emphasis">{{
        q.reason
      }}</span>
    </div>

    <v-alert v-if="shortGate" type="info" variant="tonal" density="compact" class="mb-2">
      A {{ fmtDuration(q?.gateS ?? 0) }} gate is shorter than two inhibition periods, so the rate
      cannot be corrected for inhibition. Use the "2 events" gate (or one at least twice the
      inhibition period).
    </v-alert>

    <div v-for="h in hints" :key="h.text" class="mb-2">
      <v-alert :type="h.color === 'error' ? 'error' : 'warning'" variant="tonal" density="compact">
        {{ h.text }}
      </v-alert>
    </div>

    <v-row density="compact">
      <v-col cols="12" sm="6" md="4">
        <MetricTile
          :label="headlineLabel"
          unit="s/d"
          :value="rates ? fmtRate(rates.headline, rates.valid, 2) : '\u2014'"
          :sub="headlineSub"
          :muted="!rates?.valid"
        />
      </v-col>
      <v-col v-if="motor" cols="12" sm="6" md="4">
        <MetricTile
          label="Inhibition"
          :value="disp ? inhibitionText(disp.inhibition) : '\u2014'"
          :sub="inhibitionSub"
        />
      </v-col>
      <v-col cols="12" sm="6" md="4">
        <MetricTile
          :label="motor ? 'Signal (this run)' : 'Signal'"
          :value="motor ? `SNR ${fmtFixed(motor.peakSnr, 0)}` : q ? 'OK' : '\u2014'"
          :sub="
            motor
              ? `${motor.pulses} pulses \u00B7 step ${fmtFixed(motor.stepS, 1)} s \u00B7 residual ${fmtFixed(motor.residualRmsUs, 1)} \u00B5s rms`
              : q?.lcd
                ? `${q.lcd.f0Hz} Hz pattern \u00B7 ${q.lcd.blocks} blocks \u00B7 ${q.lcd.status}`
                : q?.fork
                  ? `${fmtFixed(q.fork.fNomHz, 3)} Hz \u00B7 ${q.fork.blocks} blocks`
                  : ''
          "
        />
      </v-col>
    </v-row>

    <v-card v-if="q" class="pa-3 mt-2">
      <div class="d-flex flex-wrap align-center ga-4">
        <div v-if="q.mode === 'motor'" class="d-flex flex-wrap align-center ga-3">
          <span class="text-subtitle-2">Run</span>
          <v-btn-toggle
            :model-value="store.runMode"
            mandatory
            density="compact"
            variant="outlined"
            divided
            @update:model-value="(v: QuartzRunMode) => store.setRunMode(v)"
          >
            <v-btn
              v-for="r in RUN_MODES"
              :key="r.value"
              :value="r.value"
              :title="r.title"
              size="small"
            >
              {{ r.label }}
            </v-btn>
          </v-btn-toggle>
          <span class="text-subtitle-2">Gate</span>
          <v-btn-toggle
            :model-value="gateChoice"
            mandatory
            density="compact"
            variant="outlined"
            divided
            @update:model-value="onGate"
          >
            <v-btn :value="0" size="small">2 events</v-btn>
            <v-btn :value="10" size="small">10 s</v-btn>
            <v-btn :value="60" size="small">60 s</v-btn>
            <v-btn value="custom" size="small">Custom</v-btn>
          </v-btn-toggle>
          <v-text-field
            v-if="gateChoice === 'custom'"
            v-model="customGate"
            type="number"
            label="Gate (s)"
            min="3"
            max="960"
            density="compact"
            variant="outlined"
            hide-details
            :error="!customValid"
            style="max-width: 120px"
            @keydown.enter="applyCustom"
            @blur="applyCustom"
          />
        </div>
        <div v-if="q.mode === 'fork'" class="d-flex align-center ga-3">
          <v-select
            :model-value="store.settings?.forkHz ?? q.forkHz"
            :items="FORK_HZ"
            label="Fork frequency"
            suffix="Hz"
            density="compact"
            variant="outlined"
            hide-details
            style="min-width: 190px"
            @update:model-value="(v: number) => store.setForkHz(v)"
          />
        </div>
        <div class="flex-grow-1" style="min-width: 220px">
          <div class="text-caption text-medium-emphasis">
            <template v-if="prog">{{ prog.text }}</template>
            <template v-else>{{ fmtDuration(q.elapsedS) }}</template>
          </div>
          <v-progress-linear
            v-if="q.mode === 'motor'"
            :model-value="prog?.percent ?? 0"
            :indeterminate="prog?.percent === null && q.state === 'measuring'"
            height="6"
            rounded
            color="primary"
          />
        </div>
      </div>
    </v-card>

    <div v-if="q?.mode === 'motor'" class="mt-3">
      <PulseResidualChart />
    </div>

    <v-card v-if="q && q.mode !== 'mechanical'" class="mt-3" data-testid="quartz-details">
      <v-card-item>
        <v-card-title class="text-subtitle-1">Details</v-card-title>
        <template #append>
          <v-btn
            size="small"
            variant="text"
            :append-icon="showDetails ? 'mdi-chevron-up' : 'mdi-chevron-down'"
            data-testid="quartz-details-toggle"
            @click="showDetails = !showDetails"
          >
            {{ showDetails ? 'Hide' : 'Show' }}
          </v-btn>
        </template>
      </v-card-item>
      <v-card-text v-if="showDetails">
        <v-row density="compact">
          <v-col cols="12" :md="q.mode === 'motor' ? 6 : 12">
            <v-table density="compact">
              <tbody>
                <tr v-for="r in detailRows" :key="r.label">
                  <td class="text-medium-emphasis">{{ r.label }}</td>
                  <td :class="r.tone ? TONE_CLASS[r.tone] : ''">{{ r.value }}</td>
                </tr>
              </tbody>
            </v-table>
          </v-col>
          <v-col v-if="q.mode === 'motor'" cols="12" md="6">
            <div class="text-subtitle-2 mb-1">Recent pulses (this run)</div>
            <v-table density="compact" data-testid="quartz-pulse-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>t (s)</th>
                  <th>\u0394t (s)</th>
                  <th>pol</th>
                  <th>SNR</th>
                  <th>flags</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="p in pulseRows" :key="p.seq">
                  <td>{{ p.seq }}</td>
                  <td>{{ p.tS }}</td>
                  <td>{{ p.dtS }}</td>
                  <td>{{ p.polarity }}</td>
                  <td>{{ p.snr }}</td>
                  <td :class="p.flags ? 'text-error' : ''">{{ p.flags }}</td>
                </tr>
                <tr v-if="!pulseRows.length">
                  <td colspan="6" class="text-medium-emphasis">none yet</td>
                </tr>
              </tbody>
            </v-table>
          </v-col>
        </v-row>
        <div class="text-caption text-medium-emphasis mt-2">
          Motor filter, pulse gate, timestamp method and threshold:
          <router-link to="/audio">Audio Analysis / Filtering</router-link>.
        </div>
      </v-card-text>
    </v-card>
  </div>
</template>
