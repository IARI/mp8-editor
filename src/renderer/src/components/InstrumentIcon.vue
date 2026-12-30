<script setup lang="ts">
import { ICONS, type Icon } from '../instruments'

defineProps<{ name: Icon }>()
</script>

<template>
  <svg class="instrument" viewBox="0 0 24 24" aria-hidden="true"><path :d="ICONS[name]" /></svg>
</template>
