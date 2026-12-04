<script setup lang="ts">
import { computed } from "vue";
import type { MessageView } from "@tumult/core";

import EmoteImage from "../../emoji/EmoteImage.vue";
import { emoticonRuns } from "../../emoji/emoticonRuns.ts";

const props = defineProps<{ message: MessageView }>();

/** Custom emotes (MSC2545) split out of the plain body; text stays text. */
const runs = computed(() => emoticonRuns(props.message.body, props.message.content));
</script>

<template>
    <!-- Text renders as interpolated text, never v-html: security boundary. -->
    <p class="tumult-text-message">
        <template v-for="(run, index) in runs" :key="index">
            <EmoteImage v-if="run.kind === 'emote'" :url="run.url" :alt="run.body" :shortcode="run.shortcode" />
            <template v-else>{{ run.text }}</template>
        </template>
    </p>
</template>

<style scoped>
.tumult-text-message {
    margin: 0;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
}
</style>
