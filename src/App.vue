<template>
  <!-- 公开页面（如注册页）不需要 token -->
  <router-view v-if="isPublicRoute" />
  <template v-else>
    <router-view v-if="canRenderProtectedRoute" />

    <div v-else-if="accessDenied" class="access-denied" role="alert">
      您没有权限访问此页面
    </div>

    <!-- 握手状态 -->
    <Transition name="handshake-fade">
      <!-- 非 iframe：警告模态窗 -->
      <div v-if="showHandshake && !inIframe" key="warning" class="handshake-overlay">
        <div class="handshake-card">
          <div class="handshake-icon warn">⚠️</div>
          <h3 class="handshake-title">未在 iframe 中运行</h3>
          <p class="handshake-desc">此插件需要嵌入主系统中使用，直接访问无法完成握手授权。</p>
          <div class="handshake-steps">
            <div class="step done">✅ 页面加载完成</div>
            <div class="step done">✅ 发送 PLUGIN_READY</div>
            <div class="step warn">⚠️ 等待 INIT — 无父窗口，永不到达</div>
          </div>
        </div>
      </div>
      <!-- iframe 内：简单 loading -->
      <div v-else-if="showHandshake && inIframe" key="loading" class="handshake-inline">
        <div class="handshake-spinner spin">⚙️</div>
        <p class="handshake-text">正在与主系统握手…</p>
      </div>
    </Transition>
  </template>

  <!-- 全局版本号 -->
  <span class="global-version">{{ appVersion }}</span>
</template>

<script setup lang="ts">
import { ref, computed, onBeforeUnmount, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { isInIframe, getToken, setToken, removeAllTokens, removeRefreshToken, haveSameTokenActor } from './utils/token'
import { usePluginMessageBridge } from './composables/usePluginMessageBridge'
import { useAuthSession } from './composables/useAuthSession'
import { usePermissions, type Permissions } from './composables/usePermissions'
import { setThemeFromConfig } from './composables/useTheme'
import { clearArmedRoleWriteCanary, handleRoleWriteHostMessage, invalidatePendingSessionRequests } from './api'

declare const __APP_VERSION__: string
const appVersion = `v${__APP_VERSION__}`

const { t } = useI18n()

const route = useRoute()
// The early INIT handler or another parent-token listener can update localStorage
// before this bridge runs. Compare against the token this app actually accepted.
const hostToken = ref<string | null>(null)
const hasToken = computed(() => !!hostToken.value)
const inIframe = ref(isInIframe())
const { clearSession } = useAuthSession()
const { loaded, can, fetchPermissions } = usePermissions()

// 公开路由不需要 token 认证
const isPublicRoute = computed(() => route.meta.public === true)
const requiredPermission = computed(
  () => route.meta.requiresPermission as keyof Permissions | undefined,
)
const refreshPermissions = (force = false) => {
  void fetchPermissions(force).catch(() => undefined)
}
const canRenderProtectedRoute = computed(() => {
  if (!hasToken.value || !loaded.value) return false
  return requiredPermission.value ? can(requiredPermission.value) : true
})
const accessDenied = computed(() =>
  !isPublicRoute.value
  && hasToken.value
  && loaded.value
  && !!requiredPermission.value
  && !can(requiredPermission.value)
)

// 显示握手模态窗：非公开页面 且 (不在iframe 或 还没有token)
const showHandshake = computed(() =>
  !isPublicRoute.value && (!inIframe.value || !hasToken.value || !loaded.value)
)

function resetSession(nextToken: string | null) {
  clearSession()
  invalidatePendingSessionRequests(nextToken)
  if (hostToken.value || !nextToken) clearArmedRoleWriteCanary()
  hostToken.value = nextToken
}

function applyHostToken(value: string) {
  if (!inIframe.value) return
  const newToken = typeof value === 'string' ? value.trim() : ''
  if (!newToken) {
    // Do not sign out a different operator whose tab now owns shared storage.
    if (haveSameTokenActor(hostToken.value, getToken())) removeAllTokens()
    resetSession(null)
    return
  }
  if (!haveSameTokenActor(hostToken.value, newToken)) {
    removeRefreshToken()
    resetSession(newToken)
  } else {
    hostToken.value = newToken
  }
  setToken(newToken)
  refreshPermissions(true)
}

function onStorageChange() {
  if (!hostToken.value) return
  const current = getToken()
  if (current === hostToken.value) return
  if (!current || !haveSameTokenActor(hostToken.value, current)) {
    resetSession(null)
    return
  }
  hostToken.value = current
  refreshPermissions(true)
}

const { onMessage } = usePluginMessageBridge({
  onInit: (payload) => {
    applyHostToken(payload.token)
    setThemeFromConfig(payload.config)
  },
  onTokenUpdate: (newToken) => {
    applyHostToken(newToken)
  },
  onDestroy: () => applyHostToken('')
})

onMessage('ROLE_WRITE_CANARY_ARM_ACK', (payload) => {
  handleRoleWriteHostMessage('ROLE_WRITE_CANARY_ARM_ACK', (payload as Record<string, unknown>) ?? {})
})
onMessage('ROLE_WRITE_CANARY_HANDOFF', (payload) => {
  handleRoleWriteHostMessage('ROLE_WRITE_CANARY_HANDOFF', (payload as Record<string, unknown>) ?? {})
})

onMounted(() => {
  window.addEventListener('storage', onStorageChange)
  // Only an INIT received in this iframe can authorize the initial route.
  // localStorage alone may belong to another tab.
  const frame = window as Window & { __EARLY_INIT_PAYLOAD__?: { token?: string } | null }
  const early = frame.__EARLY_INIT_PAYLOAD__
  delete frame.__EARLY_INIT_PAYLOAD__
  if (inIframe.value && early?.token && early.token === getToken()) {
    applyHostToken(early.token)
  }
})
onBeforeUnmount(() => window.removeEventListener('storage', onStorageChange))
</script>

<style scoped>
.handshake-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.55);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 10000;
}

.handshake-card {
  background: #fff;
  border-radius: 16px;
  padding: 36px 40px;
  min-width: 360px;
  max-width: 480px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.25);
  text-align: center;
}

.handshake-icon {
  font-size: 40px;
  margin-bottom: 12px;
  line-height: 1;
}

.handshake-icon.spin {
  display: inline-block;
  animation: spin 2s linear infinite;
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

.handshake-title {
  margin: 0 0 8px;
  font-size: 18px;
  color: #303133;
}

.handshake-desc {
  margin: 0 0 20px;
  font-size: 13px;
  color: #909399;
  line-height: 1.6;
}

.handshake-steps {
  text-align: left;
  background: #f5f7fa;
  border-radius: 8px;
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 20px;
}

.step {
  font-size: 13px;
  color: #606266;
}

.step.done { color: #67c23a; }
.step.waiting { color: #909399; }
.step.warn { color: #e6a23c; }

.handshake-inline {
  position: fixed;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  background: var(--bg-page, #f5f7fa);
}
.access-denied {
  min-height: 240px;
  display: grid;
  place-items: center;
  color: #c45656;
  font-size: 16px;
}
.handshake-spinner { font-size: 36px; display: inline-block; }
.handshake-spinner.spin { animation: spin 2s linear infinite; }
.handshake-text { margin-top: 12px; font-size: 14px; color: #909399; }

/* 淡入淡出动画 */
.handshake-fade-enter-active,
.handshake-fade-leave-active {
  transition: opacity 0.4s ease;
}
.handshake-fade-enter-from,
.handshake-fade-leave-to {
  opacity: 0;
}

.global-version {
  position: fixed;
  right: 12px;
  bottom: 8px;
  font-size: 11px;
  color: #ccc;
  pointer-events: none;
  z-index: 9999;
  user-select: none;
}
</style>
