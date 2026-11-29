<script setup lang="ts">
import NavBar from './NavBar.vue'
import AppFooter from './AppFooter.vue'
</script>

<template>
  <div class="app-shell">
    <NavBar />
    <div class="route-content"><RouterView /></div>
    <AppFooter />
  </div>
</template>

<style scoped>
.app-shell { display: flex; flex-direction: column; min-height: 100dvh; }
.route-content { flex: 1; }
</style>
