import { useCallback, useEffect, useMemo, useState } from 'react'
import type { PageProps } from '../App'
import Icon from '../components/Icon'
import { Modal, toast, todayISO } from '../components/ui'
import { api, ApiError } from '../lib/api'
import type { Exam, ExamData } from '../lib/types'

const SUBJECTS = ['高等数学', '线性代数', '概率论', '大学英语', '数据结构', '操作系统', '计算机网络', '计算机组成原理', '专业课程']

type Tab = 'upcoming' | 'scored' | 'all'
interface FormState {
  id: number | null
  request_id?: string
  subject: string
  title: string
  exam_date: string
  target_score: string
  actual_score: string
  note: string
}
const validScore = (value: string) =>
  value.trim() !== '' && Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) <= 100

export default function ExamsPage({ go }: PageProps) {
  const [data, setData] = useState<ExamData | null>(null)
  const [tab, setTab] = useState<Tab>('upcoming')
  const [form, setForm] = useState<FormState | null>(null)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    try { setData(await api.exams()) }
    catch (e) {
      if (e instanceof ApiError && e.status === 401) toast('登录已过期，请重新登录')
      setData(null)
    }
  }, [])
  useEffect(() => { load() }, [load])

  const rows = useMemo(() => {
    const all = data?.items ?? []
    if (tab === 'upcoming') return all.filter((e) => e.actual_score === null)
    if (tab === 'scored') return all.filter((e) => e.actual_score !== null).reverse()
    return all
  }, [data, tab])

  const s = data?.summary

  const openNew = () => setForm({
    id: null, request_id: crypto.randomUUID(), subject: '', title: '', exam_date: todayISO(),
    target_score: '85', actual_score: '', note: '',
  })
  const openEdit = (e: Exam) => setForm({
    id: e.id, subject: e.subject, title: e.title, exam_date: e.exam_date,
    target_score: String(e.target_score), actual_score: e.actual_score === null ? '' : String(e.actual_score), note: e.note,
  })

  const save = async () => {
    if (!form || saving) return
    if (!form.title.trim()) return toast('请填写考试名称')
    if (!form.exam_date) return toast('请填写考试日期')
    if (!validScore(form.target_score) || (form.actual_score !== '' && !validScore(form.actual_score))) {
      return toast('考试分数需为 0 至 100 的整数')
    }
    setSaving(true)
    try {
      const payload = {
        subject: form.subject.trim() || '其他', title: form.title.trim(), exam_date: form.exam_date,
        target_score: Number(form.target_score),
        note: form.note,
      }
      const actual = form.actual_score === '' ? null : Number(form.actual_score)
      if (form.id) {
        const before = data?.items.find((exam) => exam.id === form.id)
        const changes = Object.fromEntries(Object.entries(payload).filter(
          ([key, value]) => before?.[key as keyof Exam] !== value,
        ))
        await api.updateExam(form.id, { ...changes, actual_score: actual === before?.actual_score ? undefined : actual })
        toast('考试信息已更新')
      } else {
        const created = await api.createExam({ ...payload, actual_score: actual, request_id: form.request_id })
        toast(created.points_earned ? `成绩已记录 +${created.points_earned} 积分` : '考试已保存')
      }
      setForm(null)
      await load()
    } catch (e) {
      toast(e instanceof ApiError ? e.detail : '保存失败，请重试')
    } finally { setSaving(false) }
  }

  const remove = async (e: Exam) => {
    if (!window.confirm(`确定删除「${e.title}」吗？`)) return
    try { await api.deleteExam(e.id); toast('已删除'); await load() }
    catch (err) { toast(err instanceof ApiError ? err.detail : '删除失败') }
  }

  return (
    <div className="wrap">
      <div className="page-head">
        <div>
          <h1>考试与成绩</h1>
          <div className="sub">设目标分，考后填实际分——看看努力有没有变成结果。</div>
        </div>
        <button className="btn btn-primary" onClick={openNew}><Icon name="plus" /> 添加考试</button>
      </div>

      <div className="ex-hero">
        <div className="ex-hero-item"><b>{s?.upcoming ?? 0}</b><span>即将到来</span></div>
        <div className="ex-hero-item"><b>{s?.scored ?? 0}</b><span>已出成绩</span></div>
        <div className="ex-hero-item"><b>{s?.passed ?? 0}</b><span>达成目标</span></div>
        <div className="ex-hero-item hi"><b>{s?.achievement ?? 0}<small>%</small></b><span>目标达成率</span></div>
        <div className="ex-hero-item"><b>{s?.avg_gap ?? 0}</b><span>平均分差</span></div>
      </div>

      <div className="ex-tabs">
        {([['upcoming', '即将到来'], ['scored', '成绩记录'], ['all', '全部']] as [Tab, string][]).map(([k, label]) => (
          <button key={k} className={`ex-tab${tab === k ? ' active' : ''}`} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>

      {rows.length === 0 ? (
        <div className="card card-pad" style={{ textAlign: 'center', padding: '48px 20px' }}>
          <div className="empty-monogram">成绩</div>
          <h3 style={{ marginTop: 10 }}>{tab === 'scored' ? '还没有成绩记录' : '还没有考试安排'}</h3>
          <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>
            {tab === 'scored' ? '考完试回来填实际分，看看距离目标差多少。' : '添加一场考试，设好目标分，倒计时就开始了。'}
          </p>
          {tab !== 'scored' && <button className="btn btn-primary" style={{ marginTop: 16 }} onClick={openNew}><Icon name="plus" /> 添加第一场考试</button>}
        </div>
      ) : (
        <div className="ex-grid">
          {rows.map((e) => {
            const scored = e.actual_score !== null
            return (
              <div className={`ex-card${scored ? (e.passed ? ' passed' : ' missed') : ''}`} key={e.id}>
                <div className="ex-card-top">
                  <span className="ex-subject">{e.subject}</span>
                  {scored ? (
                    <span className={`tag ${e.passed ? 'ok' : 'danger'}`}>{e.passed ? '目标达成' : '未达成'}</span>
                  ) : (
                    <span className="tag plain">{e.days_left < 0 ? '已过期' : `还有 ${e.days_left} 天`}</span>
                  )}
                </div>
                <div className="ex-title">{e.title}</div>
                <div className="ex-date"><Icon name="clock" /> {e.exam_date.replace(/-/g, '.')}</div>

                {scored ? (
                  <div className="ex-scores">
                    <div><b>{e.actual_score}</b><span>实际分</span></div>
                    <div><b>{e.target_score}</b><span>目标分</span></div>
                    <div className={e.passed ? 'ok' : 'bad'}><b>{e.gap! > 0 ? '+' : ''}{e.gap}</b><span>分差</span></div>
                  </div>
                ) : (
                  <div className="ex-target">目标 <b>{e.target_score}</b> 分</div>
                )}

                {e.note && <div className="ex-note">{e.note}</div>}

                <div className="ex-actions">
                  <button className="btn btn-sm btn-soft" onClick={() => openEdit(e)}>
                    <Icon name="edit" /> {scored ? '查看/修改' : '填写成绩'}
                  </button>
                  <button className="icon-btn danger" onClick={() => remove(e)} title="删除"><Icon name="trash" /></button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      <div className="card card-pad" style={{ marginTop: 18, background: 'var(--bg-2)', borderColor: 'transparent' }}>
        <p className="muted" style={{ fontSize: 11.5, lineHeight: 1.8 }}>
          <b style={{ color: 'var(--ink)' }}>为什么记成绩：</b>之前所有模块记录的都是「投入」，这里第一次记录「结果」。
          达成目标 +15 积分，并在成长分析里点亮「目标达成者」徽章。
          达成率统计的是所有已出成绩考试中，达到或超过目标分的比例。
        </p>
      </div>

      {form && (
        <Modal
          title={form.id ? '编辑考试' : '添加考试'}
          subtitle="设一个目标分，考后回来填实际分"
          onClose={() => { if (!saving) setForm(null) }}
          footer={
            <>
              <button className="btn btn-ghost" disabled={saving} onClick={() => setForm(null)}>取消</button>
              <button className="btn btn-primary" onClick={save} disabled={saving}><Icon name="check" /> {saving ? '保存中…' : '保存'}</button>
            </>
          }
        >
          <div className="stack" style={{ gap: 14 }}>
            <div>
              <label className="field-label">科目</label>
              <input disabled={saving} className="input" list="ex-subjects" value={form.subject}
                onChange={(e) => setForm({ ...form, subject: e.target.value })} placeholder="如：高等数学" />
              <datalist id="ex-subjects">{SUBJECTS.map((x) => <option key={x} value={x} />)}</datalist>
            </div>
            <div>
              <label className="field-label">考试名称</label>
              <input disabled={saving} className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="如：高等数学期中考试" />
            </div>
            <div className="hw-form-row">
              <div>
                <label className="field-label">考试日期</label>
                <input disabled={saving} className="input" type="date" value={form.exam_date}
                  onChange={(e) => setForm({ ...form, exam_date: e.target.value })} />
              </div>
              <div>
                <label className="field-label">目标分</label>
                <input disabled={saving} className="input" type="number" min={0} max={100} value={form.target_score}
                  onChange={(e) => setForm({ ...form, target_score: e.target.value })} />
              </div>
            </div>
            <div>
              <label className="field-label">实际分（0–100 的整数，留空清除成绩）</label>
              <input disabled={saving} className="input" type="number" min={0} max={100} value={form.actual_score}
                onChange={(e) => setForm({ ...form, actual_score: e.target.value })} placeholder="留空表示还没考" />
            </div>
            <div>
              <label className="field-label">备注（可选）</label>
              <textarea disabled={saving} className="textarea" rows={2} value={form.note}
                onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="复习重点、考试范围…" />
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
