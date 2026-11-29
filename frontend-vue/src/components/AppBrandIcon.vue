<script setup lang="ts">
const icon = `${import.meta.env.BASE_URL}assets/fresheye-icon-`
</script>

<template>
  <img
    class="brand-logo"
    :src="`${icon}38.png`"
    :srcset="`${icon}38.png 1x, ${icon}76.png 2x`"
    width="38"
    height="38"
    alt=""
  />
</template>
