<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
    DialogContent,
    DialogDescription,
    DialogOverlay,
    DialogPortal,
    DialogRoot,
    DialogTitle,
} from "reka-ui";
import { reportError } from "@tumult/core/errors";

import Icon from "../icons/Icon.vue";
import { mediaText } from "../timeline/renderers/mediaText.ts";
import { useImageViewer } from "./imageViewer.ts";

/**
 * Full-screen image viewer. One per shell, driven by the shell's
 * `ImageViewerController`. It shows the FULL image (not the 512px thumbnail),
 * fitted to the viewport; wheel zooms and a drag pans once zoomed.
 *
 * The URL it shows is the resolver's own cached blob, so closing must NOT
 * revoke it — the timeline's thumbnail path and a later reopen still use it.
 */
const viewer = useImageViewer();

const target = computed(() => viewer?.current.value ?? null);
const open = computed(() => target.value !== null);
const text = computed(() => (target.value ? mediaText(target.value.message.content, target.value.message.body) : null));
const when = computed(() =>
    target.value ? new Date(target.value.message.timestamp).toLocaleString() : "",
);

const src = ref<string | null>(null);
const error = ref("");
const notice = ref("");

const MIN_SCALE = 1;
const MAX_SCALE = 8;
const scale = ref(1);
const panX = ref(0);
const panY = ref(0);
let drag: { x: number; y: number; px: number; py: number } | null = null;

function resetView(): void {
    scale.value = 1;
    panX.value = 0;
    panY.value = 0;
}

// Dialog content unmounts on close, so every ref is reset here as well as by
// the parent driving `open` (AGENTS.md "Reka").
watch(
    target,
    async (next) => {
        src.value = null;
        error.value = "";
        notice.value = "";
        drag = null;
        resetView();
        if (!next || !viewer) return;
        const shown = next;
        try {
            const url = await viewer.resolve(shown.message);
            if (viewer.current.value === shown) src.value = url;
        } catch (cause) {
            if (viewer.current.value === shown) error.value = reportError(cause, "Couldn't load the image");
        }
    },
    { immediate: true },
);

function onOpenChange(next: boolean): void {
    if (!next) viewer?.close();
}

function onWheel(event: WheelEvent): void {
    event.preventDefault();
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale.value * Math.exp(-event.deltaY * 0.002)));
    scale.value = next;
    if (next === MIN_SCALE) {
        panX.value = 0;
        panY.value = 0;
    }
}
function onPointerDown(event: PointerEvent): void {
    if (scale.value <= MIN_SCALE) return;
    drag = { x: event.clientX, y: event.clientY, px: panX.value, py: panY.value };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}
function onPointerMove(event: PointerEvent): void {
    if (!drag) return;
    panX.value = drag.px + event.clientX - drag.x;
    panY.value = drag.py + event.clientY - drag.y;
}
function onPointerUp(): void {
    drag = null;
}

const imageStyle = computed(() => ({
    transform: `translate(${panX.value}px, ${panY.value}px) scale(${scale.value})`,
}));

async function download(): Promise<void> {
    if (!viewer || !target.value) return;
    notice.value = "";
    try {
        await viewer.download(target.value.message);
    } catch (cause) {
        error.value = reportError(cause, "Couldn't download the image");
    }
}
async function copy(): Promise<void> {
    if (!viewer || !target.value) return;
    notice.value = "";
    error.value = "";
    try {
        const how = await viewer.copy(target.value.message, target.value.link);
        notice.value = how === "image" ? "Image copied." : "Couldn't copy the image, so its link was copied.";
    } catch (cause) {
        error.value = reportError(cause, "Couldn't copy the image");
    }
}
</script>

<template>
    <DialogRoot :open="open" @update:open="onOpenChange">
        <DialogPortal>
            <DialogOverlay class="tumult-image-viewer-overlay" />
            <DialogContent class="tumult-image-viewer" data-testid="image-viewer">
                <header class="tumult-image-viewer-bar">
                    <div class="tumult-image-viewer-meta">
                        <DialogTitle class="tumult-image-viewer-title">{{ text?.name }}</DialogTitle>
                        <DialogDescription class="tumult-image-viewer-desc">
                            {{ target?.message.senderName }} · {{ when }}
                        </DialogDescription>
                    </div>
                    <div class="tumult-image-viewer-actions">
                        <button type="button" class="tumult-image-viewer-button" @click="download">
                            <Icon name="download" /> Download
                        </button>
                        <a
                            v-if="src"
                            class="tumult-image-viewer-button"
                            :href="src"
                            target="_blank"
                            rel="noopener"
                        >
                            <Icon name="open-in-new" /> Open original
                        </a>
                        <button type="button" class="tumult-image-viewer-button" @click="copy">
                            <Icon name="content-copy" /> Copy image
                        </button>
                        <button
                            type="button"
                            class="tumult-image-viewer-button"
                            aria-label="Close"
                            @click="onOpenChange(false)"
                        >
                            <Icon name="close" />
                        </button>
                    </div>
                </header>
                <div
                    class="tumult-image-viewer-stage"
                    @wheel="onWheel"
                    @pointerdown="onPointerDown"
                    @pointermove="onPointerMove"
                    @pointerup="onPointerUp"
                    @pointercancel="onPointerUp"
                    @dblclick="resetView"
                >
                    <img
                        v-if="src"
                        class="tumult-image-viewer-image"
                        :src="src"
                        :alt="text?.alt"
                        :style="imageStyle"
                        :data-zoomed="scale > 1 ? 'true' : undefined"
                        draggable="false"
                    />
                    <p v-else-if="!error" class="tumult-image-viewer-status" role="status">Loading…</p>
                </div>
                <p v-if="error" class="tumult-image-viewer-status" role="alert">{{ error }}</p>
                <p v-else-if="notice" class="tumult-image-viewer-status" role="status">{{ notice }}</p>
            </DialogContent>
        </DialogPortal>
    </DialogRoot>
</template>

<style>
.tumult-image-viewer-overlay {
    position: fixed;
    inset: 0;
    background: var(--overlay-bg);
    z-index: var(--z-overlay);
}
.tumult-image-viewer {
    position: fixed;
    inset: 0;
    z-index: var(--z-overlay);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding-top: max(var(--space-3), env(safe-area-inset-top));
    padding-right: max(var(--space-3), env(safe-area-inset-right));
    padding-bottom: max(var(--space-3), env(safe-area-inset-bottom));
    padding-left: max(var(--space-3), env(safe-area-inset-left));
    color: var(--text-primary);
}
.tumult-image-viewer:focus-visible {
    outline: none;
}
.tumult-image-viewer-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: var(--space-2);
}
.tumult-image-viewer-meta {
    min-width: 0;
}
.tumult-image-viewer-title {
    margin: 0;
    font-size: var(--text-md);
    overflow-wrap: anywhere;
}
.tumult-image-viewer-desc {
    margin: 0;
    color: var(--text-secondary);
    font-size: var(--text-sm);
}
.tumult-image-viewer-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
}
.tumult-image-viewer-button {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    padding: var(--space-1) var(--space-2);
    border: var(--border-width) solid var(--border-default);
    border-radius: var(--control-radius);
    background: var(--surface-raised);
    color: var(--text-primary);
    font: inherit;
    font-size: var(--text-sm);
    text-decoration: none;
    cursor: pointer;
}
.tumult-image-viewer-button:hover {
    background: var(--surface-hover);
}
.tumult-image-viewer-button:focus-visible {
    outline: var(--focus-ring-outline) solid var(--focus-ring-color);
}
.tumult-image-viewer-stage {
    flex: 1;
    min-height: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    touch-action: none;
}
.tumult-image-viewer-image {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    user-select: none;
}
.tumult-image-viewer-image[data-zoomed] {
    cursor: grab;
}
.tumult-image-viewer-status {
    margin: 0;
    text-align: center;
    color: var(--text-secondary);
    font-size: var(--text-sm);
}
</style>
