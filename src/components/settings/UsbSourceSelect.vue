<script setup lang="ts">
/**
 * USB audio source select: which pickup the USB microphone stream carries
 * (`setUsbSource`): the mechanical pickup, the quartz motor coil or the
 * quartz LCD pickup. Shown only in usbMic mode on firmware that reports more
 * than one source (`DeviceStatus.usbSources`). The device keeps the choice in
 * RAM, so it can be changed while the PC records; it reverts to mechanical at
 * boot.
 */
import { computed } from 'vue';
import type { UsbSource } from '@/protocol/types';
import { useDeviceStore } from '@/stores/device';

withDefaults(
  defineProps<{
    /** Show the explanatory hint under the field. */
    hint?: boolean;
  }>(),
  { hint: false },
);

const device = useDeviceStore();

/** Display names, in the order the device lists them. */
const TITLES: Record<UsbSource, string> = {
  mechanical: 'Mechanical pickup',
  motor: 'Quartz motor (coil)',
  lcd: 'Quartz LCD',
};

const items = computed(() => device.usbSources.map((v) => ({ title: TITLES[v], value: v })));
const visible = computed(
  () => device.supported && device.mode === 'usbMic' && device.usbSources.length > 1,
);

/**
 * Applies a newly selected source.
 * @param s Selected source.
 */
async function choose(s: UsbSource | null): Promise<void> {
  if (s === null || s === device.usbSource) return;
  await device.setUsbSource(s);
}
</script>

<template>
  <v-select
    v-if="visible"
    data-testid="usb-source"
    :model-value="device.usbSource"
    :items="items"
    label="USB audio source"
    density="compact"
    variant="outlined"
    :hide-details="!hint"
    :persistent-hint="hint"
    :hint="
      hint
        ? 'Pickup sent to the PC. Can be changed while recording; resets to mechanical at power-up.'
        : undefined
    "
    :disabled="device.busy"
    :style="{ maxWidth: hint ? '420px' : '220px' }"
    @update:model-value="choose"
  />
</template>
