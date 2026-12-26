// Render the real page components and capture the JSON they send to the API.
import { test } from 'node:test'
import { register } from 'node:module'
import assert from 'node:assert/strict'
import React from 'react'
import renderer from 'react-test-renderer'

const { act, create } = renderer
globalThis.window = Object.assign(new EventTarget(), { confirm: () => true })
globalThis.document = { documentElement: { setAttribute() {} } }
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null } })
const { default: Settings } = await import('../src/pages/Settings.tsx')
const { default: Exams } = await import('../src/pages/Exams.tsx')
const { default: LearningDesk } = await import('../src/pages/LearningDesk.tsx')
// Profile imports a stylesheet. Node's test renderer needs no style rules.
register('data:text/javascript,' + encodeURIComponent(`
  export function load(url, context, next) {
    return url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context)
  }
`))
const { default: Profile } = await import('../src/pages/Profile.tsx')

async function mount(t, Component, props, handle) {
  const errors = []
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    try {
      const data = await handle(url, options.method || 'GET', options.body && JSON.parse(options.body))
      if (data === undefined) errors.push(url)
      return data instanceof Response ? data : Response.json(data ?? null)
    } catch (error) {
      errors.push(error.message)
      throw error
    }
  })
  let view
  await act(async () => { view = create(React.createElement(Component, props)) })
  t.after(() => {
    act(() => view.unmount())
    fetch.mock.restore()
    assert.deepEqual(errors, [])
  })
  return {
    inputs: () => view.root.findAllByType('input'),
    button: text => view.root.findAllByType('button').find(b => b.children.some(c => typeof c === 'string' && c.trim() === text)),
    forms: () => view.root.findAllByType('form'),
    status: () => view.root.findByProps({ role: 'status' }).children.join(''),
    update: next => view.update(React.createElement(Component, next)),
  }
}

const change = (input, value) => act(async () => { input.props.onChange({ target: { value } }) })
const click = button => act(async () => {
  assert.ok(button && !button.props.disabled)
  await button.props.onClick()
})

test('导入档案后仅改年级，不回传旧学校、专业和时长', async t => {
  const notices = []
  const listen = event => notices.push(event.detail)
  window.addEventListener('app-toast', listen)
  t.after(() => window.removeEventListener('app-toast', listen))
  const blank = { school: '', major: '', grade: '', skills: [], interests: [], weekly_hours: 8 }
  const profile = { ...blank, school: '海洋大学', major: '计算机', weekly_hours: 14 }
  let submitted
  const reload = async () => page.update({ me: { profile }, reload })
  const page = await mount(t, Settings, { me: { profile: blank }, reload }, (url, method, body) => {
    if (url === '/api/ai/status') return {}
    if (url === '/api/restore') return { imported: { goals: 1, homeworks: 0, exams: 0, logs: 1, updated: 3, conflicts: 2 } }
    if (url === '/api/profile' && method === 'PATCH') return (submitted = body)
  })
  await change(page.inputs()[0], '导入前的草稿')
  await act(async () => {
    page.inputs().find(i => i.props.type === 'file').props.onChange({
      target: { files: [{ text: async () => '{}' }] },
    })
  })
  assert.equal(page.inputs()[0].props.value, profile.school)
  assert.match(notices[0], /更新 3 · 保留本地修改 2/)
  await change(page.inputs()[2], '大三')
  await click(page.button('保存'))
  assert.deepEqual(submitted, { grade: '大三' })
})

test('画像只提交变更字段，保留多词技能和其他页面的修改，拒绝小数时长', async t => {
  const profile = { school: '大学', major: '计算机', grade: '大一', weekly_hours: 8, skills: ['Visual Basic'], interests: [], facts: [] }
  const props = { me: { name: '同学', profile }, reload: async () => {} }
  const sent = []
  const page = await mount(t, Profile, props, (url, method, body) => {
    if (url === '/api/ai/status') return {}
    if (url === '/api/profile/documents') return []
    if (url === '/api/profile/learning-insights') return { subjects: [] }
    if (url === '/api/profile' && method === 'PATCH') {
      sent.push(body)
      return { ...profile, ...body }
    }
  })
  await click(page.button('编辑'))
  await change(page.inputs().at(-3), '7.5')
  await click(page.button('保存'))
  assert.deepEqual(sent, [])
  await change(page.inputs().at(-3), '8')
  await change(page.inputs().at(-2), 'Visual Basic、React Native')
  await act(async () => page.update({ ...props, me: { ...props.me, profile: { ...profile, school: '新学校' } } }))
  await click(page.button('保存'))
  assert.deepEqual(sent, [{ skills: ['Visual Basic', 'React Native'] }])
})

test('分数校验、一次创建、重试复用编号和编辑清空成绩', async t => {
  const sent = []
  let items = []
  const page = await mount(t, Exams, {}, (url, method, body) => {
    if (url === '/api/exams' && method === 'GET') return { items }
    sent.push({ method, body })
    items = [{ id: 1, ...items[0], ...body }]
    if (sent.length === 1) return Response.json({ detail: '响应中断' }, { status: 503 })
    return items[0]
  })
  await click(page.button('添加考试'))
  await change(page.inputs()[1], '期中考试')
  await change(page.inputs()[4], '79.5')
  await click(page.button('保存'))
  assert.equal(sent.length, 0)
  await change(page.inputs()[4], '79')
  await click(page.button('保存'))
  await click(page.button('保存'))
  assert.equal(sent.length, 2)
  assert.equal(sent[0].method, 'POST')
  assert.equal(sent[0].body.actual_score, 79)
  assert.ok(sent[0].body.request_id)
  assert.deepEqual(sent[0], sent[1])
  await click(page.button('成绩记录'))
  await click(page.button('查看/修改'))
  await change(page.inputs()[4], '')
  await click(page.button('保存'))
  assert.deepEqual(sent[2], { method: 'PATCH', body: { actual_score: null } })
})

test('保存考试期间按 Escape 不关闭弹窗，表单及取消按钮保持锁定', async t => {
  let complete, pending
  const page = await mount(t, Exams, {}, (url, method, body) => {
    if (method === 'GET') return { items: [] }
    return new Promise(resolve => { complete = () => resolve({ ...body, id: 1 }) })
  })
  await click(page.button('添加考试'))
  await change(page.inputs()[1], '期中考试')
  act(() => { pending = page.button('保存').props.onClick() })
  act(() => { window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' })) })
  assert.equal(page.button('取消').props.disabled, true)
  assert.equal(page.inputs()[1].props.value, '期中考试')
  assert.ok(page.inputs().every(input => input.props.disabled))
  await act(async () => { complete(); await pending })
  assert.equal(page.inputs().length, 0)
})

test('新建记录响应丢失时沿用原编号，下一张空表单使用新编号', async t => {
  const requests = []
  const page = await mount(t, LearningDesk, { courseId: 1 }, (url, method, body) => {
    if (url.endsWith('/turns')) return []
    if (url.endsWith('/schedule')) return null
    if (method === 'POST') {
      requests.push(body)
      if (requests.length === 1) return Response.json({ detail: '响应丢失' }, { status: 503 })
      return { id: 1, ...body }
    }
    if (url.endsWith('/records')) return []
  })
  const submit = () => act(async () => { await page.forms()[0].props.onSubmit({ preventDefault() {} }) })
  await change(page.inputs()[0], '第一章')
  await submit()
  assert.equal(page.inputs()[0].props.value, '第一章')
  await submit()
  assert.match(requests[0].request_id, /^[0-9a-f]{32}$/)
  assert.deepEqual(requests[0], requests[1])
  await change(page.inputs()[0], '第一章')
  await submit()
  assert.notEqual(requests[2].request_id, requests[0].request_id)
})

test('新建学习记录成功后刷新失败，保留已保存的记录并停止重复提交', async t => {
  let posted = 0
  const page = await mount(t, LearningDesk, { courseId: 1 }, (url, method, body) => {
    if (url.endsWith('/turns')) return []
    if (url.endsWith('/schedule')) return null
    if (method === 'POST') return { ...body, id: ++posted, revision: 'saved' }
    if (url.endsWith('/records')) return posted ? Response.json({ detail: '暂不可用' }, { status: 503 }) : []
  })
  await change(page.inputs()[0], '第一章')
  const submit = () => act(async () => { await page.forms()[0].props.onSubmit({ preventDefault() {} }) })
  await submit()
  assert.match(page.status(), /记录已保存，列表刷新失败/)
  assert.equal(page.inputs()[0].props.value, '')
  assert.equal(page.button('保存记录').props.disabled, true)
  await submit()
  assert.equal(posted, 1)
  await click(page.button('编辑'))
  assert.equal(page.inputs()[0].props.value, '第一章')
})

test('编辑任务时结算，再改标题仅发送最新版本和变更项', async t => {
  let record = { id: 7, kind: 'task', title: '第一章', status: 'pending', due: '2026-01-01',
                 minutes: 25, revision: 'before' }
  let sent
  const page = await mount(t, LearningDesk, { courseId: 1 }, (url, method, body) => {
    if (url.endsWith('/turns')) return []
    if (url.endsWith('/schedule')) return null
    if (method === 'GET' && url.endsWith('/records')) return [record]
    if (url.endsWith('/finish')) {
      assert.equal(body.revision, 'before')
      record = { ...record, status: 'done', result: 'independent', revision: 'after' }
      return { ok: true }
    }
    if (method === 'PUT') {
      sent = body
      record = { ...record, ...body, revision: 'edited' }
      return record
    }
  })
  await click(page.button('编辑'))
  await change(page.inputs()[0], '新标题')
  t.mock.method(globalThis, 'FormData', function () {
    this.get = key => key === 'result' ? 'independent' : '独立完成'
  })
  await act(async () => { page.forms()[1].props.onSubmit({ preventDefault() {}, currentTarget: {} }) })
  await act(async () => { await page.forms()[0].props.onSubmit({ preventDefault() {} }) })
  assert.deepEqual(sent, { kind: 'task', title: '新标题', revision: 'after' })
})
