<script setup lang="ts">
/**
 * Mechanical panel: headline tiles (rate, beat error, amplitude as the
 * averaged value with the instant one small; A/h, editable lift angle, lock
 * state, jitter), the tick-tock chart with the balance wheel beside it, and the
 * trend chart. UNCALIBRATED is flagged when the firmware has no timebase
 * calibration (`calSource === 'none'`). The analysis state (Listening,
 * Locking, Locked, No watch) comes from `beat.state`; rate, beat error and
 * amplitude are greyed and italic until the stretch is `settled`
 * (provisional), the beat-error angle sits next to beat error and a chip names
 * the landmark the rate is timed on. Beat error is signed (+ = Tick late) with
 * its source; the rate carries its ± and 5th to 95th percentile spread, the
 * amplitude its Tick and Tock sides, and chips show how many of the expected
 * beats and shape windows the readings rest on. With `analysis` 'off' (USB
 * Audio mode) the host does the timing: the readings give way to a note.
 */
import { computed, ref, watch } from 'vue';
import { useMechanicalStore } from '@/stores/mechanical';
import { useDeviceStore } from '@/stores/device';
import { BEAT_STATE_LABELS } from '@/utils/beatState';
import { fmtFixed, fmtRate, fmtSigned, fmtThousands, isNum } from '@/utils/format';
import BalanceWheel from './BalanceWheel.vue';
import MetricTile from './MetricTile.vue';
import TickTockChart from './TickTockChart.vue';
import TrendChart from './TrendChart.vue';

const store = useMechanicalStore();
const device = useDeviceStore();
const r = computed(() => store.rate);
const avg = computed(() => r.value?.avgLong ?? null);

const state = computed(() => {
  const v = r.value;
  if (!v) return { text: 'No data', color: 'default' };
  if (!v.timebaseOk) return { text: 'Checking clock', color: 'warning' };
  const text = BEAT_STATE_LABELS[v.state];
  if (v.state === 'locked')
    return {
      text: v.settled || v.analysis === 'off' ? text : 'Locked (provisional)',
      color: 'success',
    };
  if (v.state === 'noWatch') return { text: text, color: 'warning' };
  return { text, color: 'info' };
});

/** The device does not time (USB Audio mode): its readings are zeros, not rates. */
const analysisOff = computed(() => r.value?.analysis === 'off');

/**
 * Averaged beat error with the Tick-late sign. The sign comes from the latest
 * signed reading, the magnitude from the long average, as the firmware does.
 */
const beatErrorSigned = computed(() => {
  const a = avg.value;
  if (!a?.beatErrorValid) return null;
  return r.value?.beatErrorValid === true && r.value.beatErrorSignedMs < 0
    ? -a.beatErrorMs
    : a.beatErrorMs;
});
const beatErrorSource = computed(() =>
  r.value?.beatErrorValid === true && !analysisOff.value ? r.value.beatErrorSource : null,
);

/** "± 0.4" and "5 to 95 %: -1.2 to +3.4" of the rate, when the span gives them. */
const rateUncertainty = computed(() => {
  const a = avg.value;
  return a?.rateValid === true && isNum(a.rateUncertaintySDay)
    ? `± ${fmtFixed(a.rateUncertaintySDay, 1)} s/d`
    : null;
});
const rateSpread = computed(() => {
  const a = avg.value;
  return a?.rateValid === true && isNum(a.rateP5SDay) && isNum(a.rateP95SDay)
    ? `5 to 95 %: ${fmtSigned(a.rateP5SDay, 1)} to ${fmtSigned(a.rateP95SDay, 1)} s/d`
    : null;
});

/** "Tick 289° · Tock 281°" (a side without a reading shows a dash); null when neither has one. */
const amplitudeSides = computed(() => {
  const v = r.value;
  if (!v || !avg.value?.amplitudeValid) return null;
  const tick = v.amplitudeTickDeg;
  const tock = v.amplitudeTockDeg;
  if (!isNum(tick) && !isNum(tock)) return null;
  return `Tick ${isNum(tick) ? `${fmtFixed(tick, 0)}°` : '—'} · Tock ${isNum(tock) ? `${fmtFixed(tock, 0)}°` : '—'}`;
});

/** Support of the long average: "79 of 79 beats", hidden while the rate is invalid. */
const beatsChip = computed(() => {
  const a = avg.value;
  if (!a?.rateValid || a.beatsExpected <= 0) return null;
  return `${a.beatsUsed} of ${a.beatsExpected} beats`;
});
/** "6 of 7 windows": greyed when no window gave an amplitude on both sides. */
const windowsChip = computed(() => {
  const a = avg.value;
  if (!a?.rateValid || a.windowsTotal <= 0) return null;
  return { text: `${a.windowsUsed} of ${a.windowsTotal} windows`, muted: a.windowsUsed === 0 };
});

/** Rate, beat error and amplitude may still change until the stretch is settled. */
const provisional = computed(() => r.value !== null && !analysisOff.value && !r.value.settled);
const noWatch = computed(() => r.value?.state === 'noWatch' && !analysisOff.value);

const beatErrorSub = computed(() => {
  const v = r.value;
  const inst = v?.instant.beatErrorValid ? fmtFixed(v.instant.beatErrorMs, 2) : '—';
  const angle = avg.value?.beatErrorAngleValid
    ? `${fmtFixed(avg.value.beatErrorAngleDeg, 1)}°`
    : '—';
  return `angle ${angle} · instant ${inst}`;
});

const lift = ref<string>('51');
const editing = ref(false);
watch(
  () => r.value?.liftAngleDeg,
  (v) => {
    if (v !== undefined && !editing.value) lift.value = String(v);
  },
  { immediate: true },
);
const liftError = computed(() => {
  const n = Number(lift.value);
  return Number.isFinite(n) && n >= 10 && n <= 90 ? '' : '10 to 90';
});
async function commitLift(): Promise<void> {
  editing.value = false;
  if (liftError.value) return;
  await store.setLiftAngle(Number(lift.value));
}

const showEmpty = computed(
  () => !analysisOff.value && (!r.value || (!r.value.locked && store.ticks.length === 0)),
);
const idleHint = computed(() =>
  device.running
    ? 'Listening: place the watch on the stand. Rate, beat error and amplitude appear once the beat locks.'
    : 'Place the watch on the stand and press Start.',
);
</script>

<template>
  <div>
    <v-alert
      v-if="noWatch"
      type="warning"
      variant="tonal"
      density="compact"
      class="mb-3"
      data-testid="no-watch"
    >
      No watch: no ticks are coming in. Place a watch on the stand.
    </v-alert>
    <v-alert
      v-else-if="analysisOff"
      type="info"
      variant="tonal"
      density="compact"
      class="mb-3"
      data-testid="usb-audio-mode"
    >
      USB Audio mode: timing runs on the host. The stand streams audio only; switch to Standalone to
      time on the device.
    </v-alert>
    <v-alert v-else-if="showEmpty" type="info" variant="tonal" density="compact" class="mb-3">
      {{ idleHint }}
    </v-alert>

    <div class="d-flex flex-wrap align-center ga-2 mb-2">
      <v-chip :color="state.color" size="small" variant="flat">{{ state.text }}</v-chip>
      <v-chip v-if="r && !analysisOff" size="small" variant="tonal" data-testid="timing-source">
        timing: {{ r.timingSource }}
      </v-chip>
      <v-chip v-if="r && r.calSource === 'none'" color="amber-darken-2" size="small" variant="flat">
        <v-icon start icon="mdi-alert" />UNCALIBRATED
      </v-chip>
      <v-chip v-else-if="r" size="small" variant="tonal">
        cal {{ r.calSource }} {{ fmtRate(r.calPpm, true, 2) }} ppm
      </v-chip>
    </div>

    <v-row density="compact">
      <template v-if="!analysisOff">
        <v-col cols="12" sm="6" md="3">
          <MetricTile
            label="Rate"
            unit="s/d"
            :value="fmtRate(avg?.rateSDay, avg?.rateValid ?? false, 1)"
            :sub="`instant ${fmtRate(r?.instant.rateSDay, r?.instant.rateValid ?? false, 1)} · + = gaining`"
            :muted="!avg?.rateValid"
            :provisional="provisional"
          >
            <div v-if="rateUncertainty" class="text-caption" data-testid="rate-uncertainty">
              {{ rateUncertainty }}
            </div>
            <div
              v-if="rateSpread"
              class="text-caption text-medium-emphasis"
              data-testid="rate-spread"
            >
              {{ rateSpread }}
            </div>
          </MetricTile>
        </v-col>
        <v-col cols="12" sm="6" md="3">
          <MetricTile
            label="Beat error"
            unit="ms"
            :value="beatErrorSigned === null ? '—' : fmtSigned(beatErrorSigned, 2)"
            :sub="beatErrorSub"
            :muted="!avg?.beatErrorValid"
            :provisional="provisional"
          >
            <div
              v-if="beatErrorSource"
              class="text-caption text-medium-emphasis"
              data-testid="be-source"
            >
              + = Tick late · source {{ beatErrorSource }}
            </div>
          </MetricTile>
        </v-col>
        <v-col cols="12" sm="6" md="3">
          <MetricTile
            label="Amplitude"
            unit="°"
            :value="avg?.amplitudeValid ? fmtFixed(avg.amplitudeDeg, 0) : '—'"
            :sub="`instant ${r?.instant.amplitudeValid ? fmtFixed(r.instant.amplitudeDeg, 0) : '—'}`"
            :muted="!avg?.amplitudeValid"
            :provisional="provisional"
          >
            <div
              v-if="amplitudeSides"
              class="text-caption text-medium-emphasis"
              data-testid="amplitude-sides"
            >
              {{ amplitudeSides }}
            </div>
          </MetricTile>
        </v-col>
      </template>
      <v-col cols="12" sm="6" :md="analysisOff ? 6 : 3">
        <MetricTile
          label="Beat rate"
          unit="A/h"
          :value="r && r.vphNearest > 0 ? fmtThousands(r.vphNearest) : '—'"
          :sub="
            r
              ? analysisOff
                ? `raw ${fmtFixed(r.vphRaw, 0)}`
                : `raw ${fmtFixed(r.vphRaw, 0)} · jitter ${fmtFixed(r.jitterUs, 0)} µs · ${r.ratePoints} pts`
              : ''
          "
          :muted="!r || r.vphNearest <= 0"
        >
          <v-text-field
            v-model="lift"
            label="Lift angle"
            suffix="°"
            type="number"
            min="10"
            max="90"
            density="compact"
            variant="underlined"
            hide-details="auto"
            :error-messages="liftError"
            class="mt-1 lift-field"
            @focus="editing = true"
            @blur="commitLift"
            @keydown.enter="commitLift"
          />
        </MetricTile>
      </v-col>
    </v-row>

    <div
      v-if="!analysisOff && (beatsChip || windowsChip)"
      class="d-flex flex-wrap align-center ga-2 mt-2"
      data-testid="support-chips"
    >
      <v-chip v-if="beatsChip" size="small" variant="tonal" data-testid="support-beats">
        {{ beatsChip }}
      </v-chip>
      <v-chip
        v-if="windowsChip"
        size="small"
        variant="tonal"
        :class="{ 'text-disabled': windowsChip.muted }"
        data-testid="support-windows"
      >
        {{ windowsChip.text }}
      </v-chip>
    </div>

    <v-row v-if="!analysisOff" class="mt-1">
      <v-col cols="12" lg="8">
        <TickTockChart />
      </v-col>
      <v-col cols="12" lg="4">
        <BalanceWheel
          :amplitude-deg="avg?.amplitudeValid ? avg.amplitudeDeg : null"
          :vph="r && r.vphNearest > 0 ? r.vphNearest : null"
          :lift-angle-deg="r?.liftAngleDeg ?? 51"
        />
      </v-col>
      <v-col cols="12">
        <TrendChart />
      </v-col>
    </v-row>
  </div>
</template>

<style scoped>
.lift-field {
  max-width: 140px;
}
</style>
