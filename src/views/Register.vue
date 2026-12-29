<template>
  <main class="registration">
    <section aria-labelledby="registration-title">
      <h1 id="registration-title">{{ t('register.title') }}</h1>
      <p>{{ t('register.instructions') }}</p>
      <a v-if="registrationUrl" :href="registrationUrl" target="_top" rel="noreferrer">{{ t('register.open') }}</a>
      <p v-else>{{ t('register.unavailable') }}</p>
    </section>
  </main>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { registrationPageFor } from '../utils/registrationPage'

const { t } = useI18n()
const registrationUrl = registrationPageFor(window.location.origin)
</script>

<style scoped>
.registration {
  display: grid;
  min-height: 100dvh;
  padding: 20px;
  place-items: center;
  background: var(--bg-page);
}
section {
  width: min(100%, 440px);
  padding: clamp(22px, 5vw, 36px);
  background: var(--bg-card);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-sm);
}
h1 {
  margin: 0;
  font-size: 24px;
  line-height: 1.4;
}
p {
  margin: 16px 0 0;
  line-height: 1.75;
}
a {
  display: block;
  margin-top: 24px;
  padding: 12px;
  border-radius: var(--radius-md);
  color: white;
  background: #167459;
  text-align: center;
  text-decoration: none;
}
a:focus-visible, a:hover {
  text-decoration: underline;
}
</style>
