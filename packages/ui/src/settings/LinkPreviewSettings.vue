<script setup lang="ts">
import { useLinkPreviews } from "../timeline/linkPreview.ts";

// A self-contained block for the Appearance page: a device preference, so it
// lives in this browser/app and not on the account.
const previews = useLinkPreviews();
</script>

<template>
    <section v-if="previews" class="tumult-settings-section" data-testid="link-previews-settings">
        <h3 class="tumult-settings-heading">Link previews</h3>
        <p class="tumult-settings-note">
            Your homeserver fetches the page and sends back a card; this app never contacts the linked site itself.
        </p>
        <label class="tumult-dialog-check">
            <input
                type="checkbox"
                data-testid="link-previews-enabled"
                :checked="previews.prefs.value.enabled"
                @change="previews.set({ enabled: ($event.target as HTMLInputElement).checked })"
            />
            Show link previews
        </label>
        <label class="tumult-dialog-check">
            <input
                type="checkbox"
                data-testid="link-previews-encrypted"
                :checked="previews.prefs.value.encrypted"
                :disabled="!previews.prefs.value.enabled"
                @change="previews.set({ encrypted: ($event.target as HTMLInputElement).checked })"
            />
            Also in encrypted rooms
        </label>
        <p class="tumult-settings-note">
            In an encrypted room a preview tells your homeserver which link was sent, which end-to-end encryption
            otherwise keeps from it.
        </p>
    </section>
</template>
