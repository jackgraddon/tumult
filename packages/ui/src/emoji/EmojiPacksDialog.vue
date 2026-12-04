<script setup lang="ts">
import { computed, onScopeDispose, ref, shallowRef, watch } from "vue";
import { DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from "reka-ui";
import type { ChatClient, ImagePackDraft, RoomImagePack, Subscription } from "@tumult/core";
import { canEditImagePacks } from "@tumult/core/contract";
import { reportError } from "@tumult/core/errors";

import Icon from "../icons/Icon.vue";
import { useRoomPower } from "../members/power.ts";
import PackEditor from "./PackEditor.vue";
import { cloneDraft, imageErrors, packStateKey, sameDraft } from "./packEditor.ts";

/**
 * Manage the custom-emoji packs a room (or space) declares (MSC2545).
 *
 * A pack is room state, so sharing a pack IS sharing its room: members use it
 * there (and, for a space, in its rooms), and anyone who can see it may turn
 * on "Use everywhere" to carry it into every room. Editing needs the power to
 * send `m.room.image_pack`; without it the dialog is read-only apart from
 * that toggle, which writes the user's own account data.
 *
 * Edits are a draft saved as ONE state event: uploads happen as soon as files
 * are picked (to get their `mxc://` URIs), but nothing changes for the room
 * until Save.
 */
const props = defineProps<{
    client: ChatClient;
    open: boolean;
    roomId: string | undefined;
    roomName: string;
}>();

const emit = defineEmits<{
    close: [];
}>();

/** Sentinel selection for a pack that does not exist yet. */
const NEW_PACK = "\u0000new";

const packs = shallowRef<readonly RoomImagePack[]>([]);
let packSub: Subscription | null = null;
watch(
    () => (props.open ? props.roomId : undefined),
    (roomId) => {
        packSub?.unsubscribe();
        packSub = null;
        packs.value = [];
        if (!roomId) return;
        try {
            const feed = props.client.roomImagePacks(roomId);
            packs.value = feed.get();
            packSub = feed.subscribe((next) => (packs.value = next));
        } catch (cause) {
            error.value = reportError(cause, "Couldn't load this room's emoji packs");
        }
    },
    { immediate: true },
);
onScopeDispose(() => packSub?.unsubscribe());

const power = useRoomPower(props.client, () => (props.open ? props.roomId : undefined));
const canEdit = computed(() => (power.value ? canEditImagePacks(power.value) : false));

const selected = ref<string | null>(null);
const draft = ref<ImagePackDraft | null>(null);
const saving = ref(false);
const uploading = ref(0);
const error = ref("");
const confirmingDelete = ref(false);
/** A pack we created and are waiting to see echoed into the feed. */
const awaitingEcho = ref<string | null>(null);

const selectedPack = computed(() => packs.value.find((pack) => pack.stateKey === selected.value) ?? null);
const isNew = computed(() => selected.value === NEW_PACK);
const dirty = computed(() => {
    if (!draft.value) return false;
    if (isNew.value) return true;
    return selectedPack.value ? !sameDraft(draft.value, selectedPack.value) : false;
});
const errors = computed(() => imageErrors(draft.value?.images ?? []));
const canSave = computed(
    () => canEdit.value && dirty.value && errors.value.size === 0 && uploading.value === 0 && !saving.value,
);

function select(stateKey: string | null): void {
    selected.value = stateKey;
    awaitingEcho.value = null;
    confirmingDelete.value = false;
    error.value = "";
    const pack = packs.value.find((candidate) => candidate.stateKey === stateKey);
    draft.value = pack ? cloneDraft(pack) : null;
}

// Every open starts clean on the room's first pack; a pack that vanished
// (deleted elsewhere) drops the selection rather than editing a ghost.
watch(
    () => props.open,
    (isOpen) => {
        if (!isOpen) return;
        uploading.value = 0;
        saving.value = false;
        select(packs.value[0]?.stateKey ?? null);
    },
);
watch(packs, (list, previousList) => {
    if (selected.value === null || isNew.value) {
        if (selected.value === null && list[0]) select(list[0].stateKey);
        return;
    }
    const current = list.find((pack) => pack.stateKey === selected.value);
    if (!current) {
        // Our new pack has not come back from the server yet: keep editing it.
        if (selected.value === awaitingEcho.value) return;
        select(list[0]?.stateKey ?? null);
        return;
    }
    if (awaitingEcho.value === selected.value) awaitingEcho.value = null;
    // A save (ours or someone else's) landed while nothing was edited: follow
    // it. "Unedited" is judged against the PREVIOUS saved pack; against the
    // new one, every outside change would look like a local edit.
    const previous = previousList.find((pack) => pack.stateKey === selected.value);
    if (draft.value && previous && !saving.value && sameDraft(draft.value, previous)) draft.value = cloneDraft(current);
});

function newPack(): void {
    selected.value = NEW_PACK;
    confirmingDelete.value = false;
    error.value = "";
    draft.value = { displayName: "", avatarUrl: null, usage: [], images: [] };
}

function discard(): void {
    if (isNew.value) select(packs.value[0]?.stateKey ?? null);
    else select(selected.value);
}

async function save(): Promise<void> {
    const roomId = props.roomId;
    const current = draft.value;
    if (!roomId || !current || !canSave.value) return;
    const stateKey = isNew.value
        ? packStateKey(current.displayName, new Set(packs.value.map((pack) => pack.stateKey)))
        : selected.value!;
    saving.value = true;
    error.value = "";
    try {
        // The draft stays as typed; the feed catches up when the state event
        // echoes, which is what clears "dirty".
        if (isNew.value) awaitingEcho.value = stateKey;
        await props.client.saveImagePack(roomId, stateKey, cloneDraft(current));
        selected.value = stateKey;
    } catch (cause) {
        error.value = reportError(cause, "Couldn't save the emoji pack");
    } finally {
        saving.value = false;
    }
}

async function deletePack(): Promise<void> {
    const roomId = props.roomId;
    if (!roomId || isNew.value || selected.value === null) return;
    saving.value = true;
    error.value = "";
    try {
        if (selectedPack.value?.enabledEverywhere) {
            await props.client.setImagePackEverywhere(roomId, selected.value, false);
        }
        await props.client.saveImagePack(roomId, selected.value, null);
    } catch (cause) {
        error.value = reportError(cause, "Couldn't delete the emoji pack");
    } finally {
        saving.value = false;
        confirmingDelete.value = false;
    }
}

async function toggleEverywhere(event: Event): Promise<void> {
    const roomId = props.roomId;
    const pack = selectedPack.value;
    if (!roomId || !pack) return;
    const enabled = (event.target as HTMLInputElement).checked;
    error.value = "";
    try {
        await props.client.setImagePackEverywhere(roomId, pack.stateKey, enabled);
    } catch (cause) {
        error.value = reportError(cause, enabled ? "Couldn't turn the pack on everywhere" : "Couldn't turn the pack off");
        (event.target as HTMLInputElement).checked = !enabled;
    }
}

function onOpenChange(next: boolean): void {
    if (!next) emit("close");
}
</script>

<template>
    <DialogRoot :open="props.open" @update:open="onOpenChange">
        <DialogPortal>
            <DialogOverlay class="tumult-dialog-overlay" />
            <DialogContent class="tumult-dialog tumult-packs">
                <DialogTitle class="tumult-dialog-title">Emoji</DialogTitle>
                <DialogDescription class="tumult-dialog-desc">
                    Custom emoji packs in {{ props.roomName || "this room" }}. Everyone here can use them; turn on
                    “Use everywhere” to use a pack in all your rooms.
                </DialogDescription>

                <div class="tumult-packs-body">
                    <nav class="tumult-packs-list" aria-label="Emoji packs">
                        <button
                            v-for="pack in packs"
                            :key="pack.stateKey"
                            type="button"
                            class="tumult-packs-item"
                            :aria-current="pack.stateKey === selected ? 'true' : undefined"
                            :disabled="dirty && pack.stateKey !== selected"
                            :title="dirty && pack.stateKey !== selected ? 'Save or discard your changes first' : undefined"
                            @click="select(pack.stateKey)"
                        >
                            <span class="tumult-packs-item-name">{{ pack.displayName || props.roomName || "Untitled pack" }}</span>
                            <span class="tumult-packs-item-meta">
                                {{ pack.images.length }} {{ pack.images.length === 1 ? "image" : "images" }}
                                <Icon v-if="pack.enabledEverywhere" name="star-outline" aria-label="Used everywhere" />
                            </span>
                        </button>
                        <button
                            v-if="isNew"
                            type="button"
                            class="tumult-packs-item"
                            aria-current="true"
                        >
                            <span class="tumult-packs-item-name">{{ draft?.displayName || "New pack" }}</span>
                            <span class="tumult-packs-item-meta">Not saved</span>
                        </button>
                        <button
                            v-if="canEdit && !isNew && draft"
                            type="button"
                            class="tumult-packs-new"
                            :disabled="dirty"
                            @click="newPack"
                        >
                            <Icon name="plus" /> New pack
                        </button>
                    </nav>

                    <section v-if="draft" class="tumult-packs-editor" aria-label="Pack">
                        <PackEditor
                            v-model:uploading="uploading"
                            :client="props.client"
                            v-model:draft="draft"
                            :can-edit="canEdit"
                            :name-placeholder="props.roomName || 'Pack name'"
                            @error="error = $event"
                        >
                            <template #aside>
                                <label v-if="selectedPack" class="tumult-dialog-check tumult-packs-everywhere">
                                    <input
                                        type="checkbox"
                                        :checked="selectedPack.enabledEverywhere"
                                        @change="toggleEverywhere"
                                    />
                                    Use everywhere
                                </label>
                            </template>
                        </PackEditor>
                    </section>

                    <section v-else class="tumult-packs-editor tumult-packs-none">
                        <p class="tumult-packs-empty">
                            {{
                                canEdit
                                    ? "This room has no emoji packs yet. Create one to give everyone here custom emoji."
                                    : "This room has no emoji packs."
                            }}
                        </p>
                        <button v-if="canEdit" type="button" class="tumult-dialog-button tumult-dialog-primary" @click="newPack">
                            New pack
                        </button>
                    </section>
                </div>

                <p v-if="error" class="tumult-dialog-error" role="alert">{{ error }}</p>
                <p v-else-if="!canEdit && power" class="tumult-dialog-hint">
                    You can use these packs, but only someone allowed to change this room's settings can edit them.
                </p>

                <div class="tumult-dialog-actions tumult-packs-actions">
                    <template v-if="canEdit && selectedPack && !dirty">
                        <template v-if="confirmingDelete">
                            <span class="tumult-packs-confirm">Delete this pack for everyone?</span>
                            <button type="button" class="tumult-dialog-button" @click="confirmingDelete = false">Keep</button>
                            <button
                                type="button"
                                class="tumult-dialog-button tumult-dialog-danger"
                                :disabled="saving"
                                @click="deletePack"
                            >
                                Delete pack
                            </button>
                        </template>
                        <button v-else type="button" class="tumult-dialog-button tumult-packs-delete" @click="confirmingDelete = true">
                            Delete pack…
                        </button>
                    </template>
                    <span class="tumult-packs-spacer" />
                    <template v-if="dirty">
                        <button type="button" class="tumult-dialog-button" :disabled="saving" @click="discard">Discard</button>
                        <button
                            type="button"
                            class="tumult-dialog-button tumult-dialog-primary"
                            :disabled="!canSave"
                            @click="save"
                        >
                            {{ saving ? "Saving…" : isNew ? "Create pack" : "Save changes" }}
                        </button>
                    </template>
                    <button v-else type="button" class="tumult-dialog-button" @click="emit('close')">Done</button>
                </div>
            </DialogContent>
        </DialogPortal>
    </DialogRoot>
</template>

<style scoped>
.tumult-packs {
    display: flex;
    flex-direction: column;
    width: min(var(--emoji-pack-dialog-width), calc(100vw - var(--dialog-gutter)));
    max-height: calc(100vh - var(--dialog-gutter));
}
.tumult-packs-body {
    display: flex;
    flex: 1;
    min-height: 0;
    gap: var(--space-3);
    margin-block: var(--space-3);
}

/* Pack list ------------------------------------------------------------- */
.tumult-packs-list {
    display: flex;
    flex-direction: column;
    flex-shrink: 0;
    gap: var(--space-0-5);
    width: var(--emoji-pack-list-width);
    overflow-y: auto;
}
.tumult-packs-item,
.tumult-packs-new {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-0-5);
    padding: var(--space-1-5) var(--space-2);
    color: var(--text-secondary);
    font: inherit;
    font-size: var(--text-sm);
    text-align: start;
    background: transparent;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
}
.tumult-packs-item:hover:not(:disabled),
.tumult-packs-new:hover:not(:disabled) {
    background: var(--state-hover);
}
.tumult-packs-item[aria-current="true"] {
    color: var(--text-primary);
    background: var(--state-selected);
}
.tumult-packs-item:disabled,
.tumult-packs-new:disabled {
    opacity: var(--state-disabled-opacity);
    cursor: not-allowed;
}
.tumult-packs-item:focus-visible,
.tumult-packs-new:focus-visible {
    outline: var(--focus-ring-outline) solid var(--focus-ring-color);
}
.tumult-packs-item-name {
    max-width: 100%;
    overflow: hidden;
    font-weight: var(--weight-semibold);
    text-overflow: ellipsis;
    white-space: nowrap;
}
.tumult-packs-item-meta {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    color: var(--text-muted);
    font-size: var(--text-xs);
}
.tumult-packs-new {
    flex-direction: row;
    align-items: center;
    gap: var(--space-1);
    color: var(--accent);
}

/* Editor ---------------------------------------------------------------- */
.tumult-packs-editor {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    gap: var(--space-3);
}
.tumult-packs-none {
    align-items: flex-start;
    justify-content: center;
}
.tumult-packs-everywhere {
    flex-shrink: 0;
    padding-block-end: var(--space-2);
}
.tumult-packs-empty {
    margin: 0;
    color: var(--text-muted);
    font-size: var(--text-sm);
}

/* Actions --------------------------------------------------------------- */
.tumult-packs-actions {
    align-items: center;
}
.tumult-packs-spacer {
    flex: 1;
}
.tumult-packs-confirm {
    color: var(--text-secondary);
    font-size: var(--text-sm);
}
.tumult-packs-delete {
    color: var(--danger);
}
</style>
