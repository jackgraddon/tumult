<script setup lang="ts">
import { computed, ref, useId } from "vue";
import type { ChatClient, ImagePackDraft } from "@tumult/core";
import { reportError } from "@tumult/core/errors";

import Icon from "../icons/Icon.vue";
import EmoteImage from "./EmoteImage.vue";
import { PACK_IMAGE_ACCEPT, imageErrors, shortcodeFromFileName } from "./packEditor.ts";

/**
 * One pack's editable body: its name, image tiles with shortcodes, and upload
 * (pick or drop). Shared by the room pack manager and the personal pack page,
 * which own loading, saving and the dirty check.
 *
 * The draft is edited IN PLACE (see `draft` below); uploads land in the draft
 * they were started for, so switching packs mid-upload cannot drop an image
 * into the wrong one.
 */
const props = defineProps<{
    client: ChatClient;
    canEdit: boolean;
    namePlaceholder: string;
}>();

const emit = defineEmits<{
    /** A sentence for the owner's error line. */
    error: [message: string];
}>();

/**
 * The pack being edited. A model rather than a prop because the editor writes
 * into it in place: the owner keeps the saved copy to compare against.
 */
const draft = defineModel<ImagePackDraft>("draft", { required: true });

/** Uploads in flight; the owner blocks Save while it is above zero. */
const uploading = defineModel<number>("uploading", { default: 0 });

const nameId = `tumult-pack-name-${useId()}`;
const dragging = ref(false);
const fileInput = ref<HTMLInputElement | null>(null);
const errors = computed(() => imageErrors(draft.value.images));

async function upload(files: Iterable<File>): Promise<void> {
    if (!props.canEdit) return;
    const target = draft.value;
    for (const file of files) {
        if (!file.type.startsWith("image/")) continue;
        uploading.value++;
        try {
            const url = await props.client.uploadImagePackImage(file);
            if (draft.value !== target) continue;
            const taken = new Set(target.images.map((image) => image.shortcode));
            target.images.push({ shortcode: shortcodeFromFileName(file.name, taken), url, body: "", usage: [] });
        } catch (cause) {
            emit("error", reportError(cause, `Couldn't upload ${file.name}`));
        } finally {
            uploading.value--;
        }
    }
}

function onFilesPicked(event: Event): void {
    const input = event.target as HTMLInputElement;
    void upload(Array.from(input.files ?? []));
    input.value = "";
}

function onDrop(event: DragEvent): void {
    dragging.value = false;
    if (!props.canEdit) return;
    event.preventDefault();
    void upload(Array.from(event.dataTransfer?.files ?? []));
}

function onDragOver(event: DragEvent): void {
    if (!props.canEdit || !event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    dragging.value = true;
}

/**
 * What the pack is for, as one choice: MSC2545's `usage` list, where empty
 * means both. A pack of stickers stays out of the emoji picker and the other
 * way round.
 */
const usageId = `tumult-pack-usage-${useId()}`;
const usageChoice = computed<"both" | "emoticon" | "sticker">({
    get: () => {
        const usage = draft.value.usage;
        if (usage.length === 1 && usage[0] === "emoticon") return "emoticon";
        if (usage.length === 1 && usage[0] === "sticker") return "sticker";
        return "both";
    },
    set: (choice) => {
        draft.value.usage = choice === "both" ? [] : [choice];
    },
});

function removeImage(index: number): void {
    draft.value.images.splice(index, 1);
}
</script>

<template>
    <div class="tumult-pack-editor">
        <div class="tumult-packs-head">
            <div class="tumult-dialog-field tumult-packs-name">
                <label class="tumult-dialog-label" :for="nameId">Pack name</label>
                <input
                    :id="nameId"
                    v-model="draft.displayName"
                    class="tumult-dialog-input"
                    type="text"
                    :placeholder="props.namePlaceholder"
                    :readonly="!props.canEdit"
                />
            </div>
            <div class="tumult-dialog-field tumult-packs-usage">
                <label class="tumult-dialog-label" :for="usageId">Use as</label>
                <select :id="usageId" v-model="usageChoice" class="tumult-dialog-select" :disabled="!props.canEdit">
                    <option value="both">Emoji and stickers</option>
                    <option value="emoticon">Emoji only</option>
                    <option value="sticker">Stickers only</option>
                </select>
            </div>
            <slot name="aside" />
        </div>

        <div
            class="tumult-packs-images"
            :data-dragging="dragging ? 'true' : undefined"
            @dragover="onDragOver"
            @dragleave="dragging = false"
            @drop="onDrop"
        >
            <ul v-if="draft.images.length > 0" class="tumult-packs-grid" aria-label="Images">
                <li
                    v-for="(image, index) in draft.images"
                    :key="image.url"
                    class="tumult-packs-tile"
                    :data-invalid="errors.has(index) ? 'true' : undefined"
                >
                    <span class="tumult-packs-tile-image">
                        <EmoteImage :url="image.url" :alt="image.body || image.shortcode" :shortcode="image.shortcode" />
                    </span>
                    <span class="tumult-packs-code">
                        <input
                            v-model.trim="image.shortcode"
                            class="tumult-packs-code-input"
                            type="text"
                            spellcheck="false"
                            :aria-label="`Shortcode for image ${index + 1}`"
                            :aria-invalid="errors.has(index)"
                            :readonly="!props.canEdit"
                        />
                    </span>
                    <span v-if="errors.has(index)" class="tumult-packs-tile-error" role="alert">
                        {{ errors.get(index) }}
                    </span>
                    <button
                        v-if="props.canEdit"
                        type="button"
                        class="tumult-packs-remove"
                        :aria-label="`Remove :${image.shortcode}:`"
                        :title="`Remove :${image.shortcode}:`"
                        @click="removeImage(index)"
                    >
                        <Icon name="close" />
                    </button>
                </li>
            </ul>
            <p v-else class="tumult-packs-empty">
                {{ props.canEdit ? "No images yet. Upload some, or drop them here." : "This pack has no images." }}
            </p>
            <div v-if="props.canEdit" class="tumult-packs-upload">
                <input
                    ref="fileInput"
                    class="tumult-packs-file"
                    type="file"
                    multiple
                    :accept="PACK_IMAGE_ACCEPT"
                    tabindex="-1"
                    aria-hidden="true"
                    @change="onFilesPicked"
                />
                <button type="button" class="tumult-dialog-button" @click="fileInput?.click()">
                    <Icon name="paperclip" /> Upload images
                </button>
                <span class="tumult-dialog-hint">
                    {{ uploading > 0 ? `Uploading ${uploading}…` : "Square PNG, GIF or WebP, small files. Shortcodes come from the file names." }}
                </span>
            </div>
        </div>
    </div>
</template>

<style scoped>
.tumult-pack-editor {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    gap: var(--space-3);
}
.tumult-packs-head {
    display: flex;
    align-items: flex-end;
    gap: var(--space-3);
}
.tumult-packs-usage {
    flex-shrink: 0;
}
.tumult-packs-name {
    flex: 1;
    min-width: 0;
}
.tumult-packs-images {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--space-2);
    min-height: 0;
    padding: var(--space-2);
    overflow-y: auto;
    background: var(--surface-inset);
    border: var(--border-width) dashed transparent;
    border-radius: var(--radius-md);
}
.tumult-packs-images[data-dragging="true"] {
    border-color: var(--accent);
}
.tumult-packs-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(var(--emoji-pack-tile-width), 1fr));
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
}
.tumult-packs-tile {
    --emoji-inline-size: var(--emoji-pack-image-size);
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-1);
    padding: var(--space-2) var(--space-1);
    background: var(--surface-pane);
    border: var(--border-width) solid var(--border-default);
    border-radius: var(--radius-md);
}
.tumult-packs-tile[data-invalid="true"] {
    border-color: var(--danger);
}
.tumult-packs-tile-image {
    display: grid;
    place-items: center;
    height: var(--emoji-pack-image-size);
}
.tumult-packs-code {
    display: flex;
    align-items: center;
    width: 100%;
    color: var(--text-muted);
    font-size: var(--text-xs);
}
.tumult-packs-code-input {
    flex: 1;
    min-width: 0;
    padding: var(--space-0-5) var(--space-1);
    color: var(--input-text);
    font: inherit;
    text-align: center;
    background: transparent;
    border: var(--border-width) solid transparent;
    border-radius: var(--radius-sm);
}
.tumult-packs-code-input:hover:not(:read-only),
.tumult-packs-code-input:focus-visible {
    border-color: var(--input-border);
    outline: none;
    background: var(--input-bg);
}
.tumult-packs-tile-error {
    color: var(--danger);
    font-size: var(--text-xs);
    text-align: center;
}
.tumult-packs-remove {
    position: absolute;
    inset-block-start: var(--space-0-5);
    inset-inline-end: var(--space-0-5);
    display: grid;
    place-items: center;
    padding: var(--space-0-5);
    color: var(--text-muted);
    background: transparent;
    border: none;
    border-radius: var(--radius-sm);
    cursor: pointer;
    opacity: 0;
    transition: opacity var(--motion-fast) var(--motion-ease);
}
.tumult-packs-tile:hover .tumult-packs-remove,
.tumult-packs-remove:focus-visible {
    opacity: 1;
}
.tumult-packs-remove:hover {
    color: var(--text-primary);
    background: var(--state-hover);
}
.tumult-packs-empty {
    margin: 0;
    color: var(--text-muted);
    font-size: var(--text-sm);
}
.tumult-packs-upload {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
}
.tumult-packs-upload .tumult-dialog-button {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
}
.tumult-packs-upload .tumult-dialog-hint {
    margin: 0;
}
.tumult-packs-file {
    display: none;
}
.tumult-packs-empty {
    margin: 0;
    color: var(--text-muted);
    font-size: var(--text-sm);
}
</style>
