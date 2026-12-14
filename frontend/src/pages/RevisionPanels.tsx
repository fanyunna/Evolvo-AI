import { useEffect, useState } from 'react'
import { getToken } from '../lib/api'
import { readCourseResponse } from '../lib/courseResponse'

export async function revisionRequest(path: string, method = 'GET', body?: unknown) {
  const response = await fetch('/api' + path, {
    method, headers: { Authorization: 'Bearer ' + getToken(), 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await readCourseResponse(response)
  if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : '请检查输入')
  return data
}

export function PreferencesPanel() {
  const [mbti, setMbti] = useState('')
  const [answers, setAnswers] = useState([3, 3, 3, 3])
  const [subjects, setSubjects] = useState<{ subject: string; suggestion: string; evidence: { title: string; date: string; score: number; target: number }[] }[]>([])
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    revisionRequest('/profile/learning-insights').then(data => {
      setSubjects(data.subjects)
      if (data.preferences) {
        const saved = JSON.parse(data.preferences)
        setMbti(saved.mbti)
        setAnswers(saved.answers)
      }
    }).catch(error => setMessage(error.message))
  }, [])
  return <section className="learning-entry">
    <h2>学习偏好与成绩依据</h2>
    <p>问卷用于记录学习偏好，MBTI可选填。科目建议保留成绩依据，供你核对。</p>
    <form className="learning-form" onSubmit={async event => {
      event.preventDefault()
      setBusy(true)
      try {
        await revisionRequest('/profile/preferences', 'PUT', { mbti, answers })
        setMessage('偏好已保存')
      } catch (error) { setMessage(error instanceof Error ? error.message : '保存失败') }
      finally { setBusy(false) }
    }}>
      <label>MBTI（可选）<input value={mbti} placeholder="例如 INFP" maxLength={4} pattern="[EI][NS][TF][JP]" onChange={event => setMbti(event.target.value.toUpperCase())} /></label>
      {['我更喜欢先看具体例子', '我更喜欢逐步推导', '我希望先自己尝试再看提示', '我喜欢短时多次复习'].map((question, index) =>
        <label key={question}>{question}<select value={answers[index]} onChange={event => setAnswers(answers.map((value, position) => position === index ? Number(event.target.value) : value))}>
          {['很不同意', '不同意', '一般', '同意', '很同意'].map((label, index) => <option key={label} value={index + 1}>{label}</option>)}
        </select></label>)}
      <button className="btn btn-primary" disabled={busy}>保存偏好</button>
    </form>
    {subjects.map(subject => <article key={subject.subject}><h3>{subject.subject}</h3><p>{subject.suggestion}</p>
      {subject.evidence.map((exam, index) => <p key={index}>{exam.date} · {exam.title} · {exam.score} 分 / 目标 {exam.target}</p>)}
    </article>)}
    <p role="status">{message}</p>
  </section>
}

export function HomeworkImport({ refresh }: { refresh: () => void }) {
  const [items, setItems] = useState<{ course: string; title: string; due_date: string; detail?: string }[]>([])
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  return <section className="learning-entry">
    <h3>分类导入作业</h3>
    <p>支持 JSON 文件，格式为包含 course、title、due_date（YYYY-MM-DD）和可选 detail 的数组。核对预览后确认，同课程同标题同截止日期自动跳过。</p>
    <input type="file" accept=".json" disabled={busy} onChange={async event => {
      const file = event.target.files?.[0]
      if (!file) return
      try {
        if (file.size > 1024 * 1024) throw new Error('文件请小于1MB')
        const data = JSON.parse(await file.text())
        if (!Array.isArray(data) || data.length > 100 || !data.length || data.some(item => !item.course || !item.title || !/^\d{4}-\d{2}-\d{2}$/.test(item.due_date))) throw new Error('请检查文件格式，每次1至100项')
        setItems(data)
        setMessage('')
      } catch (error) { setItems([]); setMessage(error instanceof Error ? error.message : '读取失败') }
    }} />
    {items.map((item, index) => <p key={index}>{item.course} · {item.title} · {item.due_date}</p>)}
    {!!items.length && <button className="btn btn-primary" disabled={busy} onClick={async () => {
      setBusy(true)
      try {
        const result = await revisionRequest('/homeworks/import', 'POST', { items })
        setMessage('已导入 ' + result.created + ' 项，跳过重复 ' + result.skipped + ' 项')
        setItems([])
        refresh()
      } catch (error) { setMessage(error instanceof Error ? error.message : '导入失败') }
      finally { setBusy(false) }
    }}>确认分类导入</button>}
    <p role="status">{message}</p>
  </section>
}

export function AdminPanel() {
  const [users, setUsers] = useState<{ id: number; name: string; email: string; role: string }[]>([])
  const [message, setMessage] = useState('')
  async function load() { setUsers(await revisionRequest('/admin/users')) }
  useEffect(() => { load().catch(error => setMessage(error.message)) }, [])
  return <div className="wrap"><h1>管理员控制台</h1><p>管理账号角色。普通用户的数据由各业务接口按账号隔离。</p>
    {users.map(user => <article className="learning-entry" key={user.id}><strong>{user.name}</strong><p>{user.email} · {user.role === 'admin' ? '管理员' : '用户'}</p>
      <button className="btn" onClick={async () => {
        try { await revisionRequest('/admin/users/' + user.id + '/role', 'PUT', { role: user.role === 'admin' ? 'user' : 'admin' }); await load() }
        catch (error) { setMessage(error instanceof Error ? error.message : '修改失败') }
      }}>切换角色</button></article>)}
    <p role="status">{message}</p></div>
}
