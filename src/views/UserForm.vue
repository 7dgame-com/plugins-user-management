<template>
  <div class="user-form responsive-page">
    <div class="form-card">
      <div class="form-header">
        <h3>{{ isEdit ? t('user.editUser') : t('user.addUser') }}</h3>
      </div>
      <div v-if="pendingRole || writeUnknown" class="write-status" role="status">
        <p v-if="writeUnknown">{{ t('user.messages.writeUnknown') }}</p>
        <template v-else-if="pendingRole">
          <p>{{ t('user.messages.profileSaved') }}</p>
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
import { ref, reactive, computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, type FormInstance } from 'element-plus'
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

const isEdit = computed(() => !!route.params.id)

const currentUserRoles = ref<string[]>([])
const originalRole = ref('')
const originalRoles = ref<string[]>([])
const originalOrganizations = ref<number[] | null>(null)
const ready = ref(false)
const writeUnknown = ref(false)
const pendingRole = ref<PendingRole | null>(null)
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
  if (!isEdit.value) return false
  const myLevel = getRoleLevel(currentUserRoles.value)
  const targetLevel = ROLE_PRIORITY[originalRole.value] || 0
  return targetLevel <= myLevel
})

const rules = computed(() => ({
  username: [{ required: true, message: t('user.messages.usernameRequired'), trigger: 'blur' }],
  password: isEdit.value
    ? []
    : [{ required: true, message: t('user.messages.passwordRequired'), trigger: 'blur' }]
}))

async function fetchCurrentUser() {
  try {
    const { data } = await verifyCurrentToken()
    currentUserRoles.value = data.data?.roles || []
    const actor = Number(data.data?.id)
    if (isEdit.value && Number.isSafeInteger(actor) && actor > 0) {
      storageKey = 'user-mgmt:pending-role:' + actor + ':' + route.params.id
    }
  } catch {
    // silent
  }
}

async function loadUser() {
  if (!isEdit.value) return true
  try {
    const { data } = await getPluginUserDetail(String(route.params.id))
    const user = data.data
    if (!user || (user.id != null && String(user.id) !== route.params.id) || !Array.isArray(user.roles)) {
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
    if (data.code === 0 && Array.isArray(data.data)) {
      organizations.value = data.data
      return
    }

    organizations.value = []
    organizationsError.value = t('organization.messages.selectorLoadFailed')
    ElMessage.error(organizationsError.value)
  } catch {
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
  try {
    const response = await changePluginUserRole(String(route.params.id), item.role, item.expectedRoles, item.correlationId)
    assertPluginUserWriteSucceeded(response, t('user.messages.operationFailed'))
    setPendingRole(null)
    ElMessage.success(t('user.messages.updateSuccess'))
    router.push('/users')
  } catch {
    // The request may have committed. Re-read before allowing another write.
    roleVerified.value = await loadUser()
    if (!roleVerified.value || !roleApplied()) ElMessage.warning(t('user.messages.profileSaved'))
  }
}

async function retryRole() {
  if (loading.value || !pendingRole.value || roleConflict.value) return
  loading.value = true
  try {
    const checkOnly = !roleVerified.value
    roleVerified.value = await loadUser()
    if (!roleVerified.value || roleApplied() || checkOnly || roleConflict.value || !canEditRole.value) return
    if (!availableRoleOptions.value.some(option => option.value === pendingRole.value?.role)) return
    await submitRole(pendingRole.value)
  } finally {
    loading.value = false
  }
}

async function handleSubmit() {
  if (loading.value || !ready.value || pendingRole.value || writeUnknown.value) return
  loading.value = true
  try {
    if (formRef.value) {
      const valid = await formRef.value.validate().catch(() => false)
      if (!valid) return
    }

    const payload: any = {
      nickname: form.nickname,
      email: form.email,
      status: form.status
    }
    if (!isEdit.value) payload.username = form.username
    if (form.password) payload.password = form.password
    if (!isEdit.value) {
      payload.organization_ids = [...form.organization_ids]
    } else if (originalOrganizations.value && !organizationsLoading.value && !organizationsError.value) {
      const original = originalOrganizations.value
      if (original.length !== form.organization_ids.length || original.some(id => !form.organization_ids.includes(id))) {
        payload.organization_ids = [...form.organization_ids]
        payload.expected_organization_ids = [...original]
      }
    }

    if (isEdit.value) {
      const changeRole = canEditRole.value && form.role && form.role !== originalRole.value
      if (changeRole && !availableRoleOptions.value.some(option => option.value === form.role)) {
        ElMessage.error(t('user.messages.roleChangeFailed'))
        return
      }
      const item = changeRole ? {
        role: form.role,
        expectedRoles: originalRoles.value.slice(),
        correlationId: createPluginUserWriteIdempotencyKey(),
        createdAt: Date.now(),
      } : null
      const response = await updatePluginUser({ id: route.params.id, ...payload })
      assertPluginUserWriteSucceeded(response, t('user.messages.operationFailed'))
      form.password = ''
      if (item) {
        setPendingRole(item)
        await submitRole(item)
        return
      }
      ElMessage.success(t('user.messages.updateSuccess'))
    } else {
      const response = await createPluginUser(payload)
      assertPluginUserWriteSucceeded(response, t('user.messages.operationFailed'))
      ElMessage.success(t('user.messages.createSuccess'))
    }
    router.push('/users')
  } catch (err: any) {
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
  if (!loaded) return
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
