<template>
  <div class="batch-create responsive-page">
    <!-- 表单阶段 -->
    <div v-if="phase === 'form' || phase === 'submitting'" class="form-card">
      <div class="form-header">
        <h3>{{ t('user.batch.title') }}</h3>
      </div>
      <el-form
        ref="formRef"
        :model="form"
        :rules="rules"
        label-position="top"
        class="responsive-form batch-create-form"
      >
        <el-form-item :label="t('user.batch.usernameTemplate')" prop="usernameTemplate">
          <el-input v-model="form.usernameTemplate" :placeholder="t('user.batch.usernameTemplatePlaceholder')" />
          <div class="form-hint">{{ t('user.batch.usernameTemplateHint') }}</div>
        </el-form-item>
        <el-form-item :label="t('user.batch.nicknameTemplate')" prop="nicknameTemplate">
          <el-input v-model="form.nicknameTemplate" :placeholder="t('user.batch.nicknameTemplatePlaceholder')" />
        </el-form-item>
        <el-form-item :label="t('user.batch.startNumber')" prop="startNumber">
          <el-input-number v-model="form.startNumber" :min="1" />
        </el-form-item>
        <el-form-item :label="t('user.batch.count')" prop="count">
          <el-input-number v-model="form.count" :min="1" :max="100" />
        </el-form-item>
        <el-form-item :label="t('user.batch.password')" prop="password">
          <el-input v-model="form.password" type="password" show-password :placeholder="t('user.batch.passwordPlaceholder')" />
          <div class="form-hint">{{ t('user.batch.passwordPolicyHint') }}</div>
        </el-form-item>
        <el-form-item :label="t('user.batch.role')" prop="role">
          <el-select v-model="form.role" style="width: 100%">
            <el-option v-for="opt in availableRoleOptions" :key="opt.value" :label="opt.label" :value="opt.value" />
          </el-select>
        </el-form-item>
        <el-form-item :label="t('user.batch.status')">
          <el-select v-model="form.status" style="width: 100%">
            <el-option :label="t('user.status.active')" :value="10" />
            <el-option :label="t('user.status.disabled')" :value="0" />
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
            :disabled="organizationsLoading || !!organizationsError"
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
      </el-form>

      <!-- 预览表格 -->
      <div class="preview-section responsive-table-surface">
        <h4>{{ t('user.batch.preview') }}</h4>
        <el-alert v-if="!usernameHasPlaceholder || !nicknameHasPlaceholder" type="warning" :closable="false" show-icon style="margin-bottom: 12px">
          {{ t('user.batch.previewNoPlaceholderWarning') }}
        </el-alert>
        <el-table :data="previewRows" border size="small">
          <el-table-column prop="index" :label="t('user.batch.previewIndex')" width="60" />
          <el-table-column prop="username" :label="t('user.batch.previewUsername')" />
          <el-table-column prop="nickname" :label="t('user.batch.previewNickname')" />
        </el-table>
        <div v-if="form.count > 10" class="preview-more">
          {{ t('user.batch.previewMore', { n: form.count - 10 }) }}
        </div>
      </div>

      <div class="form-actions responsive-actions">
        <p v-if="writeUnknown" role="status">{{ t('user.messages.writeUnknown') }}</p>
        <el-button v-else type="primary" :loading="phase === 'submitting'" @click="handleSubmit">
          {{ phase === 'submitting' ? t('user.batch.submitting') : t('user.batch.submit') }}
        </el-button>
        <el-button @click="$router.push('/users')">{{ t('common.cancel') }}</el-button>
      </div>
    </div>

    <!-- 结果阶段 -->
    <div v-if="phase === 'result'" class="form-card">
      <div class="form-header">
        <h3>{{ t('user.batch.resultTitle') }}</h3>
      </div>
      <div class="result-section">
        <el-alert v-if="resultData && resultData.failed === 0" type="success" :closable="false" show-icon>
          {{ t('user.batch.resultAllSuccess') }}
        </el-alert>
        <el-alert v-else-if="resultData && resultData.success === 0" type="error" :closable="false" show-icon>
          {{ t('user.batch.resultAllFailed') }}
        </el-alert>
        <el-alert v-else-if="resultData && resultData.failed > 0" type="warning" :closable="false" show-icon>
          {{ t('user.batch.resultPartialFailed') }}
        </el-alert>
        <div v-if="resultData" class="result-summary">
          <el-tag type="success">{{ t('user.batch.resultSuccess', { n: resultData.success }) }}</el-tag>
          <el-tag v-if="resultData.failed > 0" type="danger">{{ t('user.batch.resultFailed', { n: resultData.failed }) }}</el-tag>
        </div>
        <div v-if="failedItems.length > 0" class="failed-details">
          <h4>{{ t('user.batch.failedDetails') }}</h4>
          <el-table :data="failedItems" border size="small">
            <el-table-column prop="username" :label="t('user.batch.failedUsername')" />
            <el-table-column prop="error" :label="t('user.batch.failedReason')" />
          </el-table>
        </div>
        <div class="result-actions">
          <el-button type="primary" @click="$router.push('/users')">{{ t('user.batch.backToList') }}</el-button>
          <el-button @click="handleCreateAnother">{{ t('user.batch.createAnother') }}</el-button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { isUnconfirmedWrite } from '../utils/apiError'
import {
  ElAlert,
  ElButton,
  ElForm,
  ElFormItem,
  ElInput,
  ElInputNumber,
  ElMessage,
  ElOption,
  ElSelect,
  ElTable,
  ElTableColumn,
  ElTag,
} from 'element-plus'
import 'element-plus/es/components/alert/style/css'
import 'element-plus/es/components/button/style/css'
import 'element-plus/es/components/form/style/css'
import 'element-plus/es/components/form-item/style/css'
import 'element-plus/es/components/input/style/css'
import 'element-plus/es/components/input-number/style/css'
import 'element-plus/es/components/message/style/css'
import 'element-plus/es/components/option/style/css'
import 'element-plus/es/components/select/style/css'
import 'element-plus/es/components/table/style/css'
import 'element-plus/es/components/table-column/style/css'
import 'element-plus/es/components/tag/style/css'
import { ref, reactive, computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import type { FormInstance } from 'element-plus'
import { batchCreateUsers, listOrganizations, verifyCurrentToken } from '../api'
import type { BatchCreateResultItem, OrganizationItem } from '../api'

const { t } = useI18n()
const router = useRouter()

const ROLE_PRIORITY: Record<string, number> = { root: 4, admin: 3, manager: 2, user: 1 }

type PagePhase = 'form' | 'submitting' | 'result'

const phase = ref<PagePhase>('form')
const formRef = ref<FormInstance>()
const currentUserRoles = ref<string[]>([])
const resultData = ref<{ total: number; success: number; failed: number; results: BatchCreateResultItem[] } | null>(null)
const organizations = ref<OrganizationItem[]>([])
const organizationsLoading = ref(false)
const organizationsError = ref('')

const form = reactive({
  usernameTemplate: '',
  nicknameTemplate: '',
  startNumber: 1,
  count: 10,
  password: '',
  role: 'user',
  status: 10,
  organization_ids: [] as number[],
})

const WEAK_PASSWORDS = new Set([
  'password',
  'password123',
  'password123!',
  'password1234',
  'password1234!',
  'admin123456!',
  'qwerty123!',
  'qwerty123456!',
  'abc123456789!',
  'welcome12345!',
  'changeme1234!',
  'letmein12345!',
  'master123456!',
  'dragon123456!',
  'monkey123456!',
  'shadow123456!',
  'sunshine12345',
  'princess1234!',
  'football1234!',
  'charlie12345!',
  'passw0rd1234!',
  'iloveyou1234!',
  'trustno12345!',
  '123456789aa!',
  'abcdef123456!',
  'qwerty!@#$12',
  'admin!@#$1234',
  'p@ssw0rd1234',
  'p@$$w0rd1234',
  'test12345678!',
  'hello1234567!',
])

// --- Template parsing ---

interface TemplateParseResult {
  prefix: string
  suffix: string
  padLength: number
  hasPlaceholder: boolean
}

function parseTemplate(template: string): TemplateParseResult {
  const match = template.match(/\{(\d+)\}/)
  if (!match) {
    return { prefix: template, suffix: '', padLength: 0, hasPlaceholder: false }
  }
  const idx = match.index!
  const digits = match[1]
  const padLength = digits.length > 1 || digits === '0' ? digits.length : 0
  return {
    prefix: template.substring(0, idx),
    suffix: template.substring(idx + match[0].length),
    padLength,
    hasPlaceholder: true,
  }
}

function generateNames(parsed: TemplateParseResult, startNumber: number, count: number): string[] {
  if (!parsed.hasPlaceholder) {
    return new Array(count).fill(parsed.prefix) as string[]
  }
  const names: string[] = []
  for (let i = 0; i < count; i++) {
    const num = startNumber + i
    const numStr = parsed.padLength > 0 ? String(num).padStart(parsed.padLength, '0') : String(num)
    names.push(parsed.prefix + numStr + parsed.suffix)
  }
  return names
}

// --- Computed ---

const usernameParsed = computed(() => parseTemplate(form.usernameTemplate))
const nicknameParsed = computed(() => parseTemplate(form.nicknameTemplate))
const usernameHasPlaceholder = computed(() => usernameParsed.value.hasPlaceholder)
const nicknameHasPlaceholder = computed(() => nicknameParsed.value.hasPlaceholder)

const previewRows = computed(() => {
  const count = Math.min(form.count, 10)
  const usernames = generateNames(usernameParsed.value, form.startNumber, count)
  const nicknames = generateNames(nicknameParsed.value, form.startNumber, count)
  return usernames.map((u, i) => ({
    index: i + 1,
    username: u,
    nickname: nicknames[i],
  }))
})

function getRoleLevel(roles?: string[]): number {
  if (!roles || roles.length === 0) return 0
  return Math.max(...roles.map((r: string) => ROLE_PRIORITY[r] || 0))
}

const availableRoleOptions = computed(() => {
  const myLevel = getRoleLevel(currentUserRoles.value)
  return Object.entries(ROLE_PRIORITY)
    .filter(([role, level]: [string, number]) => level <= myLevel && role !== 'root')
    .sort(([, a]: [string, number], [, b]: [string, number]) => b - a)
    .map(([role]: [string, number]) => ({ value: role, label: t(`user.roles.${role}`) }))
})

const failedItems = computed(() => {
  if (!resultData.value) return []
  return resultData.value.results.filter((r: BatchCreateResultItem) => !r.success)
})

const rules = computed(() => ({
  usernameTemplate: [{ required: true, message: t('user.batch.validation.usernameTemplateRequired'), trigger: 'blur' }],
  nicknameTemplate: [{ required: true, message: t('user.batch.validation.nicknameTemplateRequired'), trigger: 'blur' }],
  password: [
    { required: true, message: t('user.batch.validation.passwordRequired'), trigger: 'blur' },
    { validator: validatePasswordRule, trigger: 'blur' },
  ],
  role: [{ required: true, message: t('user.batch.validation.roleRequired'), trigger: 'change' }],
}))

function countPasswordCategories(password: string): number {
  return [
    /[A-Z]/.test(password),
    /[a-z]/.test(password),
    /\d/.test(password),
    /[\W_]/.test(password),
  ].filter(Boolean).length
}

function normalizeAccountIdentifiers(usernames: string[]): string[] {
  return Array.from(new Set(
    usernames
      .map((username) => username.trim().toLowerCase())
      .filter((username) => username.length >= 3)
  ))
}

function getPasswordPolicyErrors(password: string, usernames: string[] = []): string[] {
  const errors: string[] = []

  if (password.length < 8 || password.length > 64) {
    errors.push(t('user.batch.validation.passwordLengthRange', '密码长度需为 8-64 个字符'))
  }

  if (countPasswordCategories(password) < 3) {
    errors.push(t('user.batch.validation.passwordCharacterCategories', '密码必须在大写字母、小写字母、数字、特殊字符中至少包含 3 类'))
  }

  if (WEAK_PASSWORDS.has(password.toLowerCase())) {
    errors.push(t('user.batch.validation.passwordTooCommon', '该密码过于常见，请选择更安全的密码'))
  }

  const lowerPassword = password.toLowerCase()
  const containsUsername = normalizeAccountIdentifiers(usernames).some((username) => lowerPassword.includes(username))
  if (containsUsername) {
    errors.push(t('user.batch.validation.passwordContainsUsername', '密码不能包含用户名信息'))
  }

  return errors
}

function validatePasswordRule(_rule: unknown, value: string, callback: (error?: Error) => void) {
  const errors = getPasswordPolicyErrors(value || '', generateNames(usernameParsed.value, form.startNumber, form.count))
  callback(errors.length > 0 ? new Error(errors.join('；')) : undefined)
}

function isBatchResultData(value: unknown): value is NonNullable<typeof resultData.value> {
  if (!value || typeof value !== 'object') return false
  const data = value as Partial<NonNullable<typeof resultData.value>>
  return typeof data.total === 'number'
    && typeof data.success === 'number'
    && typeof data.failed === 'number'
    && Array.isArray(data.results)
}

function showBatchResultMessage(result: NonNullable<typeof resultData.value>, message?: string) {
  if (result.failed === 0) return

  if (result.success === 0) {
    ElMessage.error(message || t('user.batch.messages.allFailed', '批量创建失败，请查看失败详情'))
    return
  }

  ElMessage.warning(t('user.batch.messages.partialFailed', '部分用户创建失败，请查看失败详情'))
}

// --- Actions ---

async function fetchCurrentUser() {
  try {
    const { data } = await verifyCurrentToken()
    currentUserRoles.value = data.data?.roles || []
  } catch { /* silent */ }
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

const writeUnknown = ref(false)
let validating = false

async function handleSubmit() {
  if (phase.value !== 'form' || validating || writeUnknown.value) return
  validating = true
  const valid = await formRef.value?.validate().catch(() => false)
  validating = false
  if (!valid) return

  if (form.role === 'root') {
    ElMessage.error(t('user.messages.rootRoleNotAllowed', '不允许将用户设置为 root 角色'))
    return
  }

  const usernames = generateNames(usernameParsed.value, form.startNumber, form.count)
  const nicknames = generateNames(nicknameParsed.value, form.startNumber, form.count)
  const passwordErrors = getPasswordPolicyErrors(form.password, usernames)
  if (passwordErrors.length > 0) {
    ElMessage.error(passwordErrors.join('；'))
    return
  }

  const users = usernames.map((username, i) => ({
    username,
    nickname: nicknames[i],
    password: form.password,
    role: form.role,
    status: form.status,
  }))

  phase.value = 'submitting'
  try {
    const { data } = await batchCreateUsers({
      users,
      organization_ids: [...form.organization_ids],
    })

    if (isBatchResultData(data?.data)) {
      resultData.value = data.data
      phase.value = 'result'
      showBatchResultMessage(data.data, data.code === 0 ? undefined : data.message)
      return
    }
    if (!Number(data?.code)) throw new Error('Missing batch result')
    phase.value = 'form'
    ElMessage.error(data.message || t('user.messages.operationFailed'))
  } catch (err: any) {
    const responseData = err.response?.data
    if (isBatchResultData(responseData?.data)) {
      resultData.value = responseData.data
      phase.value = 'result'
      showBatchResultMessage(responseData.data, responseData.message)
      return
    }

    phase.value = 'form'
    if (isUnconfirmedWrite(err)) {
      writeUnknown.value = true
      form.password = ''
      ElMessage.warning(t('user.messages.writeUnknown'))
      return
    }
    const errors = responseData?.errors
    const msg = Array.isArray(errors) && errors.length > 0
      ? errors.join('；')
      : responseData?.message || err.message || t('user.messages.operationFailed')
    ElMessage.error(msg)
  }
}

function handleCreateAnother() {
  // If there were failures, keep form params; otherwise reset
  if (resultData.value && resultData.value.failed === 0) {
    form.usernameTemplate = ''
    form.nicknameTemplate = ''
    form.password = ''
    form.startNumber = 1
    form.count = 10
  }
  resultData.value = null
  phase.value = 'form'
}

onMounted(() => {
  fetchCurrentUser()
  loadOrganizations()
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
.batch-create-form {
  max-width: 560px;
  padding: var(--spacing-lg);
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
  font-size: var(--font-size-sm);
  color: var(--text-muted);
  margin-top: 4px;
}
.form-hint-error {
  color: var(--danger-color, #f56c6c);
}
.preview-section {
  min-width: 0;
  padding: 0 var(--spacing-lg) var(--spacing-lg);
}
.preview-section h4 {
  margin: 0 0 8px;
  color: var(--text-primary);
}
.preview-more {
  text-align: center;
  padding: 8px;
  color: var(--text-muted);
  font-size: var(--font-size-sm);
}
.result-section {
  padding: var(--spacing-lg);
}
.result-summary {
  display: flex;
  gap: 8px;
  margin: 12px 0;
}
.failed-details {
  margin: 16px 0;
}
.failed-details h4 {
  margin: 0 0 8px;
  color: var(--text-primary);
}
.result-actions {
  margin-top: 16px;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.form-actions {
  padding: 0 var(--spacing-lg) var(--spacing-lg);
}

@media (max-width: 640px) {
  .batch-create-form {
    padding: var(--spacing-md);
  }

  .preview-section,
  .form-actions,
  .result-section {
    padding-left: var(--spacing-md);
    padding-right: var(--spacing-md);
  }
}
</style>
