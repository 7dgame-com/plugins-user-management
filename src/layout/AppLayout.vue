<template>
  <div class="app-layout" @keydown.esc="sidebarOpen = false">
    <!-- 侧边栏遮罩 -->
    <div
      v-if="sidebarOpen && hasAny()"
      class="sidebar-overlay"
      @click="sidebarOpen = false"
    />

    <!-- 抽屉式侧边栏 -->
    <aside v-if="hasAny()" id="plugin-navigation" class="sidebar" :class="{ open: sidebarOpen }"
        :inert="!sidebarOpen" :aria-label="t('pluginMeta.name')">
      <div class="sidebar-header">
        <span class="sidebar-title">用户管理</span>
        <button ref="closeButton" class="sidebar-close" :aria-label="t('pluginSession.closeMenu')" @click="sidebarOpen = false">
          <el-icon><Close /></el-icon>
        </button>
      </div>
      <nav class="sidebar-nav">
        <router-link
          v-if="can('list-users')"
          to="/users"
          class="sidebar-item"
          :class="{ active: $route.path === '/users' }"
          @click="sidebarOpen = false"
        >
          <el-icon><User /></el-icon>
          <span>用户列表</span>
        </router-link>
        <router-link
          v-if="can('create-user')"
          to="/users/create"
          class="sidebar-item"
          :class="{ active: $route.path === '/users/create' }"
          @click="sidebarOpen = false"
        >
          <el-icon><Plus /></el-icon>
          <span>添加用户</span>
        </router-link>
        <router-link
          v-if="can('create-user')"
          to="/users/batch-create"
          class="sidebar-item"
          :class="{ active: $route.path === '/users/batch-create' }"
          @click="sidebarOpen = false"
        >
          <el-icon><DocumentCopy /></el-icon>
          <span>批量创建</span>
        </router-link>
        <router-link
          v-if="can('manage-invitations')"
          to="/invitations"
          class="sidebar-item"
          :class="{ active: $route.path === '/invitations' }"
          @click="sidebarOpen = false"
        >
          <el-icon><Link /></el-icon>
          <span>邀请管理</span>
        </router-link>
        <router-link
          v-if="can('manage-organizations')"
          to="/organizations"
          class="sidebar-item"
          :class="{ active: $route.path === '/organizations' }"
          @click="sidebarOpen = false"
        >
          <el-icon><OfficeBuilding /></el-icon>
          <span>{{ t('organization.title') }}</span>
        </router-link>
      </nav>
    </aside>

    <!-- 主内容区 -->
    <div class="main-area" :inert="sidebarOpen">
      <header class="navbar">
        <button
          v-if="hasAny()"
          ref="menuButton" class="menu-btn" aria-controls="plugin-navigation" :aria-expanded="sidebarOpen" :aria-label="t('pluginSession.openMenu')"
          @click="sidebarOpen = true"
        >
          <el-icon :size="18"><Expand /></el-icon>
        </button>
        <h1 class="navbar-title">{{ $route.meta.title || '用户管理' }}</h1>
        <div class="navbar-spacer" />
        <div v-if="userInfo" class="user-info">
          <el-icon><User /></el-icon>
          <span>{{ userInfo.nickname || userInfo.username }}</span>
          <el-tag size="small" v-for="role in userInfo.roles" :key="role">{{ role }}</el-tag>
        </div>
      </header>
      <main class="content">
        <div v-if="!ready" class="loading-state">
          <el-icon class="is-loading" :size="24"><Loading /></el-icon>
        </div>
        <div v-else-if="loaded && !hasAny()" class="no-permission">
          <el-empty description="此插件目前仅对 root 用户开放" />
        </div>
        <router-view v-else :key="$route.path" />
      </main>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ElEmpty, ElIcon, ElTag } from 'element-plus'
import 'element-plus/es/components/empty/style/css'
import 'element-plus/es/components/icon/style/css'
import 'element-plus/es/components/tag/style/css'
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Close, User, Plus, Link, DocumentCopy, Loading, OfficeBuilding, Expand } from '@element-plus/icons-vue'
import { useAuthSession } from '../composables/useAuthSession'
import { usePermissions } from '../composables/usePermissions'

const { t } = useI18n()
const { user } = useAuthSession()
const { fetchPermissions, can, hasAny, loaded } = usePermissions()

const sidebarOpen = ref(false)
const closeButton = ref<HTMLButtonElement>()
const menuButton = ref<HTMLButtonElement>()
watch(sidebarOpen, open => {
  const target = open ? closeButton : menuButton
  target.value?.focus({ preventScroll: true })
}, { flush: 'post' })
const userInfo = computed(() => user.value)
const ready = ref(false)

onMounted(async () => {
  try {
    await fetchPermissions()
  } catch {
    // 静默失败，不影响页面使用
  } finally {
    ready.value = true
  }
})
</script>

<style scoped>
.app-layout {
  min-height: 100vh;
  width: 100%;
  min-width: 0;
  background: var(--bg-page);
}

.main-area {
  min-height: 100vh;
  width: 100%;
  min-width: 0;
}

.sidebar-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.3);
  z-index: 998;
  transition: opacity var(--transition-normal);
}

.sidebar {
  position: fixed;
  left: 0;
  top: 0;
  bottom: 0;
  width: 260px;
  background: var(--bg-card);
  border-right: 1px solid var(--border-color);
  box-shadow: var(--shadow-lg);
  z-index: 999;
  transform: translateX(-100%);
  transition: transform var(--transition-normal);
  display: flex;
  flex-direction: column;
}

.sidebar.open {
  transform: translateX(0);
}

.sidebar-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--spacing-md) var(--spacing-lg);
  border-bottom: 1px solid var(--border-color);
}

.sidebar-title {
  font-size: var(--font-size-xl);
  font-weight: var(--font-weight-bold);
  color: var(--primary-color);
}

.sidebar-close {
  background: none;
  border: none;
  cursor: pointer;
  color: var(--text-muted);
  padding: var(--spacing-xs);
  border-radius: var(--radius-sm);
  transition: all var(--transition-fast);
}

.sidebar-close:hover {
  color: var(--text-primary);
  background: var(--bg-hover);
}

.sidebar-nav {
  flex: 1;
  padding: var(--spacing-sm);
  overflow-y: auto;
}

.sidebar-item {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding: 12px var(--spacing-md);
  color: var(--text-secondary);
  text-decoration: none;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: all var(--transition-fast);
  margin-bottom: var(--spacing-xs);
  border: none;
  background: none;
  width: 100%;
  font-size: var(--font-size-md);
  font-family: var(--font-family);
}

.sidebar-item:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.sidebar-item.active {
  background: var(--primary-light);
  color: var(--primary-color);
  font-weight: var(--font-weight-medium);
}

.navbar {
  display: flex;
  align-items: center;
  gap: var(--spacing-md);
  padding: 0 var(--spacing-lg);
  height: 56px;
  background: var(--bg-card);
  border-bottom: 1px solid var(--border-color);
  box-shadow: var(--shadow-sm);
}

.menu-btn {
  background: var(--bg-secondary);
  border: 1px solid var(--border-color);
  cursor: pointer;
  color: var(--text-secondary);
  padding: var(--spacing-sm);
  border-radius: var(--radius-full);
  transition: all var(--transition-fast);
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: var(--shadow-sm);
}

.menu-btn:hover {
  background: var(--bg-hover);
  color: var(--primary-color);
  border-color: var(--border-color-hover);
}

.navbar-title {
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
  color: var(--text-primary);
}

.navbar-spacer {
  flex: 1;
}

.user-info {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
}

.content {
  padding: var(--spacing-lg);
  width: 100%;
  min-width: 0;
  max-width: 100%;
  overflow-x: clip;
}

.loading-state {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 200px;
  color: var(--text-muted);
}

@media (min-width: 1024px) {
  .content {
    padding: var(--spacing-xl);
  }
}

@media (max-width: 640px) {
  .navbar {
    padding: 0 var(--spacing-md);
  }

  .content {
    padding: var(--spacing-md);
  }

  .user-info > span,
  .user-info .el-tag {
    display: none;
  }
}

.sidebar { max-width: min(88vw, 320px); }
.navbar-title { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.main-area, .content { min-width: 0; }
@media (max-width: 760px) {
  .content { padding: 16px; }
  .navbar { padding: 0 16px; gap: 10px; }
  .user-info { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .sidebar { transition: none; }
}
</style>
