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
    /** Thumbnail side to request; stickers ask for more than inline emotes. */
    size?: number;
}>();

const resolve = useMediaResolver();
const src = ref<string | null>(null);
/**
 * While resolving, an empty box of the final size holds the place: swapping
 * `:shortcode:` text for the image would re-measure a virtualized row.
 */
const failed = ref(false);

watch(
    () => props.url,
    async (url) => {
        src.value = null;
        failed.value = !resolve;
        if (!resolve) return;
        try {
            const resolved = await resolve(url, props.size ?? 64);
            if (props.url !== url) return; // a newer url won the race
            src.value = resolved;
            failed.value = !resolved;
        } catch {
            if (props.url === url) failed.value = true;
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
        @error="(src = null), (failed = true)"
    />
    <span v-else-if="failed" class="tumult-emote-fallback" :title="alt">:{{ shortcode }}:</span>
    <span v-else class="tumult-emote tumult-emote-pending" role="img" :aria-label="alt"></span>
</template>

<style scoped>
.tumult-emote {
    width: var(--emoji-inline-size);
    height: var(--emoji-inline-size);
    object-fit: contain;
    vertical-align: middle;
}
.tumult-emote-pending {
    display: inline-block;
}
.tumult-emote-fallback {
    color: var(--text-muted);
    overflow-wrap: anywhere;
}
</style>
