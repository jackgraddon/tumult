<script setup lang="ts">
import { RouterView } from "vue-router";
import { onMounted } from "vue";
import { router } from "./router.ts";
import { setupMobileDeepLinks } from "./mobile.ts";

onMounted(() => {
    // Registers Capacitor URL/back listeners once. AppView sets the back handler.
    setupMobileDeepLinks(router);
});
</script>

<template>
    <RouterView />
</template>
