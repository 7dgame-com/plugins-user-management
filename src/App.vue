<template>
  <router-view v-if="isPublicRoute" />
  <template v-else>
    <div v-if="canRenderProtectedRoute" :inert="loading || !!failedRoute" :aria-busy="loading">
      <router-view :key="user?.id ?? user?.username" />
    </div>
    <div
      v-if="!canRenderProtectedRoute || loading || failedRoute"
      class="session-state"
      :role="accessDenied || failed ? 'alert' : 'status'"
      aria-live="polite"
    >
      <template v-if="!inIframe">
        <h1>{{ $t('pluginMeta.name') }}</h1>
        <p>{{ $t('pluginSession.fromHost') }}</p>
      </template>
      <template v-else-if="initTimedOut || failed || failedRoute">
        <p>
          {{
            $t(
              initTimedOut
                ? 'pluginSession.timeout'
                : failed
                  ? 'pluginSession.failed'
                  : 'pluginSession.pageFailed',
            )
          }}
        </p>
        <button type="button" @click="retry">{{ $t('pluginSession.retry') }}</button>
      </template>
      <p v-else-if="accessDenied && !loading">{{ $t('pluginSession.denied') }}</p>
      <template v-else>
        <div class="spinner" aria-hidden="true"></div>
        <p>{{ $t('pluginSession.connecting') }}</p>
      </template>
    </div>
  </template>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import { isInIframe, getToken, setToken, removeAllTokens, removeRefreshToken, haveSameTokenActor } from './utils/token'
import { usePluginMessageBridge } from './composables/usePluginMessageBridge'
import { useAuthSession } from './composables/useAuthSession'
import { usePageFailure } from './composables/usePageFailure'
import { notifyHostPluginUrlChanged } from './utils/hostEvents'
import { setThemeFromConfig } from './composables/useTheme'
import { usePermissions, type Permissions } from './composables/usePermissions'
import { clearArmedRoleWriteCanary, handleRoleWriteHostMessage, invalidatePendingSessionRequests } from './api'

const route = useRoute()
const inIframe = isInIframe()
const hostToken = ref<string | null>(null)
const hasToken = computed(() => !!hostToken.value)
const { user, loading, loaded, failed, fetchSession, resetSession } = useAuthSession()
const { failedRoute, retryPage } = usePageFailure()
const isPublicRoute = computed(() => route.meta.public === true)
const { can } = usePermissions()
const accessDenied = computed(() => {
  const permission = route.meta.requiresPermission as keyof Permissions | undefined
  return loaded.value && !!permission && !can(permission)
})
const canRenderProtectedRoute = computed(
  () => inIframe && hasToken.value && loaded.value && !!route.matched.length && !accessDenied.value,
)

function verify() {
  // useAuthSession owns the error state. A transient failure can be retried in place.
  void fetchSession(true).catch(() => undefined)
}

function applyToken(token: string) {
  if (!inIframe || (hostToken.value === token && !failed.value)) return
  if (!haveSameTokenActor(hostToken.value, token)) {
    resetSession()
    invalidatePendingSessionRequests(token)
    removeRefreshToken()
    if (hostToken.value) clearArmedRoleWriteCanary()
  }
  setToken(token)
  hostToken.value = token
  verify()
}

const { initTimedOut, onMessage } = usePluginMessageBridge({
  onInit: ({ token, config }) => {
    if (!inIframe) return

    setThemeFromConfig(config)
    applyToken(token)
  },
  onConnected: () => {
    // Initial navigation may commit before the host accepts iframe events.
    if (route.matched.length && !route.meta.public) notifyHostPluginUrlChanged(route.fullPath)
  },
  onTokenUpdate: applyToken,
  onDestroy: () => {
    if (!inIframe) return
    invalidatePendingSessionRequests(null)
    clearArmedRoleWriteCanary()
    removeAllTokens()
    resetSession()
    hostToken.value = null
  },
})

function retry() {
  if (initTimedOut.value) window.location.reload()
  else if (failed.value) verify()
  else retryPage()
}
onMessage('ROLE_WRITE_CANARY_ARM_ACK', (payload) => {
  handleRoleWriteHostMessage('ROLE_WRITE_CANARY_ARM_ACK', (payload as Record<string, unknown>) ?? {})
})
onMessage('ROLE_WRITE_CANARY_HANDOFF', (payload) => {
  handleRoleWriteHostMessage('ROLE_WRITE_CANARY_HANDOFF', (payload as Record<string, unknown>) ?? {})
})
</script>
