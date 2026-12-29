import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'
import { ElMessage } from 'element-plus'
import 'element-plus/es/components/message/style/css'
import { isInIframe } from '../utils/token'
import { usePermissions } from '../composables/usePermissions'
import {
  notifyHostPluginUrlChanged,
  requestPendingRoleWriteHostHandoff,
} from '../utils/hostEvents'

declare module 'vue-router' {
  interface RouteMeta {
    title?: string
    public?: boolean
    requiresPermission?: string
  }
}

export const shouldRegisterDiagnostics = (isProduction: boolean) => !isProduction
const developmentRoutes: RouteRecordRaw[] = []
if (!import.meta.env.PROD) {
  developmentRoutes.push({
    path: '/api-diagnostics',
    name: 'ApiDiagnostics',
    component: () => import('../views/ApiDiagnostics.vue'),
    meta: { title: 'API 诊断', public: true }
  })
}

export const appRoutes: RouteRecordRaw[] = [
    {
      path: '/register',
      name: 'Register',
      component: () => import('../views/Register.vue'),
      meta: { public: true }
    },
    ...developmentRoutes,
    {
      path: '/',
      component: () => import('../layout/AppLayout.vue'),
      redirect: '/users',
      children: [
        {
          path: 'users',
          name: 'UserList',
          component: () => import('../views/UserList.vue'),
          meta: { requiresPermission: 'list-users' }
        },
        {
          path: 'users/create',
          name: 'UserCreate',
          component: () => import('../views/UserForm.vue'),
          meta: { requiresPermission: 'create-user' }
        },
        {
          path: 'users/:id/edit',
          name: 'UserEdit',
          component: () => import('../views/UserForm.vue'),
          meta: { requiresPermission: 'update-user' }
        },
        {
          path: 'users/batch-create',
          name: 'BatchCreate',
          component: () => import('../views/BatchCreateForm.vue'),
          meta: { title: '批量创建用户', requiresPermission: 'create-user' }
        },
        {
          path: 'role-write-operator',
          name: 'RoleWriteOperator',
          component: () => import('../views/RoleWriteOperator.vue'),
          meta: { title: '角色写入受控窗口', requiresPermission: 'change-role' }
        },
        {
          path: 'invitations',
          name: 'InvitationList',
          component: () => import('../views/InvitationList.vue'),
          meta: { title: '邀请管理', requiresPermission: 'manage-invitations' }
        },
        {
          path: 'organizations',
          name: 'OrganizationList',
          component: () => import('../views/OrganizationList.vue'),
          meta: { title: '组织管理', requiresPermission: 'manage-organizations' }
        },
      ]
    }
  ]

const router = createRouter({
  history: createWebHistory(),
  routes: appRoutes,
})

export function permissionGuard(
  to: { meta: { public?: boolean; requiresPermission?: string } },
  from: { name?: string | symbol | null | undefined }
): boolean | string {
  if (to.meta.public) return true

  const requiredPermission = to.meta.requiresPermission
  if (!requiredPermission) return true

  try {
    const { can } = usePermissions()
    if (can(requiredPermission as Parameters<typeof can>[0])) {
      return true
    }
    // 首次导航（from.name 为空）时直接放行，避免重定向回 '/' 产生无限循环
    // App.vue 的模板层会处理无 token / 无权限的展示
    if (!from.name) return true
    ElMessage.error('您没有权限访问此页面')
    return false
  } catch {
    ElMessage.error('权限验证失败，请稍后重试')
    if (!from.name) return true
    return false
  }
}

// Old bookmarks can contain an invitation code. Discard it before the host
// sees this public route, including when only the query string changes.
router.beforeEach((to) => {
  if (to.name === 'Register' && (to.hash || Object.keys(to.query).length)) {
    return { name: 'Register', query: {}, hash: '', replace: true }
  }
})
router.beforeEach(permissionGuard)

router.afterEach((to, _from, failure) => {
  if (failure) return
  notifyHostPluginUrlChanged(to.fullPath)
  requestPendingRoleWriteHostHandoff(to.path)
})

export default router
