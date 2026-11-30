<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(defineProps<{ size?: 38 | 60 }>(), { size: 38 })
const icon = `${import.meta.env.BASE_URL}assets/fresheye-icon-`
const sourceSize = computed(() => props.size === 60 ? 76 : 38)
const denseSize = computed(() => props.size === 60 ? 192 : 76)
</script>

<template>
  <img
    class="brand-logo"
    :src="`${icon}${sourceSize}.png`"
    :srcset="`${icon}${sourceSize}.png 1x, ${icon}${denseSize}.png 2x`"
    :width="size"
    :height="size"
    alt=""
  />
</template>
