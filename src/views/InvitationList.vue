<template>
  <div class="invitation-list responsive-page">
    <p class="toolbar" role="status">{{ t('register.instructions') }}</p>

    <!-- 邀请列表表格 -->
    <div class="table-card responsive-table-surface">
      <el-table :data="invitations" v-loading="loading" stripe>
        <el-table-column prop="code" :label="t('invitation.code')" width="120" />
        <el-table-column :label="t('invitation.quota')" width="100">
          <template #default="{ row }">
            {{ row.remaining }}/{{ row.quota }}
          </template>
        </el-table-column>
        <el-table-column :label="t('invitation.expiresAt')" width="180">
          <template #default="{ row }">
            {{ formatTime(row.expiresAt) }}
          </template>
        </el-table-column>
        <el-table-column prop="creatorName" :label="t('invitation.creator')" width="120" />
        <el-table-column prop="note" :label="t('common.note')" min-width="140" show-overflow-tooltip />
        <el-table-column :label="t('common.status')" width="100">
          <template #default="{ row }">
            <el-tag :type="statusTagType(row.status)" size="small">
              {{ statusLabel(row.status) }}
            </el-tag>
          </template>
        </el-table-column>
        <!-- @vue-generic {Invitation} -->
        <el-table-column :label="t('common.actions')" width="160" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="viewRecords(row)">{{ t('invitation.viewRecords') }}</el-button>
            <el-popconfirm
              v-if="row.status === 'active'"
              :title="t('invitation.revokeConfirm')"
              @confirm="revokeInvitation(row.code)"
            >
              <template #reference>
                <el-button link type="danger">{{ t('common.revoke') }}</el-button>
              </template>
            </el-popconfirm>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <!-- 注册记录 Dialog -->
    <el-dialog
      v-model="showRecordsDialog"
      :title="`${t('invitation.registrationRecords')} — ${recordsCode}`"
      width="min(560px, calc(100vw - 32px))"
    >
      <div class="responsive-table-surface">
        <el-table :data="records" v-loading="loadingRecords" stripe>
          <el-table-column prop="username" :label="t('user.username')" />
          <el-table-column prop="email" :label="t('user.email')" />
          <el-table-column :label="t('user.createdAt')" width="180">
            <template #default="{ row }">
              {{ formatTime(row.created_at) }}
            </template>
          </el-table-column>
        </el-table>
      </div>
      <el-empty v-if="!loadingRecords && records.length === 0" :description="t('invitation.noRecords')" />
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { assertPluginUserWriteSucceeded, isUnconfirmedWrite } from '../utils/apiError'
import {
  ElButton,
  ElDialog,
  ElEmpty,
  ElForm,
  ElFormItem,
  ElIcon,
  ElInput,
  ElInputNumber,
  ElLoadingDirective as vLoading,
  ElMessage,
  ElOption,
  ElPopconfirm,
  ElSelect,
  ElTable,
  ElTableColumn,
  ElTag,
} from 'element-plus'
import 'element-plus/es/components/button/style/css'
import 'element-plus/es/components/dialog/style/css'
import 'element-plus/es/components/empty/style/css'
import 'element-plus/es/components/form/style/css'
import 'element-plus/es/components/form-item/style/css'
import 'element-plus/es/components/icon/style/css'
import 'element-plus/es/components/input/style/css'
import 'element-plus/es/components/input-number/style/css'
import 'element-plus/es/components/loading/style/css'
import 'element-plus/es/components/message/style/css'
import 'element-plus/es/components/option/style/css'
import 'element-plus/es/components/popconfirm/style/css'
import 'element-plus/es/components/select/style/css'
import 'element-plus/es/components/table/style/css'
import 'element-plus/es/components/table-column/style/css'
import 'element-plus/es/components/tag/style/css'
import { ref, onMounted } from 'vue'
import type { FormInstance, FormRules } from 'element-plus'
import { Plus } from '@element-plus/icons-vue'
import { useI18n } from 'vue-i18n'
import api, { listPluginInvitationRecords, listPluginInvitations } from '../api'

const { t } = useI18n()

interface Invitation {
  code: string
  quota: number
  remaining: number
  expiresAt: number
  creatorName: string
  note: string
  status: 'active' | 'expired' | 'used_up'
}

interface Record {
  id: number
  username: string
  email: string
  created_at: number
}

const invitations = ref<Invitation[]>([])
const loading = ref(false)

// 注册记录
const showRecordsDialog = ref(false)
const loadingRecords = ref(false)
const recordsCode = ref('')
const records = ref<Record[]>([])

function statusTagType(status: string) {
  if (status === 'active') return 'success'
  if (status === 'expired') return 'info'
  return 'warning'
}

function statusLabel(status: string) {
  return t(`invitation.status.${status === 'active' ? 'active' : status === 'expired' ? 'expired' : 'usedUp'}`)
}

function formatTime(ts: number) {
  if (!ts) return '-'
  return new Date(ts * 1000).toLocaleString('zh-CN')
}

async function fetchInvitations() {
  loading.value = true
  try {
    const { data } = await listPluginInvitations()
    invitations.value = data
  } catch (err: any) {
    ElMessage.error(err.response?.data?.error || err.response?.data?.message || t('invitation.messages.fetchFailed'))
  } finally {
    loading.value = false
  }
}

const revoking = new Set<string>()

async function revokeInvitation(code: string) {
  if (revoking.has(code)) return
  revoking.add(code)
  try {
    const response = await api.post('/delete-invitation', { code })
    assertPluginUserWriteSucceeded(response, t('invitation.messages.revokeFailed'))
    ElMessage.success(t('invitation.messages.revokeSuccess'))
  } catch (err: any) {
    ElMessage.error(isUnconfirmedWrite(err) ? t('user.messages.writeUnknown') : err.response?.data?.message || t('invitation.messages.revokeFailed'))
  } finally {
    await fetchInvitations()
    revoking.delete(code)
  }
}

async function viewRecords(row: Invitation) {
  recordsCode.value = row.code
  records.value = []
  showRecordsDialog.value = true
  loadingRecords.value = true
  try {
    const { data } = await listPluginInvitationRecords(row.code)
    records.value = data
  } catch (err: any) {
    ElMessage.error(err.response?.data?.error || err.response?.data?.message || t('invitation.messages.recordsFailed'))
  } finally {
    loadingRecords.value = false
  }
}

onMounted(() => {
  fetchInvitations()
})
</script>

<style scoped>
.toolbar {
  margin: 0 0 var(--spacing-md);
  line-height: 1.7;
}

.table-card {
  background: var(--bg-card);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-sm);
  overflow: hidden;
}
</style>
