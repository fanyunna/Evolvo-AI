import { test } from 'node:test'
import { register } from 'node:module'
import assert from 'node:assert/strict'
import React from 'react'
import renderer from 'react-test-renderer'

const { act, create } = renderer
// Node 不处理 Vite 的样式导入。仅跳过样式，保留真实的页面组件和请求。
register('data:text/javascript,' + encodeURIComponent(`
  export async function load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    return nextLoad(url, context)
  }
`), import.meta.url)
globalThis.window = new EventTarget()
globalThis.document = { documentElement: { setAttribute() {} } }
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null } })
const { default: TodayLearning } = await import('../src/pages/TodayLearning.tsx')
const { default: Courses } = await import('../src/pages/Courses.tsx')

for (const [kind, path] of [['exam', 'records'], ['task', 'records'], ['practice', 'practice']]) {
  test('今日课程入口 ' + kind + ' 打开对应课程和工作区', async t => {
    const values = new Map()
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
      setItem: (k, v) => values.set(k, v), getItem: k => values.get(k) ?? null, removeItem: k => values.delete(k),
    } })
    const requests = []
    t.mock.method(globalThis, 'fetch', async url => {
      requests.push(url)
      if (url === '/api/study/today') return Response.json([{ id: 1, title: '示例', kind, course: '数学', course_id: 2 }])
      if (url === '/api/courses') return Response.json([{ id: 1, name: '英语' }, { id: 2, name: '数学' }])
      return Response.json(url === '/api/study/schedule' ? null : [])
    })
    let view
    const open = () => view.update(React.createElement(Courses))
    await act(async () => { view = create(React.createElement(TodayLearning, { open })) })
    t.after(() => act(() => view.unmount()))
    await act(async () => { view.root.findByType('button').props.onClick() })
    assert.ok(requests.includes('/api/courses/2/' + path), requests.join(','))
    assert.equal(values.has('evolve-open-course'), false)
    assert.equal(values.has('evolve-course-tab'), false)
  })
}
