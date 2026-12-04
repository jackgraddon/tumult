<script setup lang="ts">
import { computed } from "vue";

import EmoteImage from "../../emoji/EmoteImage.vue";
import type { TimelineRendererProps } from "../registry.ts";

/**
 * An `m.sticker` event: one image, drawn in a FIXED box. Packs rarely declare
 * dimensions, so there is no honest aspect ratio to reserve — a fixed square
 * (the image keeps its own aspect inside it) means the row never re-measures
 * when the bytes arrive. Without a usable `url` the label shows instead.
 */
const props = defineProps<TimelineRendererProps>();

const url = computed(() => {
    const raw = props.message.content["url"];
    return typeof raw === "string" && raw.startsWith("mxc://") ? raw : null;
});
const label = computed(() => props.message.body || "Sticker");
</script>

<template>
    <div v-if="url" class="tumult-sticker" :title="label">
        <EmoteImage :url="url" :alt="label" :shortcode="label" :size="320" />
    </div>
    <p v-else class="tumult-sticker-missing">{{ label }}</p>
</template>

<style scoped>
.tumult-sticker {
    --emoji-inline-size: var(--sticker-size);
    width: var(--sticker-size);
    height: var(--sticker-size);
}
.tumult-sticker-missing {
    margin: 0;
    color: var(--text-muted);
}
</style>
