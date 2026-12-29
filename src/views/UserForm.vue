<template>
  <div class="user-form responsive-page">
    <div class="form-card">
      <div class="form-header">
        <h3>{{ isEdit ? t('user.editUser') : t('user.addUser') }}</h3>
      </div>
      <div v-if="pendingRole || writeUnknown" class="write-status" role="status">
        <p v-if="writeUnknown">{{ t('user.messages.writeUnknown') }}</p>
        <template v-else-if="pendingRole">
          <p>{{ pendingRoleMessage }}</p>
          <p>{{ t('user.role') }} · {{ t('user.roles.' + pendingRole.role) }}</p>
          <p v-if="roleConflict">{{ t('user.messages.roleConflict') }}</p>
          <p v-else-if="!roleVerified">{{ t('user.messages.writeUnknown') }}</p>
          <el-button
            v-if="!roleConflict && (canEditRole || !roleVerified)"
            :loading="loading"
            type="primary"
            data-testid="retry-role"
            @click="retryRole"
          >
            {{ t(roleVerified ? 'user.messages.retryRole' : 'user.messages.checkRole') }}
          </el-button>
        </template>
        <el-button :disabled="loading" @click="leaveEditor">{{ t('common.cancel') }}</el-button>
      </div>
      <el-form
        :disabled="!ready || loading || !!pendingRole || writeUnknown"
        ref="formRef"
        :model="form"
        :rules="rules"
        label-position="top"
        class="responsive-form user-editor-form"
        @submit.prevent="handleSubmit"
      >
        <el-form-item :label="t('user.username')" prop="username">
          <el-input
            v-model="form.username"
            :placeholder="t('user.usernamePlaceholder')"
            :disabled="isEdit"
          />
        </el-form-item>
        <el-form-item :label="t('user.nickname')">
          <el-input v-model="form.nickname" />
        </el-form-item>
        <el-form-item :label="t('user.email')" prop="email">
          <el-input v-model="form.email" :placeholder="t('user.emailPlaceholder')" />
        </el-form-item>
        <el-form-item :label="isEdit ? t('user.passwordEmptyHint') : t('user.password')" prop="password">
          <el-input
            v-model="form.password"
            type="password"
            :placeholder="isEdit ? t('user.passwordHint') : t('user.passwordPlaceholder')"
            show-password
          />
        </el-form-item>
        <el-form-item :label="t('common.status')" prop="status">
          <el-select v-model="form.status" style="width: 100%">
            <el-option :label="t('user.status.active')" :value="10" />
            <el-option :label="t('user.status.disabled')" :value="0" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="canEditRole" :label="t('user.role')" prop="role">
          <el-select v-model="form.role" style="width: 100%">
            <el-option
              v-for="opt in availableRoleOptions"
              :key="opt.value"
              :label="opt.label"
              :value="opt.value"
            />
          </el-select>
        </el-form-item>
        <el-form-item :label="t('organization.userOrganizations')">
          <el-select
            v-model="form.organization_ids"
            multiple
            filterable
            clearable
            style="width: 100%"
            :loading="organizationsLoading"
            :disabled="organizationsLoading || !!organizationsError || (isEdit && !originalOrganizations)"
            data-testid="organization-select"
          >
            <el-option
              v-for="organization in organizations"
              :key="organization.id"
              :label="organization.title"
              :value="organization.id"
            />
          </el-select>
          <div v-if="organizationsError" class="form-hint form-hint-error">
            {{ organizationsError }}
          </div>
        </el-form-item>
        <el-form-item v-if="!pendingRole && !writeUnknown" class="form-actions">
          <el-button type="primary" :loading="loading" native-type="submit">
            {{ isEdit ? t('user.saveChanges') : t('user.createUser') }}
          </el-button>
          <el-button @click="$router.back()">{{ t('common.cancel') }}</el-button>
        </el-form-item>
      </el-form>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  ElButton,
  ElForm,
  ElFormItem,
  ElInput,
  ElMessage,
  ElOption,
  ElSelect,
  type FormInstance,
} from 'element-plus'
import 'element-plus/es/components/button/style/css'
import 'element-plus/es/components/form/style/css'
import 'element-plus/es/components/form-item/style/css'
import 'element-plus/es/components/input/style/css'
import 'element-plus/es/components/message/style/css'
import 'element-plus/es/components/option/style/css'
import 'element-plus/es/components/select/style/css'
import { ref, reactive, computed, onBeforeUnmount, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import {
  changePluginUserRole,
  createPluginUser,
  getPluginUserDetail,
  listOrganizations,
  type OrganizationItem,
  updatePluginUser,
  verifyCurrentToken
} from '../api'
import { usePermissions } from '../composables/usePermissions'
import { assertPluginUserWriteSucceeded, formatApiError, isUnconfirmedWrite } from '../utils/apiError'
import { createPluginUserWriteIdempotencyKey } from '../utils/writeId'
import { globalRoles, readPendingRole, savePendingRole, type PendingRole } from '../utils/roleRecovery'

const { t } = useI18n()

const ROLE_PRIORITY: Record<string, number> = { root: 4, admin: 3, manager: 2, user: 1 }

const { can } = usePermissions()

const route = useRoute()
const router = useRouter()
const formRef = ref<FormInstance>()
const loading = ref(false)
const organizations = ref<OrganizationItem[]>([])
const organizationsLoading = ref(false)
const organizationsError = ref('')

// This editor belongs to one target for its entire lifetime, including
// validation, profile updates and a follow-up role change.
const targetId = String(route.params.id ?? '')
const isEdit = !!targetId
let disposed = false
onBeforeUnmount(() => { disposed = true })
const isCurrent = () => !disposed && String(route.params.id ?? '') === targetId

const currentUserRoles = ref<string[]>([])
let originalProfile: { nickname: string; email: string; status: number } | undefined
const originalRole = ref('')
const originalRoles = ref<string[]>([])
const originalOrganizations = ref<number[] | null>(null)
const ready = ref(false)
const writeUnknown = ref(false)
const pendingRole = ref<PendingRole | null>(null)
const pendingRoleMessage = computed(() => t(pendingRole.value?.roleOnly
  ? 'user.messages.rolePending'
  : 'user.messages.profileSaved'))
const roleVerified = ref(false)
const roleConflict = computed(() => pendingRole.value && roleVerified.value &&
  originalRoles.value.join() !== pendingRole.value.expectedRoles.join())
let storageKey = ''

const form = reactive({
  username: '',
  nickname: '',
  email: '',
  password: '',
  status: 10,
  role: '',
  organization_ids: [] as number[],
})

function getRoleLevel(roles?: string[]): number {
  if (!roles || roles.length === 0) return 0
  return Math.max(...roles.map(r => ROLE_PRIORITY[r] || 0))
}

function getHighestRole(roles?: string[]): string {
  if (!roles || roles.length === 0) return 'user'
  return roles.reduce((highest, r) => (ROLE_PRIORITY[r] || 0) > (ROLE_PRIORITY[highest] || 0) ? r : highest, roles[0])
}

const availableRoleOptions = computed(() => {
  const myLevel = getRoleLevel(currentUserRoles.value)
  return Object.entries(ROLE_PRIORITY)
    .filter(([role, level]) => level <= myLevel && role !== 'root')
    .sort(([, a], [, b]) => b - a)
    .map(([role]) => ({ value: role, label: t(`user.roles.${role}`) }))
})

const canEditRole = computed(() => {
  if (!can('change-role')) return false
  if (!isEdit) return false
  const myLevel = getRoleLevel(currentUserRoles.value)
  const targetLevel = ROLE_PRIORITY[originalRole.value] || 0
  return targetLevel <= myLevel
})

const rules = computed(() => ({
  username: [{ required: true, message: t('user.messages.usernameRequired'), trigger: 'blur' }],
  password: isEdit
    ? []
    : [{ required: true, message: t('user.messages.passwordRequired'), trigger: 'blur' }]
}))

async function fetchCurrentUser() {
  try {
    const { data } = await verifyCurrentToken()
    if (!isCurrent()) return
    currentUserRoles.value = data.data?.roles || []
    const actor = Number(data.data?.id)
    if (isEdit && Number.isSafeInteger(actor) && actor > 0) {
      storageKey = 'user-mgmt:pending-role:' + actor + ':' + targetId
    }
  } catch {
    // silent
  }
}

async function loadUser() {
  if (!isEdit) return true
  try {
    const { data } = await getPluginUserDetail(targetId)
    if (!isCurrent()) return false
    const user = data.data
    if (!user || (user.id != null && String(user.id) !== targetId) || !Array.isArray(user.roles)) {
      throw new Error('Unexpected user detail')
    }
    // 根用户不允许编辑
    if (Array.isArray(user.roles) && user.roles.includes('root')) {
      ElMessage.error(t('user.messages.rootUserProtected', '根用户不允许修改'))
      router.replace('/users')
      return false
    }
    form.username = user.username
    form.nickname = user.nickname || ''
    form.email = user.email || ''
    form.status = user.status
    // Detail responses may use the username as a display fallback for a null nickname.
    originalProfile = { nickname: form.nickname, email: form.email, status: form.status }
    const highest = getHighestRole(user.roles)
    form.role = highest
    originalRole.value = highest
    originalRoles.value = globalRoles(user.roles)
    originalOrganizations.value = Array.isArray(user.organizations)
      ? user.organizations.map((organization: { id: number }) => organization.id)
      : null
    form.organization_ids = [...(originalOrganizations.value ?? [])]
    return true
  } catch {
    if (!isCurrent()) return false
    ElMessage.error(t('user.messages.loadFailed'))
    if (!pendingRole.value) router.back()
    return false
  }
}

async function loadOrganizations() {
  organizationsLoading.value = true
  organizationsError.value = ''
  try {
    const { data } = await listOrganizations()
    if (!isCurrent()) return
    if (data.code === 0 && Array.isArray(data.data)) {
      organizations.value = data.data
      return
    }

    organizations.value = []
    organizationsError.value = t('organization.messages.selectorLoadFailed')
    ElMessage.error(organizationsError.value)
  } catch {
    if (!isCurrent()) return
    organizations.value = []
    organizationsError.value = t('organization.messages.selectorLoadFailed')
    ElMessage.error(organizationsError.value)
  } finally {
    organizationsLoading.value = false
  }
}

function setPendingRole(item: PendingRole | null) {
  pendingRole.value = item
  savePendingRole(storageKey, item)
}

function leaveEditor() {
  if (loading.value) return
  setPendingRole(null)
  router.push('/users')
}

function roleApplied() {
  if (!pendingRole.value || originalRole.value !== pendingRole.value.role ||
    !originalRoles.value.includes(pendingRole.value.role)) return false
  setPendingRole(null)
  ElMessage.success(t('user.messages.updateSuccess'))
  router.push('/users')
  return true
}

async function submitRole(item: PendingRole) {
  if (!isCurrent()) return
  try {
    const response = await changePluginUserRole(targetId, item.role, item.expectedRoles, item.correlationId)
    if (!isCurrent()) return
    assertPluginUserWriteSucceeded(response, t('user.messages.operationFailed'))
    setPendingRole(null)
    ElMessage.success(t('user.messages.updateSuccess'))
    router.push('/users')
  } catch {
    if (!isCurrent()) return
    // The request may have committed. Re-read before allowing another write.
    roleVerified.value = await loadUser()
    if (!isCurrent()) return
    if (!roleVerified.value || !roleApplied()) ElMessage.warning(pendingRoleMessage.value)
  }
}

async function retryRole() {
  if (!isCurrent() || loading.value || !pendingRole.value || roleConflict.value) return
  loading.value = true
  try {
    const checkOnly = !roleVerified.value
    roleVerified.value = await loadUser()
    if (!isCurrent() || !roleVerified.value || roleApplied() || checkOnly || roleConflict.value || !canEditRole.value) return
    if (!availableRoleOptions.value.some(option => option.value === pendingRole.value?.role)) return
    await submitRole(pendingRole.value)
  } finally {
    loading.value = false
  }
}

async function handleSubmit() {
  if (!isCurrent() || loading.value || !ready.value || pendingRole.value || writeUnknown.value) return
  loading.value = true
  try {
    if (formRef.value) {
      const valid = await formRef.value.validate().catch(() => false)
      if (!valid || !isCurrent()) return
    }

    const payload: Record<string, unknown> = {}
    if (form.password) payload.password = form.password
    if (!isEdit) {
      payload.username = form.username
      payload.nickname = form.nickname
      payload.email = form.email
      payload.status = form.status
      payload.organization_ids = [...form.organization_ids]
    } else {
      if (!originalProfile) return
      for (const key of ['nickname', 'email', 'status'] as const) {
        if (form[key] !== originalProfile[key]) payload[key] = form[key]
      }
      const original = originalOrganizations.value
      if (original && !organizationsLoading.value && !organizationsError.value &&
          (original.length !== form.organization_ids.length || original.some(id => !form.organization_ids.includes(id)))) {
        payload.organization_ids = [...form.organization_ids]
        payload.expected_organization_ids = [...original]
      }
    }

    if (isEdit) {
      const changeRole = canEditRole.value && form.role && form.role !== originalRole.value
      if (changeRole && !availableRoleOptions.value.some(option => option.value === form.role)) {
        ElMessage.error(t('user.messages.roleChangeFailed'))
        return
      }
      const hasProfileChanges = Object.keys(payload).length > 0
      const item = changeRole ? {
        role: form.role,
        roleOnly: !hasProfileChanges,
        expectedRoles: originalRoles.value.slice(),
        correlationId: createPluginUserWriteIdempotencyKey(),
        createdAt: Date.now(),
      } : null
      if (hasProfileChanges) {
        const response = await updatePluginUser({ id: targetId, ...payload })
        if (!isCurrent()) return
        assertPluginUserWriteSucceeded(response, t('user.messages.operationFailed'))
        form.password = ''
      }
      if (item) {
        setPendingRole(item)
        await submitRole(item)
        return
      }
      if (hasProfileChanges) ElMessage.success(t('user.messages.updateSuccess'))
    } else {
      const response = await createPluginUser(payload)
      if (!isCurrent()) return
      assertPluginUserWriteSucceeded(response, t('user.messages.operationFailed'))
      ElMessage.success(t('user.messages.createSuccess'))
    }
    router.push('/users')
  } catch (err: any) {
    if (!isCurrent()) return
    writeUnknown.value = isUnconfirmedWrite(err)
    if (writeUnknown.value) {
      form.password = ''
      ElMessage.warning(t('user.messages.writeUnknown'))
    } else {
      ElMessage.warning(formatApiError(err, t('user.messages.operationFailed')))
    }
  } finally {
    loading.value = false
  }
}

onMounted(async () => {
  const [, , loaded] = await Promise.all([fetchCurrentUser(), loadOrganizations(), loadUser()])
  if (!isCurrent() || !loaded) return
  pendingRole.value = readPendingRole(storageKey)
  roleVerified.value = true
  if (!roleApplied()) ready.value = true
})
</script>

<style scoped>
.form-card {
  width: 100%;
  min-width: 0;
  max-width: 100%;
  background: var(--bg-card);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-sm);
}

.write-status {
  padding: var(--spacing-lg);
  line-height: 1.6;
}

.user-editor-form {
  max-width: 500px;
  padding: var(--spacing-lg);
}

.form-actions :deep(.el-form-item__content) {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-sm);
}

.form-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}

.form-header {
  padding: var(--spacing-md) var(--spacing-lg);
  border-bottom: 1px solid var(--border-color);
}

.form-header h3 {
  margin: 0;
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
  color: var(--text-primary);
}

.form-hint {
  margin-top: var(--spacing-xs);
  font-size: var(--font-size-sm);
}

.form-hint-error {
  color: var(--danger-color, #f56c6c);
}

@media (max-width: 640px) {
  .write-status {
  padding: var(--spacing-lg);
  line-height: 1.6;
}

.user-editor-form {
    padding: var(--spacing-md);
  }
}
</style>
