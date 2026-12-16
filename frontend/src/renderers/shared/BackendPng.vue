<script setup lang="ts">
import { pngUrl } from '../../api/local'
defineProps<{ base64: string; label: string }>()
</script>

<template>
  <figure class="wb-figure">
    <img :src="pngUrl(base64)" :alt="label" />
    <figcaption>{{ label }}</figcaption>
  </figure>
</template>
