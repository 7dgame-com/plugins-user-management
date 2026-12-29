import { flushPromises, mount } from '@vue/test-utils'
import { computed, defineComponent, h, inject, provide, type ComputedRef } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import UserList from '../views/UserList.vue'

const TABLE_ROWS_KEY = Symbol('tableRows')

const { actor, allowedActions, apiGet, changePluginUserRole, deletePluginUser, getPluginUserLoginAudit, verifyCurrentToken, messageError } = vi.hoisted(() => ({
  actor: { value: { id: 99, roles: ['root'] } },
  allowedActions: new Set(['list-users']),
  apiGet: vi.fn(),
  changePluginUserRole: vi.fn(),
  deletePluginUser: vi.fn(),
  getPluginUserLoginAudit: vi.fn(),
  verifyCurrentToken: vi.fn(),
  messageError: vi.fn(),
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
  }),
}))

vi.mock('element-plus', async (importOriginal) => ({
  ...await importOriginal<typeof import('element-plus')>(),
  ElMessage: {
    error: messageError,
    success: vi.fn(),
  },
}))

vi.mock('../composables/usePermissions', () => ({
  usePermissions: () => ({
    user: actor,
    can: (action: string) => allowedActions.has(action),
  }),
}))

vi.mock('../api', () => ({
  default: { get: apiGet },
  changePluginUserRole: (...args: unknown[]) => changePluginUserRole(...args),
  deletePluginUser: (...args: unknown[]) => deletePluginUser(...args),
  getPluginUserLoginAudit: (...args: unknown[]) => getPluginUserLoginAudit(...args),
  getPluginUsers: (...args: unknown[]) => apiGet(...args),
  verifyCurrentToken: (...args: unknown[]) => verifyCurrentToken(...args),
}))

const ElTableStub = defineComponent({
  props: ['data'],
  setup(props, { slots }) {
    provide(TABLE_ROWS_KEY, computed(() => props.data ?? []))
    return () => h('div', { class: 'el-table-stub' }, slots.default?.())
  },
})

const ElTableColumnStub = defineComponent({
  props: ['prop', 'fixed'],
  setup(props, { slots }) {
    const rows = inject<ComputedRef<any[]>>(TABLE_ROWS_KEY, computed(() => []))

    return () =>
      h(
        'div',
        { class: 'el-table-column-stub', 'data-prop': props.prop || '', 'data-fixed': props.fixed || undefined },
        rows.value.map((row, index) =>
          h(
            'div',
            { key: `${props.prop || 'column'}-${index}` },
            slots.default ? slots.default({ row }) : String(row[props.prop as string] ?? '')
          )
        )
      )
  },
})

const ElInputStub = defineComponent({
  props: ['modelValue'],
  emits: ['update:modelValue', 'clear', 'keyup'],
  template: '<input @keyup="$emit(`keyup`, $event)" :value="modelValue" @input="$emit(`update:modelValue`, $event.target.value)" />',
})

const ElPaginationStub = defineComponent({
  template: '<div class="pagination-stub" />',
})

const ElButtonStub = defineComponent({
  emits: ['click'],
  template: '<button @click="$emit(`click`)"><slot /></button>',
})

const ElDialogStub = defineComponent({
  props: ['modelValue', 'title'],
  template: '<section v-if="modelValue" class="dialog-stub"><h2>{{ title }}</h2><slot /></section>',
})

const ElEmptyStub = defineComponent({
  props: ['description'],
  template: '<div class="empty-stub">{{ description }}</div>',
})

const ElTagStub = defineComponent({
  template: '<span class="tag-stub"><slot /></span>',
})

const passthroughStub = defineComponent({
  template: '<div><slot /></div>',
})

function buildListResponse(organizations: Array<{ id: number; title: string; name: string }>) {
  return {
    data: {
      data: [
        {
          id: 1,
          username: 'alice',
          nickname: 'Alice',
          email: 'alice@example.com',
          roles: ['manager'],
          created_at: 1710000000,
          organizations,
        },
      ],
      pagination: {
        total: 1,
      },
    },
  }
}

function mountPage() {
  return mount(UserList, {
    global: {
      directives: {
        loading: () => {},
      },
      stubs: {
        ElTable: ElTableStub,
        ElTableColumn: ElTableColumnStub,
        ElInput: ElInputStub,
        ElButton: ElButtonStub,
        ElDialog: ElDialogStub,
        ElEmpty: ElEmptyStub,
        ElTag: ElTagStub,
        ElPagination: ElPaginationStub,
        ElIcon: passthroughStub,
        ElSelect: {
          props: ['modelValue', 'disabled'],
          emits: ['change'],
          template: '<select :value="modelValue" :disabled="disabled" @change="$emit(`change`, $event.target.value)"><slot /></select>',
        },
        ElOption: {
          props: ['value', 'label'],
          template: '<option :value="value">{{ label }}</option>',
        },
        ElPopconfirm: passthroughStub,
        ElTooltip: passthroughStub,
        Search: true,
        Plus: true,
        Clock: true,
      },
    },
  })
}

describe('UserList', () => {
  afterEach(() => vi.unstubAllGlobals())

  beforeEach(() => {
    apiGet.mockReset()
    changePluginUserRole.mockReset()
    deletePluginUser.mockReset()
    getPluginUserLoginAudit.mockReset()
    verifyCurrentToken.mockReset()
    messageError.mockReset()
    allowedActions.clear()
    allowedActions.add('list-users')

    actor.value = { id: 99, roles: ['root'] }
  })

  it('unpins actions on an iframe resize and completes an inline role change with a fresh read', async () => {
    let resize!: (width: number) => void
    const observe = vi.fn()
    const disconnect = vi.fn()
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: ResizeObserverCallback) {
        resize = width => callback([{ contentRect: { width } } as ResizeObserverEntry], this as unknown as ResizeObserver)
      }
      observe = observe
      disconnect = disconnect
    })
    allowedActions.add('change-role')
    const initial = buildListResponse([])
    initial.data.data[0].roles = ['manager', 'user']
    const updated = buildListResponse([])
    updated.data.data[0].roles = ['user']
    apiGet.mockResolvedValueOnce(initial).mockResolvedValueOnce(updated)
    let confirm!: () => void
    changePluginUserRole.mockImplementationOnce(() => new Promise(resolve => {
      confirm = () => resolve({ data: { code: 0 } })
    }))
    const wrapper = mountPage()
    await flushPromises()
    expect(observe).toHaveBeenCalledWith(wrapper.get('.table-card').element)
    const actions = () => wrapper.get('[data-prop=""]')
    resize(1440)
    await flushPromises()
    expect(actions().attributes('data-fixed')).toBe('right')
    for (const width of [1024, 350]) {
      resize(width)
      await flushPromises()
      expect(actions().attributes('data-fixed')).toBeUndefined()
    }
    const role = wrapper.get('[data-prop="roles"] select')
    expect(role.element).toHaveProperty('value', 'manager')
    await role.setValue('user')
    expect(changePluginUserRole).toHaveBeenCalledExactlyOnceWith(1, 'user', ['manager', 'user'])
    expect(role.attributes('disabled')).toBeDefined()
    confirm()
    await flushPromises()
    expect(apiGet).toHaveBeenCalledTimes(2)
    expect(role.element).toHaveProperty('value', 'user')
    expect(role.attributes('disabled')).toBeUndefined()
    resize(1400)
    await flushPromises()
    expect(actions().attributes('data-fixed')).toBe('right')
    wrapper.unmount()
    expect(disconnect).toHaveBeenCalledOnce()
  })

  it('keeps root rows protected even when the table has no resize observer', async () => {
    allowedActions.add('change-role')
    const response = buildListResponse([])
    response.data.data[0].roles = ['root']
    apiGet.mockResolvedValue(response)
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.get('[data-prop=""]').attributes('data-fixed')).toBeUndefined()
    expect(wrapper.find('[data-prop="roles"] select').exists()).toBe(false)
    expect(wrapper.text()).toContain('受保护')
  })

  it('renders organization titles from the user list payload', async () => {
    apiGet.mockResolvedValue(buildListResponse([
      { id: 1, title: 'Acme Studio', name: 'acme' },
      { id: 2, title: 'Global Team', name: 'global' },
    ]))

    const wrapper = mountPage()
    await flushPromises()

    const organizationColumn = wrapper.find('[data-prop="organizations"]')
    expect(organizationColumn.exists()).toBe(true)
    expect(organizationColumn.text()).toContain('Acme Studio')
    expect(organizationColumn.text()).toContain('Global Team')
  })

  it('renders a placeholder when the user has no organizations', async () => {
    apiGet.mockResolvedValue(buildListResponse([]))

    const wrapper = mountPage()
    await flushPromises()

    const organizationColumn = wrapper.find('[data-prop="organizations"]')
    expect(organizationColumn.exists()).toBe(true)
    expect(organizationColumn.text()).toContain('-')
  })

  it('opens login audit records from the user row actions', async () => {
    apiGet.mockResolvedValue(buildListResponse([{ id: 1, title: 'Acme Studio', name: 'acme' }]))
    getPluginUserLoginAudit.mockResolvedValue({
      data: {
        code: 0,
        data: {
          stats: {
            legacyUserId: 1,
            identityUserId: null,
            username: 'alice',
            loginCount: 2,
            failedLoginCount: 1,
            lastLoginAt: '2026-06-06T16:44:48.000Z',
            lastFailedLoginAt: null,
            updatedAt: '2026-06-06T16:44:48.000Z',
          },
          recentEvents: [
            {
              eventKey: 'event-1',
              eventType: 'login',
              success: true,
              occurredAt: '2026-06-06T16:44:48.000Z',
              source: 'legacy-backend',
              traceId: 'trace-1',
              metadata: {},
            },
          ],
        },
      },
    })

    const wrapper = mountPage()
    await flushPromises()

    const auditButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('user.loginAudit.action'))
    expect(auditButton).toBeTruthy()
    await auditButton!.trigger('click')
    await flushPromises()

    expect(getPluginUserLoginAudit).toHaveBeenCalledWith(1, expect.any(AbortSignal))
    expect(wrapper.text()).toContain('user.loginAudit.title - alice')
    expect(wrapper.text()).toContain('legacy-backend')
    expect(wrapper.text()).toContain('trace-1')
  })

  it('disables deleting the current signed-in user', async () => {
    allowedActions.add('delete-user')
    actor.value = { id: 1, roles: ['admin'] }
    apiGet.mockResolvedValue(buildListResponse([{ id: 1, title: 'Acme Studio', name: 'acme' }]))

    const wrapper = mountPage()
    await flushPromises()

    const deleteButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('common.delete'))

    expect(deleteButton).toBeTruthy()
    expect(deleteButton!.attributes('disabled')).toBeDefined()
    await deleteButton!.trigger('click')

    expect(deletePluginUser).not.toHaveBeenCalled()
  })

  it('uses the verified actor and ignores a superseded search response', async () => {
    let resolve!: (data: unknown) => void
    apiGet.mockReturnValueOnce(new Promise(done => { resolve = done }))
    const nextPage = buildListResponse([])
    nextPage.data.data[0]!.username = 'latest-result'
    apiGet.mockResolvedValueOnce(nextPage)
    const wrapper = mountPage()
    await wrapper.get('input').setValue('latest')
    await wrapper.get('input').trigger('keyup', { key: 'Enter' })
    await flushPromises()
    expect(verifyCurrentToken).not.toHaveBeenCalled()
    expect(apiGet).toHaveBeenCalledTimes(2)
    expect(apiGet.mock.calls[0]![1].aborted).toBe(true)
    expect(apiGet.mock.calls[1]![0].search).toBe('latest')
    resolve(buildListResponse([]))
    await flushPromises()
    expect(wrapper.text()).toContain('latest-result')
    wrapper.unmount()
  })

  it('offers retry instead of an empty table on network errors', async () => {
    apiGet.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(buildListResponse([]))
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('user.messages.fetchFailed')
    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('alice')
    wrapper.unmount()
  })

  it('never displays a late login audit under a different user name', async () => {
    const page = buildListResponse([])
    page.data.data.push({ ...page.data.data[0]!, id: 2, username: 'second-user' })
    page.data.pagination.total = 2
    apiGet.mockResolvedValue(page)
    const response = (traceId: string) => ({
      data: { code: 0, data: { stats: null, recentEvents: [{ eventKey: traceId, traceId, success: true }] } },
    })
    let finish!: (data: unknown) => void
    getPluginUserLoginAudit.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    getPluginUserLoginAudit.mockResolvedValueOnce(response('current-trace'))
    const wrapper = mountPage()
    await flushPromises()
    const actions = wrapper.findAll('button').filter(button => button.text().includes('user.loginAudit.action'))
    await actions[0]!.trigger('click')
    await actions[1]!.trigger('click')
    await flushPromises()
    expect(getPluginUserLoginAudit.mock.calls[0]![1].aborted).toBe(true)
    finish(response('obsolete-trace'))
    await flushPromises()
    expect(wrapper.text()).toContain('user.loginAudit.title - second-user')
    expect(wrapper.text()).toContain('current-trace')
    expect(wrapper.text()).not.toContain('obsolete-trace')
    wrapper.unmount()
  })
})
