import { useEffect, useState } from 'react'
import { revisionRequest } from './RevisionPanels'
import { getToken } from '../lib/api'

interface Source { id: number; file_id: number | null; filename: string; page: number; location: string; text: string }
interface Practice { id: number; question: string; options: string[]; sources: Source[]; due: string; version: number; history?: (Result & { date: string })[] }
interface Result { correct: boolean; answer: number; explanation: string; diagnosis: string; due: string }
function Sources({ sources, courseId }: { sources: Source[]; courseId: number }) {
  const [message, setMessage] = useState('')
  return <details><summary>查看资料出处</summary>{sources.map(source => <article className="learning-entry" key={source.id}>
    <strong>{source.filename} · {source.location} {source.page}</strong>
    <p style={{ whiteSpace: 'pre-wrap' }}>{source.text}</p>
    <button type="button" className="btn" disabled={!source.file_id} onClick={async () => {
      const tab = window.open('', '_blank')
      try {
        const response = await fetch('/api/courses/' + courseId + '/files/' + source.file_id, {
          headers: { Authorization: 'Bearer ' + getToken() },
        })
        if (!response.ok) throw new Error('原文件无法打开，可能已被删除')
        const url = URL.createObjectURL(await response.blob())
        if (tab) { tab.opener = null; tab.location.href = url + (source.location === '页' ? '#page=' + source.page : '') }
        setTimeout(() => URL.revokeObjectURL(url), 60000)
      } catch (error) { tab?.close(); setMessage(error instanceof Error ? error.message : '打开失败') }
    }}>打开原文件</button>
  </article>)}<p role="status">{message}</p></details>
}
export default function CourseStudy({ courseId }: { courseId: number }) {
  const [files, setFiles] = useState<{ id: number; filename: string }[]>([])
  const [fileId, setFileId] = useState('')
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState<{ answer: string; sources: Source[] } | null>(null)
  const [practices, setPractices] = useState<Practice[]>([])
  const [choices, setChoices] = useState<Record<number, number>>({})
  const [confidence, setConfidence] = useState<Record<number, number>>({})
  const [hints, setHints] = useState<Record<number, boolean>>({})
  const [results, setResults] = useState<Record<number, Result>>({})
  const [started, setStarted] = useState(Date.now())
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const root = '/courses/' + courseId
  async function load() {
    const [attachments, exercises] = await Promise.all([
      revisionRequest(root + '/files'), revisionRequest(root + '/practice'),
    ])
    setFiles(attachments)
    setPractices(exercises)
  }
  useEffect(() => {
    const refresh = () => load().catch(error => setMessage(error.message))
    refresh()
    window.addEventListener('course-files-updated', refresh)
    return () => window.removeEventListener('course-files-updated', refresh)
  }, [courseId])
  async function run(action: () => Promise<void>) {
    setBusy(true); setMessage('')
    try { await action() }
    catch (error) { setMessage(error instanceof Error ? error.message : '操作失败') }
    finally { setBusy(false) }
  }
  return <section className="learning-entry">
    <h2>资料问答与诊断练习</h2>
    <p>选择课程文件，围绕资料提问或生成练习。引用原文可展开核对。</p>
    <div className="learning-form">
      <label>课程文件<select value={fileId} onChange={event => { setFileId(event.target.value); setAnswer(null) }}>
        <option value="">选择PDF、TXT、DOCX或PPTX</option>
        {files.map(file => <option key={file.id} value={file.id}>{file.filename}</option>)}
      </select></label>
      <label>问题或练习主题<textarea maxLength={2000} value={question} onChange={event => setQuestion(event.target.value)} /></label>
      <div><button className="btn" disabled={busy || !fileId || !question.trim()} onClick={() => run(async () => {
        setAnswer(await revisionRequest(root + '/source-chat', 'POST', { file_id: Number(fileId), question }))
      })}>依据文件回答</button>
      <button className="btn btn-primary" disabled={busy || !fileId || !question.trim()} onClick={() => run(async () => {
        await revisionRequest(root + '/practice/generate', 'POST', { file_id: Number(fileId), question })
        await load()
        setStarted(Date.now())
        setMessage('练习已生成，请先作答，再核对答案和解释')
      })}>生成诊断练习</button></div>
    </div>
    {answer && <article className="learning-entry"><p style={{ whiteSpace: 'pre-wrap' }}>{answer.answer}</p><Sources sources={answer.sources} courseId={courseId} /></article>}
    <h3>练习与复习安排</h3>
    <p>独立且有信心答对后延长间隔，答错、参考资料或低信心作答后安排次日复习。规则排程上限30天。</p>
    {practices.map(practice => <article className="learning-entry" key={practice.id}>
      <h3>{practice.question}</h3><p>复习日期 · {practice.due}</p>
      {!!practice.history?.length && <details><summary>历史作答与诊断</summary>
        {practice.history.map((attempt, index) => <p key={index}>{attempt.date.slice(0, 10)} · {attempt.correct ? '答对' : '答错'} · {attempt.diagnosis} · 下次复习 {attempt.due}</p>)}
      </details>}
      <fieldset disabled={busy || !!results[practice.id]}>
        <legend>选择答案</legend>
        {practice.options.map((option, index) => <label key={index} style={{ display: 'flex', gap: 8, margin: 8 }}>
          <input type="radio" style={{ width: 'auto' }} name={'practice-' + practice.id} checked={choices[practice.id] === index}
            onChange={() => setChoices({ ...choices, [practice.id]: index })} />{String.fromCharCode(65 + index)} · {option}
        </label>)}
      </fieldset>
      <label>作答信心<select value={confidence[practice.id] || 2} onChange={event => setConfidence({ ...confidence, [practice.id]: Number(event.target.value) })}>
        <option value={1}>不确定</option><option value={2}>比较确定</option><option value={3}>很确定</option>
      </select></label>
      <label style={{ display: 'flex', gap: 8 }}><input type="checkbox" style={{ width: 'auto' }} checked={hints[practice.id] || false}
        onChange={event => setHints({ ...hints, [practice.id]: event.target.checked })} />作答时参考了资料或提示</label>
      <Sources sources={practice.sources} courseId={courseId} />
      {!results[practice.id] ? <button className="btn btn-primary" disabled={busy || choices[practice.id] === undefined} onClick={() => run(async () => {
        const result = await revisionRequest(root + '/practice/' + practice.id + '/answer', 'POST', {
          choice: choices[practice.id], confidence: confidence[practice.id] || 2,
          used_hint: hints[practice.id] || false, seconds: Math.min(86400, Math.round((Date.now() - started) / 1000)),
          version: practice.version, request_id: crypto.randomUUID(),
        })
        setResults(previous => ({ ...previous, [practice.id]: result }))
        await load()
        window.dispatchEvent(new Event('learning-updated'))
      })}>提交作答并安排复习</button> : <div role="status">
        <strong>{results[practice.id].correct ? '答对了' : '需要再练'} · 正确选项 {String.fromCharCode(65 + results[practice.id].answer)}</strong>
        <p>{results[practice.id].explanation}</p><p>{results[practice.id].diagnosis} · 下次 {results[practice.id].due}</p>
        <button className="btn" onClick={() => {
          setResults(previous => { const next = { ...previous }; delete next[practice.id]; return next })
          setChoices(previous => { const next = { ...previous }; delete next[practice.id]; return next })
          setStarted(Date.now())
        }}>重新练习</button>
      </div>}
    </article>)}
    {!practices.length && <p>还没有诊断练习，选择资料后生成第一题。</p>}
    <p role="status">{busy ? '正在处理…' : message}</p>
  </section>
}


