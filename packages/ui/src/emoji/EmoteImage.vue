<script setup lang="ts">
import { ref, watch } from "vue";

import { useMediaResolver } from "../media.ts";

/**
 * One custom emote rendered inline (MSC2545).
 *
 * Resolves the `mxc://` URI through the shell's media resolver and falls back
 * to the plain `:shortcode:` text when there is no resolver, the fetch fails,
 * or the bytes are not an image — the same honest fallback the sender's `body`
 * gives clients that do not understand emotes.
 */
const props = defineProps<{
    url: string;
    /** Accessible label (the pack's `body`). */
    alt: string;
    shortcode: string;
}>();

const resolve = useMediaResolver();
const src = ref<string | null>(null);

watch(
    () => props.url,
    async (url) => {
        src.value = null;
        if (!resolve) return;
        try {
            src.value = await resolve(url, 64);
        } catch {
            src.value = null;
        }
    },
    { immediate: true },
);
</script>

<template>
    <img
        v-if="src"
        class="tumult-emote"
        :src="src"
        :alt="alt"
        :title="`:${shortcode}:`"
        @error="src = null"
    />
    <span v-else class="tumult-emote-fallback" :title="alt">:{{ shortcode }}:</span>
</template>

<style scoped>
.tumult-emote {
    width: var(--emoji-inline-size);
    height: var(--emoji-inline-size);
    object-fit: contain;
    vertical-align: middle;
}
.tumult-emote-fallback {
    color: var(--text-muted);
    overflow-wrap: anywhere;
}
</style>
