<script setup lang="ts">
import Icon from "../icons/Icon.vue";
import { computed, onScopeDispose, ref, shallowRef, watch } from "vue";
import type { ChatClient, RoomSummary } from "@tumult/core";

import { useSubscribable } from "../subscribable.ts";
import { useFeedsReady } from "../feedsReady.ts";
import IconButton from "../primitives/IconButton.vue";
import SearchPanel from "./SearchPanel.vue";
import TimelineBody from "./TimelineBody.vue";

const props = defineProps<{
    client: ChatClient;
    room: RoomSummary | undefined;
    threadsEnabled?: boolean;
    /** Hide the settings gear for members who cannot send state events. */
    settingsAllowed?: boolean;
    /** Brief minimum skeleton while a rail click's route settles. */
    loading?: boolean | undefined;
    /** "Continue reading" jump prepared before this room mounted. */
    initialFocus?: { id: string; nonce: number } | null | undefined;
}>();

// Must be declared and re-emitted: an undeclared listener on this component
// falls through to the root <section> as a native attribute and never fires.
const emit = defineEmits<{
    "open-thread": [rootEventId: string];
    settings: [];
}>();

const typing = useSubscribable(props.client.typing);
// The body subscribes once in setup; remount it when the feeds come to exist.
const feedsReady = useFeedsReady(props.client);
const typingUsers = computed(() => (props.room ? typing.value.rooms[props.room.id] ?? [] : []));

function typingLabel(users: string[]): string {
    if (users.length === 0) return "";
    if (users.length === 1) return `${users[0]} is typing…`;
    if (users.length === 2) return `${users[0]} and ${users[1]} are typing…`;
    return `${users[0]} and ${users.length - 1} others are typing…`;
}

const searchOpen = ref(false);
// Nonce makes a repeat jump to the SAME hit re-fire the viewport watch.
const focusRequest = shallowRef<{ id: string; nonce: number } | null>(null);
let focusNonce = 0;

function onJumped(eventId: string): void {
    focusRequest.value = { id: eventId, nonce: ++focusNonce };
}

// Room switch: forget a pending jump and close the panel (fresh search scope).
watch(
    () => props.room?.id,
    () => {
        searchOpen.value = false;
        focusRequest.value = null;
    },
);

// External jump (e.g. desktop notification click): focus event in this room.
async function onJumpEvent(event: Event): Promise<void> {
    const detail = (event as CustomEvent<{ roomId?: string; eventId?: string }>).detail;
    if (!detail?.roomId || !detail.eventId) return;
    if (detail.roomId !== props.room?.id) return;
    try {
        await props.client.jumpTo(detail.roomId, detail.eventId);
    } catch {
        // Best-effort: still try to focus if it's already in the window.
    }
    focusRequest.value = { id: detail.eventId, nonce: ++focusNonce };
}
const onJumpEventListener = (event: Event): void => {
    void onJumpEvent(event);
};
window.addEventListener("tumult:jump-to-event", onJumpEventListener);
onScopeDispose(() => window.removeEventListener("tumult:jump-to-event", onJumpEventListener));
</script>

<template>
    <section class="tumult-timeline-pane" aria-label="Timeline">
        <header class="tumult-timeline-header">
            <div class="tumult-timeline-header-text">
                <h2>{{ room?.name ?? "Select a room" }}</h2>
                <p v-if="room?.topic" class="tumult-timeline-topic">{{ room.topic }}</p>
                <p v-if="typingUsers.length > 0" class="tumult-timeline-typing" role="status">
                    {{ typingLabel(typingUsers) }}
                </p>
            </div>
            <IconButton
                v-if="room"
                label="Search this room"
                :aria-pressed="searchOpen"
                @click="searchOpen = !searchOpen"
                ><Icon name="magnify" /></IconButton
            >
            <IconButton
                v-if="room && settingsAllowed !== false"
                label="Room settings"
                @click="emit('settings')"
                ><Icon name="cog" /></IconButton
            >
        </header>
        <!-- Keyed so one room's subscription is torn down before the next mounts,
             and so a body mounted before start() resubscribes once it can. -->
        <TimelineBody
            v-if="room"
            :key="`${room.id}:${feedsReady}`"
            :client="client"
            :room-id="room.id"
            :threads-enabled="threadsEnabled"
            :fully-read-event-id="room.fullyReadEventId"
            :focus-request="initialFocus ?? focusRequest"
            :loading="loading"
            @open-thread="(id: string) => emit('open-thread', id)"
        />
        <div v-else class="tumult-timeline-empty">
            <p>Pick a channel or conversation to start reading.</p>
        </div>
        <SearchPanel
            v-if="searchOpen && room"
            :client="client"
            :room-id="room.id"
            @jumped="onJumped"
            @close="searchOpen = false"
        />
    </section>
</template>

<style scoped>
.tumult-timeline-pane {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    background: var(--timeline-bg);
    color: var(--text-primary);
}
.tumult-timeline-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
    border-bottom: var(--border-width) solid var(--border-default);
}
.tumult-timeline-header-text {
    /* Absorb the slack so the icon buttons cluster at the right edge: with
       space-between and a third flex child, the search control would drift to
       the middle of the header and separate from settings. */
    flex: 1;
    min-width: 0;
}
.tumult-timeline-header h2 {
    margin: 0;
    font-size: var(--text-md);
}
.tumult-timeline-topic {
    margin: 0;
    color: var(--text-muted);
    font-size: var(--text-sm);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.tumult-timeline-typing {
    margin: 0;
    color: var(--text-secondary);
    font-size: var(--text-sm);
    font-style: italic;
}
.tumult-timeline-empty {
    flex: 1;
    display: grid;
    place-items: center;
    color: var(--text-muted);
}
</style>
