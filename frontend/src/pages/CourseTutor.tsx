import { readCourseResponse } from '../lib/courseResponse'
import { useEffect, useState } from 'react'
import { getToken } from '../lib/api'

interface Turn {
  id: number
  question: string
  attempt: string
  answer: string
  correction: string
  sources: { paragraph: number; text: string }[]
}

export default function CourseTutor({ courseId }: { courseId: number }) {
  const [turns, setTurns] = useState<Turn[]>([])
  const [question, setQuestion] = useState(() => { const question = sessionStorage.getItem('evolve-learning-question') || ''; sessionStorage.removeItem('evolve-learning-question'); return question })
  const [attempt, setAttempt] = useState('')
  const [recognized, setRecognized] = useState('')
  const [mode, setMode] = useState('hint')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [corrections, setCorrections] = useState<Record<number, string>>({})

  async function request(path = '', method = 'GET', data?: unknown) {
    const response = await fetch('/api/courses/' + courseId + path, {
      method,
      headers: { Authorization: 'Bearer ' + getToken(), 'Content-Type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data),
    })
    const result = await readCourseResponse(response)
    if (!response.ok) throw new Error(typeof result.detail === 'string' ? result.detail : '请求失败')
    return result
  }

  useEffect(() => {
    let current = true
    request('/turns').then(data => { if (current) setTurns(data) })
      .catch(error => { if (current) setMessage(error.message) })
    return () => { current = false }
  }, [courseId])

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setMessage('')
    try {
      const turn = await request('/turns', 'POST', { question, attempt, mode })
      setTurns(previous => [...previous, turn])
      window.dispatchEvent(new Event('learning-updated'))
      setMessage('已保存本次辅导，可继续描述你的新尝试')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '请求失败')
    } finally { setBusy(false) }
  }

  async function correct(turn: Turn) {
    try {
      const updated = await request('/turns/' + turn.id + '/correction', 'PUT', {
        correction: corrections[turn.id] ?? turn.correction,
      })
      setTurns(previous => previous.map(item => item.id === updated.id ? updated : item))
      window.dispatchEvent(new Event('learning-updated'))
      setMessage('纠错已保存，关联学习判断已回到待检查')
    } catch (error) { setMessage(error instanceof Error ? error.message : '保存失败') }
  }

  async function exportData() {
    try {
      const data = await request('/export')
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url
      link.download = 'course-' + courseId + '.json'
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (error) { setMessage(error instanceof Error ? error.message : '导出失败') }
  }

  return <section style={{ marginTop: 28 }}>
    <h2>课程辅导</h2>
    <label>上传题目或手写草稿（PNG / JPEG，最大 5 MB）
      <input type="file" accept="image/png,image/jpeg" disabled={busy} onChange={async event => {
        const file = event.target.files?.[0]
        if (!file) return
        if (file.size > 5 * 1024 * 1024) { setMessage('图片请小于 5 MB'); return }
        setBusy(true)
        setMessage('')
        try {
          const image = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(String(reader.result))
            reader.onerror = () => reject(new Error('图片读取失败'))
            reader.readAsDataURL(file)
          })
          const result = await request('/recognize', 'POST', { image })
          setRecognized(result.draft)
        } catch (error) { setMessage(error instanceof Error ? error.message : '识别失败') }
        finally { setBusy(false) }
      }} />
    </label>
    {recognized && <div>
      <label>核对识别结果和公式<textarea rows={6} value={recognized} onChange={event => setRecognized(event.target.value)} /></label>
      <button onClick={() => { setQuestion(recognized); setRecognized('') }}>确认并作为题目</button>
    </div>}
    <p>使用已保存的课程资料。相关段落显示为原文摘录，供你核对。</p>
    <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
      <label>问题<textarea required maxLength={4000} value={question}
        onChange={event => setQuestion(event.target.value)} /></label>
      <label>我已经尝试了什么，卡在哪里<textarea maxLength={8000} value={attempt}
        onChange={event => setAttempt(event.target.value)} /></label>
      <label>辅导方式<select value={mode} onChange={event => setMode(event.target.value)}>
        <option value="hint">提示方向</option><option value="steps">逐步分析</option>
        <option value="solution">完整解析</option><option value="check">理解检查</option>
      </select></label>
      <button disabled={busy || !question.trim()}>{busy ? '正在分析…' : '开始辅导'}</button>
    </form>
    <p role="status">{message}</p>
    {[...turns].reverse().map(turn => <article id={"turn-" + turn.id} key={turn.id} style={{ padding: 16, margin: '16px 0', border: '1px solid #aaa', borderRadius: 12 }}>
      <h3>{turn.question}</h3>
      <p style={{ whiteSpace: 'pre-wrap' }}>我的尝试：{turn.attempt || '未填写'}</p>
      <p style={{ whiteSpace: 'pre-wrap' }}>{turn.answer}</p>
      <details><summary>检索到的相关材料</summary>{turn.sources.map(source =>
        <p key={source.paragraph}>第 {source.paragraph} 段 · {source.text}</p>)}</details>
      {turn.correction && <p>已记录纠错：{turn.correction}</p>}
      <label>纠错或补充<textarea maxLength={4000}
        value={corrections[turn.id] ?? turn.correction}
        onChange={event => setCorrections({ ...corrections, [turn.id]: event.target.value })} /></label>
      <button disabled={!((corrections[turn.id] ?? turn.correction).trim())} onClick={() => correct(turn)}>保存纠错</button>
    </article>)}
    <button onClick={exportData}>导出课程与辅导记录</button>
  </section>
}






