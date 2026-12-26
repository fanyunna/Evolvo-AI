// Node 22.6+，在 frontend 目录运行 node --experimental-strip-types tests/practiceBatches.test.mjs
import assert from 'node:assert/strict'
import test from 'node:test'
import { submitPracticeBatches } from '../src/lib/practiceBatches.ts'

function answers(count) {
  return Array.from({ length: count }, (_, i) => ({
    practice_id: i + 1, choice: 0, confidence: 2, used_hint: false, seconds: 10, version: 0,
  }))
}

const success = batch => ({
  results: Object.fromEntries(batch.map(item => [item.practice_id, { correct: true }])),
})

test('每批至多 50 题，合并所有提交结果', async () => {
  for (const [n, sizes] of [[50, [50]], [51, [50, 1]], [100, [50, 50]], [101, [50, 50, 1]]]) {
    const saved = {}
    const calls = []
    const pending = new Map()
    await submitPracticeBatches(answers(n), pending, async batch => {
      calls.push(batch.length)
      return success(batch)
    }, results => Object.assign(saved, results))
    assert.deepEqual(calls, sizes)
    assert.equal(Object.keys(saved).length, n)
    assert.equal(pending.size, 0)
  }
})

test('部分冲突及第二批断网后，只重试未确认的题，沿用未收到响应的作答编号', async () => {
  const input = answers(101)
  const pending = new Map()
  const saved = {}
  const record = results => Object.assign(saved, results)
  const calls = []
  await assert.rejects(submitPracticeBatches(input, pending, async batch => {
    calls.push(batch)
    if (calls.length === 2) throw new Error('响应丢失')
    return { ...success(batch.slice(1)), errors: { 1: '版本冲突' } }
  }, record), /响应丢失/)
  assert.equal(Object.keys(saved).length, 49)
  assert.equal(pending.size, 50)
  const retry = input.filter(item => !saved[item.practice_id]).map(item => ({
    ...item, seconds: 20, version: 1, choice: item.practice_id === 52 ? 1 : 0,
  }))
  const retried = []
  await submitPracticeBatches(retry, pending, async batch => {
    retried.push(...batch)
    return success(batch)
  }, record)
  assert.equal(retried.length, 52)
  assert.notEqual(retried[0].request_id, calls[0][0].request_id) // 已明确失败，使用新版本
  assert.equal(retried[0].version, 1)
  assert.deepEqual(retried[1], calls[1][0]) // 51 题响应丢失，重发原请求
  assert.notEqual(retried[2].request_id, calls[1][1].request_id) // 52 题已修改答案
  assert.equal(Object.keys(saved).length, 101)
  assert.equal(pending.size, 0)
})
