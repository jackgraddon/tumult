<script setup lang="ts">
import { computed, ref, watch, type CSSProperties } from "vue";
import type { MessageView, UrlPreview } from "@tumult/core";

import { useEncryptedMediaResolver, useMediaResolver } from "../media.ts";
import { embeddedPreview, firstHttpUrl, useLinkPreviews } from "./linkPreview.ts";

/**
 * A card under a text message's body for the FIRST http(s) link in it.
 *
 * Draws nothing at all unless it has something to show: previews off, no link,
 * an encrypted room (core refuses; see `urlPreview`), a failed lookup. A
 * failure is never an error row — core logs it.
 */
const props = defineProps<{ message: MessageView; roomId: string }>();

const previews = useLinkPreviews();
const resolveThumbnail = useMediaResolver();
const resolveEncrypted = useEncryptedMediaResolver();

const TEXT_TYPES = new Set(["m.text", "m.notice", "m.emote"]);

const url = computed(() => {
    const { message } = props;
    if (message.type !== "m.room.message" || message.redacted || message.decryption !== "ok") return null;
    const msgtype = message.content["msgtype"];
    if (typeof msgtype !== "string" || !TEXT_TYPES.has(msgtype)) return null;
    return firstHttpUrl(message.body);
});

/** The sender's own preview: `undefined` = none (ask), `null` = they sent none (ask nobody). */
const embedded = computed(() => embeddedPreview(props.message.content, url.value));

const enabled = computed(() => previews?.prefs.value.enabled ?? false);
const allowEncrypted = computed(() => previews?.prefs.value.encrypted ?? false);

const request = computed(() =>
    url.value && enabled.value && embedded.value === undefined
        ? { url: url.value, roomId: props.roomId, allowEncrypted: allowEncrypted.value }
        : null,
);

// A remounted virtualized row reads the held answer synchronously, so its card
// is there on the first frame instead of growing the row a beat later.
const fetched = ref<UrlPreview | null>(request.value ? (previews?.peek(request.value) ?? null) : null);

watch(
    request,
    (next, _previous, onCleanup) => {
        let stale = false;
        onCleanup(() => {
            stale = true;
        });
        if (!next || !previews) {
            fetched.value = null;
            return;
        }
        const held = previews.peek(next);
        if (held !== undefined) {
            fetched.value = held;
            return;
        }
        fetched.value = null;
        void previews.load(next).then((preview) => {
            if (!stale) fetched.value = preview;
        });
    },
    { immediate: true },
);

const preview = computed<UrlPreview | null>(() => {
    if (!enabled.value || !url.value) return null;
    const own = embedded.value;
    if (own !== undefined) return own;
    return fetched.value;
});

/**
 * The thumbnail needs its intrinsic size to reserve its box (AGENTS.md,
 * "Timeline layout"): without an honest aspect ratio there is nothing to
 * reserve, so a size-less thumbnail is left out rather than shifting the row
 * when it decodes.
 */
const imageDims = computed(() => {
    const image = preview.value?.image;
    if (!image || !image.width || !image.height) return null;
    return { w: image.width, h: image.height };
});

const reservation = computed<CSSProperties | undefined>(() => {
    const size = imageDims.value;
    if (!size) return undefined;
    // The unit rides in the value: the token gate forbids a literal length in a stylesheet.
    return {
        "--link-preview-image-w": `${size.w}px`,
        "--link-preview-image-ratio": String(size.w / size.h),
    } as CSSProperties;
});

const THUMBNAIL_PX = 480;
const src = ref<string | null>(null);

watch(
    () => (imageDims.value ? preview.value?.image : null),
    (image, _previous, onCleanup) => {
        src.value = null;
        if (!image) return;
        let stale = false;
        onCleanup(() => {
            stale = true;
        });
        const pending = image.file
            ? (resolveEncrypted?.(image.file) ?? Promise.reject(new Error("no encrypted resolver")))
            : (resolveThumbnail?.(image.mxc, THUMBNAIL_PX) ?? Promise.reject(new Error("no media resolver")));
        pending.then(
            (resolved) => {
                if (!stale) src.value = resolved;
            },
            // The box stays reserved and empty: a missing thumbnail is not worth a row of its own.
            () => undefined,
        );
    },
    { immediate: true },
);
</script>

<template>
    <a
        v-if="preview"
        class="tumult-link-preview"
        :href="preview.url"
        target="_blank"
        rel="noopener noreferrer nofollow"
        data-testid="link-preview"
    >
        <span v-if="preview.siteName" class="tumult-link-preview-site">{{ preview.siteName }}</span>
        <span v-if="preview.title" class="tumult-link-preview-title">{{ preview.title }}</span>
        <span v-if="preview.description" class="tumult-link-preview-description">{{ preview.description }}</span>
        <span
            v-if="imageDims"
            class="tumult-link-preview-image"
            data-dims="true"
            :style="reservation"
        >
            <img v-if="src" :src="src" alt="" loading="lazy" decoding="async" />
        </span>
    </a>
</template>

<style scoped>
.tumult-link-preview {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--link-preview-gap);
    box-sizing: border-box;
    max-width: var(--link-preview-max-width);
    margin-top: var(--link-preview-gap);
    padding: var(--link-preview-padding);
    border: var(--border-width) solid var(--link-preview-border);
    border-inline-start: var(--link-preview-accent-width) solid var(--link-preview-accent);
    border-radius: var(--link-preview-radius);
    background: var(--link-preview-bg);
    color: var(--text-primary);
    text-decoration: none;
}

.tumult-link-preview:hover .tumult-link-preview-title {
    text-decoration: underline;
}

.tumult-link-preview-site {
    color: var(--text-muted);
    font-size: var(--text-xs);
}

.tumult-link-preview-title {
    color: var(--accent);
    font-weight: var(--weight-semibold);
    overflow-wrap: anywhere;
}

.tumult-link-preview-description {
    color: var(--text-secondary);
    font-size: var(--text-sm);
    overflow-wrap: anywhere;
    display: -webkit-box;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
}

/*
 * The thumbnail's final box exists from the first frame: width is the
 * smallest of the intrinsic width, the card, and what the height cap allows
 * at this ratio. Width/height attributes or a bare aspect-ratio were rejected
 * for media in the same way (see MediaMessage.vue).
 */
.tumult-link-preview-image {
    /* Reservation inputs from the preview's own dimensions; the inline style
       sets them per card. Declared here so the token gate can see the names. */
    --link-preview-image-w: var(--link-preview-max-width);
    --link-preview-image-ratio: 1;
    display: block;
    box-sizing: border-box;
    max-width: 100%;
    overflow: hidden;
    border-radius: var(--link-preview-radius);
    background: var(--surface-inset);
}

.tumult-link-preview-image[data-dims] {
    width: min(
        var(--link-preview-image-w),
        100%,
        calc(var(--link-preview-image-max-height) * var(--link-preview-image-ratio))
    );
    aspect-ratio: var(--link-preview-image-ratio);
    height: auto;
}

.tumult-link-preview-image img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
}
</style>
