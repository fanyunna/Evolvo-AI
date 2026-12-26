import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import renderer from 'react-test-renderer'

const { act, create } = renderer
globalThis.window = new EventTarget()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null } })
const { default: Review } = await import('../src/pages/Review.tsx')

const bank = {
  id: 1, name: '测试词书', words: ['read', 'write', 'see'],
  translations: { read: '读', write: '写', see: '看' }, states: {}, version: 0, cursor: 0,
}
const graded = { version: 1, cursor: 1, state: { mastery: 'known', due: '2026-12-30', interval: 2 } }

async function mount(t, initial = bank) {
  const reads = [], grades = [], sent = []
  const mock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === '/api/word-study/current') return Response.json(await (reads.length ? reads.shift() : initial))
    if (url === '/api/wordbooks/1/grade') {
      sent.push(JSON.parse(options.body))
      const result = grades.shift()
      return result instanceof Response ? result : Response.json(result)
    }
    throw Error('未预期的请求 ' + url)
  })
  let page
  await act(async () => { page = create(React.createElement(Review, { go() {} })) })
  t.after(() => {
    act(() => page.unmount())
    mock.mock.restore()
  })
  const click = node => act(async () => {
    assert.ok(node && !node.props.disabled)
    await node.props.onClick()
  })
  return {
    reads, grades, sent,
    word: () => page.root.findByProps({ className: 'rv-word' }).children.join(''),
    flip: () => click(page.root.findByProps({ className: 'rv-card' })),
    button: name => click(page.root.findAllByType('button').find(b => b.children.includes(name))),
    focus: () => act(async () => { window.dispatchEvent(new Event('focus')) }),
  }
}

test('评分前发出的慢查询不能回退卡片或下一次评分的版本', async t => {
  const page = await mount(t)
  let release
  page.reads.push(new Promise(resolve => { release = resolve }))
  await page.focus()
  page.grades.push(graded, { ...graded, version: 2, cursor: 2 })
  await page.flip()
  await page.button('认识')
  assert.equal(page.word(), 'write')
  await act(async () => { release(bank) })
  assert.equal(page.word(), 'write')
  await page.flip()
  await page.button('认识')
  assert.deepEqual(page.sent.map(r => [r.word, r.version]), [['read', 0], ['write', 1]])
})

test('聚焦保留跳过的位置，切到其他设备的进度时隐藏译文，手动同步返回服务端位置', async t => {
  const page = await mount(t)
  await page.button('跳过')
  await page.focus()
  assert.equal(page.word(), 'write')
  await page.button('同步进度')
  assert.equal(page.word(), 'read')
  await page.flip()
  assert.equal(page.word(), '读')
  page.reads.push({ ...bank, cursor: 2, version: 2 })
  await page.focus()
  assert.equal(page.word(), 'see')
})

test('慢查询不能覆盖新词书，失败的作答在聚焦后仍能原样重试', async t => {
  const page = await mount(t)
  page.grades.push(Response.json({ detail: '响应丢失' }, { status: 503 }), graded)
  await page.flip()
  await page.button('认识')
  await page.focus()
  await page.button('重试本次提交')
  assert.equal(page.sent.length, 2)
  assert.deepEqual(page.sent[1], page.sent[0])
  assert.equal(page.word(), 'write')
  let release
  page.reads.push(new Promise(resolve => { release = resolve }), { ...bank, id: 2, words: ['sleep'] })
  await page.focus()
  await page.focus()
  await act(async () => { release({ ...bank, version: 1, cursor: 1 }) })
  assert.equal(page.word(), 'sleep')
})
