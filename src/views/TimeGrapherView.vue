<script setup lang="ts">
/**
 * Time Grapher view (landing page): live rate, beat error and amplitude of a
 * mechanical watch (tick-tock chart, balance wheel, trend) or the rate of a
 * quartz watch (motor / LCD / tuning fork). Shows the connect prompt until a
 * device is connected.
 *
 * On connect it reads the device status and quartz settings to pick the
 * initial panel (the device store polls `getDevice` app-wide).
 * While capture runs, the shown panel holds its subscription claim, however
 * the run was started: the Start button, the device already running at
 * connect, `setDevice` to standalone (which starts the run), or the stand's
 * own controls. Without this the panel would wait for data that is never
 * subscribed, while the OLED shows the readings.
 */
import { ref, watch } from 'vue';
import ConnectPrompt from '@/components/ConnectPrompt.vue';
import HeaderBar from '@/components/timegrapher/HeaderBar.vue';
import type { QuartzSubMode, TimegrapherKind } from '@/components/timegrapher/types';
import MechanicalPanel from '@/components/timegrapher/MechanicalPanel.vue';
import QuartzPanel from '@/components/timegrapher/QuartzPanel.vue';
import { useConnectionStore } from '@/stores/connection';
import { useDeviceStore } from '@/stores/device';
import { useMechanicalStore } from '@/stores/mechanical';
import { useQuartzStore } from '@/stores/quartz';

const connection = useConnectionStore();
const device = useDeviceStore();
const mech = useMechanicalStore();
const quartz = useQuartzStore();

const kind = ref<TimegrapherKind>('mechanical');
const sub = ref<QuartzSubMode>('motor');
/** {@link init} has picked the panel for this connection. */
const ready = ref(false);

async function init(): Promise<void> {
  ready.value = false;
  await device.refresh();
  await quartz.syncSettings();
  const m = quartz.settings?.mode;
  if (m !== undefined && m !== 'mechanical') {
    kind.value = 'quartz';
    sub.value = m;
  } else {
    kind.value = 'mechanical';
  }
  ready.value = true;
  await claimIfRunning();
}

/** Claims the shown panel's subscription while the device runs (claims are idempotent). */
async function claimIfRunning(): Promise<void> {
  if (!ready.value || !connection.isConnected || !device.supported || !device.running) return;
  if (kind.value === 'quartz') {
    if (!quartz.claimed) await quartz.claim();
  } else if (!mech.claimed) {
    await mech.claim();
  }
}

watch(
  () => connection.isConnected,
  (c) => {
    if (c) void init();
    else ready.value = false;
  },
  { immediate: true },
);
watch([() => device.running, kind], () => void claimIfRunning());
</script>

<template>
  <v-container fluid>
    <ConnectPrompt v-if="!connection.isConnected" title="Time Grapher" />
    <div v-else>
      <HeaderBar v-model:kind="kind" v-model:sub="sub" />
      <MechanicalPanel v-if="kind === 'mechanical'" />
      <QuartzPanel v-else />
    </div>
  </v-container>
</template>
