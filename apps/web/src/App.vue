<script setup lang="ts">
import { RouterView } from "vue-router";
import { onMounted } from "vue";
import { router } from "./router.ts";
import { setupMobileDeepLinks } from "./mobile.ts";

onMounted(() => {
    setupMobileDeepLinks(router);
});
</script>

<template>
    <RouterView />
</template>
