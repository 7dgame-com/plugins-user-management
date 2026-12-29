import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import UserForm from '../views/UserForm.vue'

const {
  routeState,
  push,
  back,
  apiGet,
  apiPost,
  changePluginUserRole,
  createPluginUser,
  updatePluginUser,
  listOrganizations,
  verifyCurrentToken,
  messageError,
  messageWarning,
  messageSuccess,
  validateForm,
} = vi.hoisted(() => ({
  routeState: { params: {} as Record<string, string> },
  push: vi.fn(),
  back: vi.fn(),
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  changePluginUserRole: vi.fn(),
  createPluginUser: vi.fn(),
  updatePluginUser: vi.fn(),
  listOrganizations: vi.fn(),
  verifyCurrentToken: vi.fn(),
  messageError: vi.fn(),
  messageWarning: vi.fn(),
  messageSuccess: vi.fn(),
  validateForm: vi.fn(),
}))

vi.mock('vue-router', () => ({
  useRoute: () => routeState,
  useRouter: () => ({ push, back }),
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
    warning: messageWarning,
    success: messageSuccess,
  },
}))

vi.mock('../composables/usePermissions', () => ({
  usePermissions: () => ({ can: (action: string) => action === 'change-role' }),
}))

vi.mock('../api', () => ({
  default: { get: apiGet, post: apiPost },
  changePluginUserRole: (...args: unknown[]) => changePluginUserRole(...args),
  createPluginUser: (...args: unknown[]) => createPluginUser(...args),
  getPluginUserDetail: (...args: unknown[]) => apiGet(...args),
  listOrganizations: (...args: unknown[]) => listOrganizations(...args),
  updatePluginUser: (...args: unknown[]) => updatePluginUser(...args),
  verifyCurrentToken: (...args: unknown[]) => verifyCurrentToken(...args),
}))

const ElFormStub = defineComponent({
  emits: ['submit'],
  setup(_, { expose }) {
    expose({
      validate: (...args: unknown[]) => validateForm(...args),
    })

    return {}
  },
  template: '<form @submit="$emit(`submit`, $event)"><slot /></form>',
})

const ElFormItemStub = defineComponent({
  template: '<div><slot /></div>',
})

const ElInputStub = defineComponent({
  props: ['modelValue', 'disabled', 'type', 'placeholder'],
  emits: ['update:modelValue'],
  template: '<input :value="modelValue" :disabled="disabled" :type="type || `text`" :placeholder="placeholder" @input="$emit(`update:modelValue`, $event.target.value)" />',
})

const ElSelectStub = defineComponent({
  inheritAttrs: false,
  props: { modelValue: null, multiple: Boolean, disabled: Boolean, loading: Boolean },
  emits: ['update:modelValue'],
  computed: {
    selected: {
      get() { return this.modelValue },
      set(value: unknown) { this.$emit('update:modelValue', value) },
    },
  },
  template: `
    <select
      v-bind="$attrs"
      :multiple="multiple"
      :disabled="disabled"
      v-model="selected"
    >
      <slot />
    </select>
  `,
})

const ElOptionStub = defineComponent({
  props: ['value', 'label'],
  template: '<option :value="value">{{ label }}</option>',
})

const ElButtonStub = defineComponent({
  props: ['nativeType'],
  emits: ['click'],
  template: '<button :type="nativeType === `submit` ? `submit` : `button`" @click="$emit(`click`)"><slot /></button>',
})

function mountForm() {
  return mount(UserForm, {
    global: {
      stubs: {
        ElForm: ElFormStub,
        ElFormItem: ElFormItemStub,
        ElInput: ElInputStub,
        ElSelect: ElSelectStub,
        ElOption: ElOptionStub,
        ElButton: ElButtonStub,
      },
    },
  })
}

describe('UserForm', () => {
  beforeEach(() => {
    sessionStorage.clear()
    routeState.params = {}
    push.mockReset()
    back.mockReset()
    apiGet.mockReset()
    apiPost.mockReset()
    changePluginUserRole.mockReset()
    createPluginUser.mockReset()
    updatePluginUser.mockReset()
    listOrganizations.mockReset()
    verifyCurrentToken.mockReset()
    messageError.mockReset()
    messageWarning.mockReset()
    messageSuccess.mockReset()
    validateForm.mockReset()

    verifyCurrentToken.mockResolvedValue({ data: { data: { roles: ['root'] } } })
    listOrganizations.mockResolvedValue({
      data: {
        code: 0,
        data: [
          { id: 1, title: 'Acme Studio', name: 'acme' },
          { id: 2, title: 'Global Team', name: 'global' },
        ],
      },
    })
    apiPost.mockResolvedValue({ data: { code: 0 } })
    changePluginUserRole.mockResolvedValue({ data: { code: 0 } })
    createPluginUser.mockResolvedValue({ data: { code: 0 } })
    updatePluginUser.mockResolvedValue({ data: { code: 0 } })
    validateForm.mockResolvedValue(true)
  })

  it('submits selected organization ids when creating a user', async () => {
    const wrapper = mountForm()

    await flushPromises()

    const inputs = wrapper.findAll('input')
    await inputs[0].setValue('alice')
    await inputs[1].setValue('Alice Liddell')
    await inputs[2].setValue('alice@example.com')
    await inputs[3].setValue('secret123')
    expect(wrapper.get('[data-testid="organization-select"]').exists()).toBe(true)
    ;(wrapper.vm as any).form.organization_ids = [1, 2]
    await (wrapper.vm as any).handleSubmit()
    await flushPromises()

    expect(listOrganizations).toHaveBeenCalledTimes(1)
    expect(createPluginUser).toHaveBeenCalledWith(expect.objectContaining({
      username: 'alice',
      nickname: 'Alice Liddell',
      email: 'alice@example.com',
      organization_ids: [1, 2],
    }))
    expect(push).toHaveBeenCalledWith('/users')
  })

  it('loads existing data in edit mode and keeps username read-only', async () => {
    routeState.params = { id: '42' }
    apiGet.mockResolvedValue({
      data: {
        data: {
          username: 'alice',
          nickname: 'Alice Liddell',
          email: 'alice@example.com',
          status: 10,
          roles: ['manager'],
          organizations: [{ id: 1, title: 'Acme Studio', name: 'acme' }],
        },
      },
    })

    const wrapper = mountForm()

    await flushPromises()

    const inputs = wrapper.findAll('input')
    expect(inputs[0].element).toHaveProperty('value', 'alice')
    expect(inputs[0].attributes('disabled')).toBeDefined()
    expect(inputs[1].element).toHaveProperty('value', 'Alice Liddell')
    expect((wrapper.vm as any).form.organization_ids).toEqual([1])
  })

  it('submits nickname and replacement organization ids when editing a user', async () => {
    routeState.params = { id: '42' }
    apiGet.mockResolvedValue({
      data: {
        data: {
          username: 'alice',
          nickname: 'Alice Liddell',
          email: 'alice@example.com',
          status: 10,
          roles: ['manager'],
          organizations: [{ id: 1, title: 'Acme Studio', name: 'acme' }],
        },
      },
    })

    const wrapper = mountForm()

    await flushPromises()

    expect(wrapper.get('[data-testid="organization-select"]').exists()).toBe(true)
    ;(wrapper.vm as any).form.nickname = 'Alice Updated'
    ;(wrapper.vm as any).form.organization_ids = [2]
    ;(wrapper.vm as any).form.password = ''
    await (wrapper.vm as any).handleSubmit()
    await flushPromises()

    expect(updatePluginUser).toHaveBeenCalledWith(expect.objectContaining({
      id: '42',
      nickname: 'Alice Updated',
      organization_ids: [2],
      expected_organization_ids: [1],
    }))
    expect(updatePluginUser).toHaveBeenCalledWith(expect.not.objectContaining({
      username: expect.anything(),
    }))
    expect(updatePluginUser).toHaveBeenCalledWith(expect.not.objectContaining({
      password: expect.anything(),
    }))
  })

  it('does not report success when a 2xx response has a non-zero business code', async () => {
    createPluginUser.mockResolvedValueOnce({
      data: { code: 5001, message: '写入未完成' },
    })

    const wrapper = mountForm()
    await flushPromises()

    ;(wrapper.vm as any).form.username = 'alice'
    ;(wrapper.vm as any).form.password = 'Secret123!'
    await (wrapper.vm as any).handleSubmit()
    await flushPromises()

    expect(messageWarning).toHaveBeenCalledWith('写入未完成')
    expect(messageSuccess).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
  })

  it('rejects a 2xx direct-user response without an explicit zero business code', async () => {
    routeState.params = { id: '42' }
    apiGet.mockResolvedValue({
      data: {
        data: {
          id: 42,
          username: 'alice',
          nickname: 'Alice Liddell',
          status: 10,
          roles: ['manager'],
          organizations: [],
        },
      },
    })
    updatePluginUser.mockResolvedValueOnce({
      data: {
        id: 42,
        username: 'alice',
        nickname: 'Alice Updated',
        roles: ['manager', 'user'],
      },
    })

    const wrapper = mountForm()
    await flushPromises()

    ;(wrapper.vm as any).form.nickname = 'Alice Updated'
    await (wrapper.vm as any).handleSubmit()
    await flushPromises()

    expect(messageWarning).toHaveBeenCalledWith('user.messages.writeUnknown')
    await (wrapper.vm as any).handleSubmit()
    expect(updatePluginUser).toHaveBeenCalledTimes(1)
    expect(messageSuccess).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
  })

  it('rejects a legacy direct-user response for a different user without exposing its fields', async () => {
    routeState.params = { id: '42' }
    apiGet.mockResolvedValue({
      data: {
        data: {
          id: 42,
          username: 'alice',
          nickname: 'Alice Liddell',
          status: 10,
          roles: ['manager'],
          organizations: [],
        },
      },
    })
    updatePluginUser.mockResolvedValueOnce({
      data: {
        id: 41,
        username: 'manager',
        nickname: '管理员',
        roles: ['manager', 'user'],
      },
    })

    const wrapper = mountForm()
    await flushPromises()

    await wrapper.findAll('input')[1].setValue('Edited')
    await (wrapper.vm as any).handleSubmit()
    await flushPromises()

    expect(messageWarning).toHaveBeenCalledWith('user.messages.writeUnknown')
    await (wrapper.vm as any).handleSubmit()
    expect(updatePluginUser).toHaveBeenCalledTimes(1)
    expect(messageWarning).not.toHaveBeenCalledWith(expect.stringContaining('manager'))
    expect(messageSuccess).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
  })

  it('takes the submit lock before validation resolves', async () => {
    let resolveValidation!: (valid: boolean) => void
    validateForm.mockImplementationOnce(() => new Promise<boolean>((resolve) => {
      resolveValidation = resolve
    }))

    const wrapper = mountForm()
    await flushPromises()

    ;(wrapper.vm as any).form.username = 'alice'
    ;(wrapper.vm as any).form.password = 'Secret123!'
    const firstSubmit = (wrapper.vm as any).handleSubmit()
    const secondSubmit = (wrapper.vm as any).handleSubmit()

    expect(validateForm).toHaveBeenCalledTimes(1)
    expect(createPluginUser).not.toHaveBeenCalled()

    resolveValidation(true)
    await Promise.all([firstSubmit, secondSubmit])

    expect(createPluginUser).toHaveBeenCalledTimes(1)
    expect(push).toHaveBeenCalledTimes(1)
  })

  it('does not send organization ids when organization options fail to load during edit', async () => {
    routeState.params = { id: '42' }
    listOrganizations.mockRejectedValue(new Error('network'))
    apiGet.mockResolvedValue({
      data: {
        data: {
          username: 'alice',
          nickname: 'Alice Liddell',
          email: 'alice@example.com',
          status: 10,
          roles: ['manager'],
          organizations: [{ id: 1, title: 'Acme Studio', name: 'acme' }],
        },
      },
    })

    const wrapper = mountForm()

    await flushPromises()

    expect(messageError).toHaveBeenCalled()
    expect(wrapper.get('[data-testid="organization-select"]').attributes('disabled')).toBeDefined()

    await wrapper.findAll('input')[1].setValue('Edited')
    await (wrapper.vm as any).handleSubmit()
    await flushPromises()

    expect(updatePluginUser).toHaveBeenCalledWith(expect.not.objectContaining({
      organization_ids: expect.anything(),
    }))
  })

  it('shows a Chinese warning for Yii validation objects returned by create user', async () => {
    createPluginUser.mockRejectedValueOnce({
      response: {
        status: 422,
        data: {
          username: ['Username "dirui" has already been taken.'],
        },
      },
    })

    const wrapper = mountForm()
    await flushPromises()

    ;(wrapper.vm as any).form.username = 'dirui'
    ;(wrapper.vm as any).form.password = 'Secret123!'
    await (wrapper.vm as any).handleSubmit()
    await flushPromises()

    expect(messageWarning).toHaveBeenCalledWith('用户名“dirui”已存在')
    expect(push).not.toHaveBeenCalled()
  })

  it('combines password policy details from backend errors into one warning', async () => {
    createPluginUser.mockRejectedValueOnce({
      response: {
        status: 400,
        data: {
          code: 4003,
          message: '密码不符合要求',
          errors: [
            '密码长度不能少于 8 个字符',
            '密码必须在大写字母、小写字母、数字、特殊字符中至少包含 3 类',
          ],
        },
      },
    })

    const wrapper = mountForm()
    await flushPromises()

    ;(wrapper.vm as any).form.username = 'alice'
    ;(wrapper.vm as any).form.password = 'abc'
    await (wrapper.vm as any).handleSubmit()
    await flushPromises()

    expect(messageWarning).toHaveBeenCalledWith(
      '密码不符合要求：密码长度不能少于 8 个字符；密码必须在大写字母、小写字母、数字、特殊字符中至少包含 3 类'
    )
    expect(push).not.toHaveBeenCalled()
  })

  function prepareEditor(roles = ['user'], overrides: Record<string, unknown> = {}) {
    routeState.params = { id: '42' }
    verifyCurrentToken.mockResolvedValue({ data: { data: { id: 7, roles: ['root'] } } })
    apiGet.mockResolvedValue({ data: { data: {
      id: 42, username: 'alice', nickname: 'Saved', roles, organizations: [{ id: 1 }], status: 10,
      ...overrides,
    } } })
  }

  it('skips an unchanged edit and sends only the explicit organization clear and its old set', async () => {
    prepareEditor()
    const first = mountForm()
    await flushPromises()
    await first.get('form').trigger('submit')
    await flushPromises()
    expect(updatePluginUser).not.toHaveBeenCalled()
    expect(changePluginUserRole).not.toHaveBeenCalled()
    expect(messageSuccess).not.toHaveBeenCalled()
    expect(push).toHaveBeenCalledWith('/users')
    first.unmount()
    const second = mountForm()
    await flushPromises()
    await second.get('[data-testid="organization-select"]').setValue([])
    await second.get('form').trigger('submit')
    await flushPromises()
    expect(updatePluginUser).toHaveBeenCalledExactlyOnceWith({
      id: '42', organization_ids: [], expected_organization_ids: [1],
    })
  })

  it.each([null, '', 'alice'])('disables a user without writing back the displayed nickname %j', async nickname => {
    prepareEditor(['user'], { nickname, email: null })
    const wrapper = mountForm()
    await flushPromises()
    await wrapper.findAll('select')[0].setValue('0')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(updatePluginUser).toHaveBeenCalledExactlyOnceWith({ id: '42', status: 0 })
  })

  it('does not reactivate a user from a stale profile when replacing organizations', async () => {
    prepareEditor(['user'], { nickname: 'alice', email: null, status: 10 })
    const wrapper = mountForm()
    await flushPromises()
    // The account is now disabled elsewhere. Returning a field to its initial
    // value must not count as an explicit request to restore that field.
    await wrapper.findAll('select')[0].setValue('0')
    await wrapper.findAll('select')[0].setValue('10')
    await wrapper.get('[data-testid="organization-select"]').setValue(['1', '2'])
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(updatePluginUser).toHaveBeenCalledExactlyOnceWith({
      id: '42', organization_ids: [1, 2], expected_organization_ids: [1],
    })
  })

  it('keeps explicit clears and an intentional reactivation', async () => {
    prepareEditor(['user'], { email: 'alice@example.com', status: 0 })
    const wrapper = mountForm()
    await flushPromises()
    const inputs = wrapper.findAll('input')
    await inputs[1].setValue('')
    await inputs[2].setValue('')
    await wrapper.findAll('select')[0].setValue('10')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(updatePluginUser).toHaveBeenCalledExactlyOnceWith({
      id: '42', nickname: '', email: '', status: 10,
    })
  })

  it('retries a role-only edit without submitting an empty profile or claiming it was saved', async () => {
    prepareEditor()
    const wrapper = mountForm()
    await flushPromises()
    changePluginUserRole.mockRejectedValueOnce({ response: { status: 503 } })
    await wrapper.findAll('select')[1].setValue('manager')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(changePluginUserRole).toHaveBeenCalledExactlyOnceWith('42', 'manager', ['user'], expect.any(String))
    expect(wrapper.text()).toContain('user.messages.rolePending')
    expect(wrapper.text()).not.toContain('user.messages.profileSaved')
    wrapper.unmount()
    const refreshed = mountForm()
    await flushPromises()
    expect(refreshed.text()).toContain('user.messages.rolePending')
    await refreshed.get('[data-testid="retry-role"]').trigger('click')
    await flushPromises()
    expect(changePluginUserRole.mock.calls[1]).toEqual(changePluginUserRole.mock.calls[0])
    expect(updatePluginUser).not.toHaveBeenCalled()
    expect(messageSuccess).toHaveBeenCalledOnce()
  })

  it('rejects a second save after a lost profile response', async () => {
    prepareEditor()
    const wrapper = mountForm()
    await flushPromises()
    updatePluginUser.mockRejectedValueOnce({ response: { status: 503 } })
    await wrapper.findAll('input')[1].setValue('Edited')
    ;(wrapper.vm as any).form.role = 'admin'
    await (wrapper.vm as any).handleSubmit()
    await (wrapper.vm as any).handleSubmit()
    expect(wrapper.text()).toContain('user.messages.writeUnknown')
    expect(updatePluginUser).toHaveBeenCalledTimes(1)
    expect(changePluginUserRole).not.toHaveBeenCalled()
    expect(messageSuccess).not.toHaveBeenCalled()
  })

  it('does not submit a previous user after the target changes during validation', async () => {
    prepareEditor()
    const wrapper = mountForm()
    await flushPromises()
    let finish!: (valid: boolean) => void
    validateForm.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    await wrapper.findAll('input')[1].setValue('Changed')
    await wrapper.get('form').trigger('submit')
    routeState.params = { id: '43' }
    finish(true)
    await flushPromises()
    expect(updatePluginUser).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
  })

  it.each(['navigation', 'unmount'])('does not follow a late profile save with another role write after %s', async action => {
    prepareEditor()
    const wrapper = mountForm()
    await flushPromises()
    let finish!: () => void
    updatePluginUser.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ data: { code: 0 } })
    }))
    await wrapper.findAll('input')[1].setValue('Changed')
    await wrapper.findAll('select')[1].setValue('manager')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(updatePluginUser).toHaveBeenCalledExactlyOnceWith({ id: '42', nickname: 'Changed' })
    if (action === 'navigation') routeState.params = { id: '43' }
    else wrapper.unmount()
    finish()
    await flushPromises()
    expect(changePluginUserRole).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
    expect(sessionStorage.length).toBe(0)
  })

  it('persists a partial save without credentials and retries only the role with the initial key', async () => {
    prepareEditor()
    const wrapper = mountForm()
    await flushPromises()
    const form = (wrapper.vm as any).form
    form.role = 'admin'
    form.password = 'PrivateInput'
    form.nickname = 'PrivateName'
    changePluginUserRole.mockResolvedValueOnce({ data: { code: 5001 } })
    await (wrapper.vm as any).handleSubmit()
    expect(messageSuccess).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('user.messages.profileSaved')
    expect(form.nickname).toBe('Saved')
    expect(form.password).toBe('')
    expect(JSON.stringify(sessionStorage)).not.toContain('Private')
    expect(changePluginUserRole).toHaveBeenCalledWith('42', 'admin', ['user'], expect.any(String))
    wrapper.unmount()

    const refreshed = mountForm()
    await flushPromises()
    expect(changePluginUserRole).toHaveBeenCalledTimes(1)
    await (refreshed.vm as any).handleSubmit()
    await refreshed.get('[data-testid="retry-role"]').trigger('click')
    await flushPromises()
    expect(changePluginUserRole.mock.calls[1]).toEqual(changePluginUserRole.mock.calls[0])
    expect(updatePluginUser).toHaveBeenCalledTimes(1)
    expect(messageSuccess).toHaveBeenCalledTimes(1)
    expect(sessionStorage.length).toBe(0)
  })

  it('checks the committed role after a lost response without sending another write', async () => {
    prepareEditor()
    const wrapper = mountForm()
    await flushPromises()
    ;(wrapper.vm as any).form.role = 'admin'
    changePluginUserRole.mockRejectedValueOnce({ response: { status: 503 } })
    prepareEditor(['user', 'admin'])
    await (wrapper.vm as any).handleSubmit()
    expect(messageSuccess).toHaveBeenCalledOnce()
    expect(sessionStorage.length).toBe(0)
    expect(changePluginUserRole).toHaveBeenCalledOnce()
  })

  it('stops a retry when another administrator changed the roles', async () => {
    prepareEditor()
    const wrapper = mountForm()
    await flushPromises()
    ;(wrapper.vm as any).form.role = 'admin'
    changePluginUserRole.mockRejectedValueOnce({ response: { status: 503 } })
    await (wrapper.vm as any).handleSubmit()
    prepareEditor(['manager', 'user'])
    await wrapper.get('[data-testid="retry-role"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('user.messages.roleConflict')
    expect(wrapper.find('[data-testid="retry-role"]').exists()).toBe(false)
    expect(changePluginUserRole).toHaveBeenCalledOnce()
    expect(messageSuccess).not.toHaveBeenCalled()
  })
})
