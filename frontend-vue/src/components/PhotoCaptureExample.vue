<script setup lang="ts">
import { useId } from 'vue'
import { useI18n } from '@/i18n'
import { PHOTO_EXAMPLE_STATES, type PhotoExampleState } from '@/utils/photoExample'

defineProps<{ mode: PhotoExampleState }>()
const emit = defineEmits<{ 'update:mode': [mode: PhotoExampleState] }>()

const { t } = useI18n()
const radioName = useId()
const sampleImage = `${import.meta.env.BASE_URL}assets/samples/highly-fresh.webp`
</script>

<template>
  <div class="photo-example">
    <fieldset class="photo-example-chooser">
      <legend>{{ t('guide.examples.choose') }}</legend>
      <div class="photo-example-options">
        <label v-for="state in PHOTO_EXAMPLE_STATES" :key="state" class="photo-example-choice">
          <input
            type="radio"
            :name="radioName"
            :value="state"
            :checked="mode === state"
            @change="emit('update:mode', state)"
          />
          <span>{{ t(`guide.examples.${state}.label`) }}</span>
        </label>
      </div>
    </fieldset>

    <div class="photo-example-layout">
      <figure class="photo-example-frame" :data-mode="mode">
        <img
          :src="sampleImage"
          :alt="t(`guide.examples.${mode}.alt`)"
          width="600"
          height="600"
          loading="lazy"
          decoding="async"
        />
      </figure>

      <div class="photo-example-details">
        <h3>{{ t(`guide.examples.${mode}.label`) }}</h3>
        <div class="photo-example-copy" aria-live="polite" aria-atomic="true">
          <p>{{ t(`guide.examples.${mode}.feature`) }}</p>
          <p class="photo-example-action">{{ t(`guide.examples.${mode}.action`) }}</p>
        </div>
        <p class="viewfinder-guide-note">
          <a
            class="text-link source-link"
            href="https://github.com/yance7/FreshEye/blob/c5d901979731603f18fca83c526bd1272ab90bd6/frontend-vue/public/assets/samples/highly-fresh.webp"
            target="_blank"
            rel="noopener noreferrer"
          >{{ t('guide.photo_source') }}</a>
        </p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.photo-example {
  container-type: inline-size;
  display: grid;
  gap: var(--space-4);
  min-inline-size: 0;
}

.photo-example-chooser {
  min-inline-size: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.photo-example-chooser legend {
  margin-block-end: var(--space-2);
  padding: 0;
  color: var(--foam);
  font-weight: 700;
}

.photo-example-options {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.photo-example-choice {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-block-size: 44px;
  min-inline-size: 0;
  max-inline-size: 100%;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--card);
  color: var(--foam);
  cursor: pointer;
  font-size: 0.875rem;
  font-weight: 650;
  overflow-wrap: anywhere;
  transition: none;
}

.photo-example-choice input {
  flex: none;
  inline-size: 1rem;
  block-size: 1rem;
  margin: 0;
  accent-color: var(--aqua);
}

.photo-example-choice:has(input:checked) {
  border-color: var(--aqua);
  background: color-mix(in srgb, var(--aqua) 12%, var(--card));
  color: var(--white);
}

.photo-example-choice:has(input:focus-visible) {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}

.photo-example-choice:has(input:focus-visible) input { outline: none; }

.photo-example-layout {
  display: grid;
  gap: var(--space-4);
}

.photo-example-frame {
  position: relative;
  aspect-ratio: 4 / 3;
  overflow: hidden;
  margin: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--ink);
}

.photo-example-frame img {
  position: absolute;
  inset: 0;
  inline-size: 100%;
  block-size: 100%;
  object-fit: cover;
  object-position: center;
  transition: none;
}

.photo-example-frame[data-mode='blur'] img { filter: blur(4px); }

.photo-example-frame[data-mode='glare']::after {
  position: absolute;
  inset: 0;
  background: radial-gradient(
    ellipse 23% 16% at 61.5% 41%,
    var(--white) 0 29%,
    color-mix(in srgb, var(--white) 93%, transparent) 39%,
    color-mix(in srgb, var(--white) 54%, transparent) 62%,
    transparent 100%
  );
  content: '';
  pointer-events: none;
}

.photo-example-details { min-inline-size: 0; }
.photo-example-details h3 { margin: 0 0 var(--space-2); color: var(--white); font-size: 1.0625rem; }
.photo-example-copy p { margin: 0; color: var(--foam); }

.photo-example-copy .photo-example-action {
  margin-block-start: var(--space-3);
  padding-inline-start: var(--space-3);
  border-inline-start: 2px solid var(--aqua);
  font-weight: 650;
}

.viewfinder-guide-note { margin: var(--space-2) 0 0; font-size: 0.875rem; }
.viewfinder-guide-note .source-link { min-block-size: 44px; transition: none; }

@container (min-width: 480px) {
  .photo-example-layout {
    grid-template-columns: minmax(0, min(50%, 360px)) minmax(0, 1fr);
    align-items: center;
    gap: var(--space-5);
  }
}
</style>
