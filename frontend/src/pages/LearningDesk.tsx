import { readCourseResponse } from '../lib/courseResponse'
import { useEffect, useState } from 'react'
import { getToken } from '../lib/api'

type Kind = 'evidence' | 'mistake' | 'summary' | 'exam' | 'task'
interface Entry {
  id?: number
  request_id?: string
  revision?: string
  result?: string
  kind: Kind
  title: string
  content: string
  source_turn_id: number | null
  status: string
  error_type: string
  due: string
  minutes: number
  reviews?: { date: string; result: string; note: string }[]
}
interface Day {
  date: string
  minutes: number
  items: { key: string; title: string; course: string; minutes: number }[]
}
const labels: Record<Kind, string> = {
  evidence: '学习证据', mistake: '错题', summary: '学习摘要', exam: '考前诊断', task: '学习任务',
}
const today = () => { const now = new Date(); return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-') }
function blank(): Entry {
  return { request_id: crypto.randomUUID().replace(/-/g, ''), kind: 'evidence', title: '', content: '', source_turn_id: null,
    status: 'pending', error_type: '待确认', due: today(), minutes: 25 }
}
export default function LearningDesk({ courseId }: { courseId: number }) {
  const [entries, setEntries] = useState<Entry[]>([])
  const [turns, setTurns] = useState<{ id: number; question: string }[]>([])
  const [draft, setDraft] = useState<Entry>(blank)
  const [original, setOriginal] = useState<Entry | null>(null)
  const [scope, setScope] = useState('')
  const [style, setStyle] = useState('简明解释')
  const [generated, setGenerated] = useState('')
  const [action, setAction] = useState('summary')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [minutes, setMinutes] = useState(90)
  const [schedule, setSchedule] = useState<{ days: Day[]; conflicts: { key: string; title: string; remaining_minutes: number }[] } | null>(null)
  const [reviewNotes, setReviewNotes] = useState<Record<number, string>>({})

  async function request(path: string, method = 'GET', data?: unknown) {
    const response = await fetch(path, {
      method, headers: { Authorization: 'Bearer ' + getToken(), 'Content-Type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data),
    })
    const result = await readCourseResponse(response)
    if (!response.ok) throw new Error(typeof result.detail === 'string' ? result.detail : '输入未通过校验')
    return result
  }
  const root = '/api/courses/' + courseId
  async function load(updatedId?: number) {
    const [records, history] = await Promise.all([request(root + '/records'), request(root + '/turns')])
    setEntries(records)
    setTurns(history)
    // 本页复习或结算后同步服务端状态，保留正在编写的标题和正文。
    if (updatedId && original?.id === updatedId) {
      const updated: Entry | undefined = records.find((item: Entry) => item.id === updatedId)
      if (updated) {
        setOriginal(updated)
        setDraft(current => current.id !== updatedId ? current : {
          ...current, status: updated.status, due: updated.due, result: updated.result,
          kind: updated.result ? updated.kind : current.kind, revision: updated.revision,
        })
      }
    }
  }
  useEffect(() => {
    const refresh = () => load().catch(error => setMessage(error.message))
    refresh()
    request('/api/study/schedule').then(saved => {
      if (saved) {
        setMinutes(saved.daily_minutes)
        setMessage('已保存安排可通过预览重新核对，确认后生成新版本')
      }
    }).catch(error => setMessage(error.message))
    window.addEventListener('learning-updated', refresh)
    return () => window.removeEventListener('learning-updated', refresh)
  }, [courseId])
  async function run(operation: () => Promise<void>) {
    setBusy(true)
    setMessage('')
    try { await operation() }
    catch (error) { setMessage(error instanceof Error ? error.message : '操作失败') }
    finally { setBusy(false) }
  }
  async function save(event: React.FormEvent) {
    event.preventDefault()
    if (busy || !draft.title.trim()) return
    await run(async () => {
      const fields = ['content', 'source_turn_id', 'status', 'error_type', 'due', 'minutes'] as const
      const payload = original && draft.id === original.id ? {
        kind: draft.kind, title: draft.title, revision: original.revision,
        ...Object.fromEntries(fields.filter(key => draft[key] !== original[key]).map(key => [key, draft[key]])),
      } : draft
      const saved: Entry = await request(root + '/records' + (draft.id ? '/' + draft.id : ''), draft.id ? 'PUT' : 'POST', payload)
      setEntries(current => [saved, ...current.filter(entry => entry.id !== saved.id)])
      setDraft(blank())
      setOriginal(null)
      setSchedule(null)
      try {
        await load()
        setMessage('记录已保存')
      } catch {
        setMessage('记录已保存，列表刷新失败。请刷新页面，无需再次提交')
      }
    })
  }
  return <section className="learning-desk">
    <div className="panel-intro">
      <span className="tag primary">学习证据</span>
      <h2>学习记录与跨课程排程</h2>
      <p>已记录独立完成 {entries.filter(entry => entry.status === 'independent').length} 项，需要提示 {entries.filter(entry => entry.status === 'assisted').length} 项。把错题、证据和任务沉淀下来，系统会按截止日安排未来七天。</p>
    </div>
    <form onSubmit={save} className="learning-form">
      <label>记录类型<select value={draft.kind} disabled={busy || !!draft.result} onChange={event => setDraft({ ...draft, kind: event.target.value as Kind })}>
        {Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label>标题<input disabled={busy} required maxLength={300} value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
      <label>作答、判断依据或下次学习起点<textarea disabled={busy} maxLength={8000} rows={4} value={draft.content} onChange={event => setDraft({ ...draft, content: event.target.value })} /></label>
      <label>关联辅导记录<select disabled={busy} value={draft.source_turn_id ?? ''} onChange={event => setDraft({ ...draft, source_turn_id: event.target.value ? Number(event.target.value) : null })}>
        <option value="">自行记录</option>
        {turns.map(turn => <option key={turn.id} value={turn.id}>{turn.id} · {turn.question}</option>)}
      </select></label>
      <label>当前情况<select value={draft.status} disabled={busy || !!draft.result} onChange={event => setDraft({ ...draft, status: event.target.value })}>
        <option value="pending">待检查</option><option value="independent">独立完成</option>
        <option value="assisted">需要提示</option><option value="done">已结束</option>
      </select></label>
      {draft.kind === 'mistake' && <label>错误原因<select disabled={busy} value={draft.error_type} onChange={event => setDraft({ ...draft, error_type: event.target.value })}>
        {['待确认', '概念混淆', '条件漏读', '计算失误', '方法不会'].map(value => <option key={value}>{value}</option>)}
      </select></label>}
      <label>复习或截止日期<input disabled={busy} type="date" required value={draft.due} onChange={event => setDraft({ ...draft, due: event.target.value })} /></label>
      <label>预计分钟<input disabled={busy} type="number" min={5} max={480} required value={draft.minutes} onChange={event => setDraft({ ...draft, minutes: Number(event.target.value) })} /></label>
      <div><button disabled={busy || !draft.title.trim()}>保存记录</button>
        <button type="button" disabled={busy} onClick={() => { setDraft(blank()); setOriginal(null) }}>新建记录</button></div>
    </form>
    {entries.map(entry => <article key={entry.id} className="learning-entry">
      <h3>{labels[entry.kind]} · {entry.title}</h3>
      <p style={{ whiteSpace: 'pre-wrap' }}>{entry.content}</p>
      <p>{entry.status === 'independent' ? '独立完成' : entry.status === 'assisted' ? '需要提示' : entry.status === 'done' ? '已结束' : '待检查'} · {entry.due} · {entry.minutes} 分钟 {entry.kind === 'mistake' && ' · ' + entry.error_type}</p>
      {entry.source_turn_id && <a href={'#turn-' + entry.source_turn_id}>查看辅导证据 #{entry.source_turn_id}</a>}
      {(entry.kind === 'evidence' || entry.kind === 'mistake') && entry.status !== 'done' && <>
        <p>{entry.due <= today() ? '已到复习日期' : '尚未到复习日期'}</p>
        <label>本次重做结果与依据<textarea value={reviewNotes[entry.id!] || ''}
          onChange={event => setReviewNotes({ ...reviewNotes, [entry.id!]: event.target.value })} /></label>
        {([['forgot', '仍然不会'], ['assisted', '提示后完成'], ['independent', '独立完成']] as const).map(([result, label]) =>
          <button key={result} disabled={busy} onClick={() => run(async () => {
            await request(root + '/records/' + entry.id + '/review', 'POST', { result, revision: entry.revision, note: reviewNotes[entry.id!] || '' })
            await load(entry.id)
            setSchedule(null)
          })}>{label}</button>)}
        <details><summary>复习依据与历史</summary>{entry.reviews?.map((review, index) => <p key={index}>{review.date} · {review.result} · {review.note}</p>)}</details>
      </>}
      {entry.kind === 'task' && entry.status !== 'done' && <form onSubmit={event => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        run(async () => {
          const saved = await request(root + '/records/' + entry.id + '/finish', 'POST', {
            result: form.get('result'), note: form.get('note'), revision: entry.revision,
          })
          await load(entry.id)
          setSchedule(null)
          window.dispatchEvent(new Event('learning-updated'))
          setMessage(saved.already_finished ? '该任务已结算，已刷新记录' : '学习已完成，证据、复习安排和课程进度已同步')
        })
      }} className="learning-form">
        <label>本次完成情况<select name="result"><option value="independent">独立完成</option><option value="assisted">提示后完成</option><option value="forgot">仍需巩固</option></select></label>
        <label>成果和下次需要注意的内容<textarea name="note" required maxLength={4000} /></label>
        <button disabled={busy}>确认学习结果并同步</button>
      </form>}
      <div><button disabled={busy} onClick={() => { setOriginal(entry); setDraft({ ...entry }) }}>编辑</button>
        <button disabled={busy} onClick={() => {
          if (window.confirm('删除这条学习记录？')) run(async () => {
            const query = entry.revision ? '?revision=' + encodeURIComponent(entry.revision) : ''
            await request(root + '/records/' + entry.id + query, 'DELETE')
            if (draft.id === entry.id) { setDraft(blank()); setOriginal(null) }
            await load()
          })
        }}>删除记录</button></div>
    </article>)}
    <h2>学习摘要、考前诊断与不同讲法</h2>
    <div className="learning-form">
      <label>生成内容<select value={action} onChange={event => setAction(event.target.value)}>
        <option value="summary">学习摘要</option><option value="exam">考前诊断与复习建议</option><option value="explain">换一种讲法</option>
      </select></label>
      <label>学习主题、考试范围或本次学习内容<textarea maxLength={4000} value={scope} onChange={event => setScope(event.target.value)} /></label>
      <label>讲解方式<select value={style} onChange={event => setStyle(event.target.value)}>
        {['简明解释', '逐步推导', '具体例子', '图示说明'].map(value => <option key={value}>{value}</option>)}
      </select></label>
      <button disabled={busy || !scope.trim()} onClick={() => run(async () => {
        const result = await request(root + '/generate', 'POST', { action, scope, style })
        setGenerated(result.draft)
      })}>生成可编辑草稿</button>
      {generated && <>
        <label>核对和编辑草稿<textarea rows={10} maxLength={8000} value={generated} onChange={event => setGenerated(event.target.value)} /></label>
        <button disabled={busy || !generated.trim()} onClick={() => {
          setOriginal(null)
          setDraft({ ...blank(), kind: action === 'exam' ? 'exam' : 'summary', title: scope.slice(0, 300), content: generated })
          setMessage('草稿已放入记录表单，核对日期和内容后保存')
        }}>放入记录表单确认</button>
      </>}
    </div>
    <h2>跨课程时间安排</h2>
    <label>每天可用分钟<input type="number" min={5} max={720} value={minutes} onChange={event => { setMinutes(Number(event.target.value)); setSchedule(null) }} /></label>
    <button disabled={busy || minutes < 5 || minutes > 720} onClick={() => run(async () => {
      setSchedule(await request('/api/study/schedule', 'POST', { daily_minutes: minutes, days: 7 }))
    })}>预览未来七天安排</button>
    <p>安排会读取全部课程的待办记录、作业和考试。修改记录日期或时长后可重新预览。</p>
    {schedule && <>
      <button disabled={busy} onClick={() => run(async () => {
        const saved = await request('/api/study/schedule/confirm', 'POST', {
          daily_minutes: minutes, days: 7, preview: schedule,
        })
        setMessage('安排已确认保存，版本 ' + saved.id)
      })}>确认保存本次安排</button>
      <div>{schedule.days.map(day => <article key={day.date} className="learning-entry">
      <strong>{day.date} · {day.minutes} 分钟</strong>
      {day.items.map(item => <p key={item.key}>{item.course} · {item.title} · {item.minutes} 分钟</p>)}
    </article>)}</div>
      <h3>当前时间内无法安排的内容</h3>
      {schedule.conflicts.length ? schedule.conflicts.map(item => <p key={item.key}>{item.title} · 仍需 {item.remaining_minutes} 分钟</p>) : <p>所有待办均可在截止前安排。</p>}
    </>}
    <p role="status">{message || (busy ? '正在处理…' : '')}</p>
  </section>
}



