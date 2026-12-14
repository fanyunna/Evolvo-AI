import { HomeworkImport } from './RevisionPanels'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { PageProps } from '../App'
import Icon from '../components/Icon'
import { Modal, toast, todayISO } from '../components/ui'
import { api, ApiError } from '../lib/api'
import type { Homework, HomeworkData } from '../lib/types'

type StatusFilter = 'all' | 'todo' | 'doing' | 'done' | 'overdue'

const PRIORITY: Record<string, { label: string; cls: string; rank: number }> = {
  high: { label: '高', cls: 'high', rank: 0 },
  normal: { label: '中', cls: 'normal', rank: 1 },
  low: { label: '低', cls: 'low', rank: 2 },
}

// 科目配色：按名称哈希取一组柔和色，保证同名科目颜色稳定
const COURSE_COLORS = [
  { bg: 'var(--violet-soft)', ink: 'var(--violet)' },
  { bg: 'var(--blue-soft)', ink: 'var(--blue)' },
  { bg: 'var(--mint-soft)', ink: '#12856A' },
  { bg: 'var(--amber-soft)', ink: '#9A6410' },
  { bg: '#FDEBF1', ink: '#C13D6B' },
  { bg: '#EEF0F7', ink: '#5A6076' },
]
const colorOf = (name: string) => {
  let h = 0
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0
  return COURSE_COLORS[h % COURSE_COLORS.length]
}

const STATUS_LABEL: Record<string, string> = { todo: '待开始', doing: '进行中', done: '已完成' }

function dueLabel(h: Homework): { text: string; cls: string } {
  if (h.status === 'done') return { text: '已完成', cls: 'muted' }
  if (h.overdue) return { text: `逾期 ${Math.abs(h.days_left)} 天`, cls: 'over' }
  if (h.days_left === 0) return { text: '今天截止', cls: 'warn' }
  if (h.days_left === 1) return { text: '明天截止', cls: 'warn' }
  return { text: `还剩 ${h.days_left} 天`, cls: '' }
}

interface FormState {
  id: number | null
  course: string
  title: string
  detail: string
  due_date: string
  priority: string
}

const EMPTY_FORM: FormState = {
  id: null, course: '', title: '', detail: '', due_date: todayISO(), priority: 'normal',
}

export default function HomeworksPage({ go }: PageProps) {
  const [data, setData] = useState<HomeworkData | null>(null)
  const [status, setStatus] = useState<StatusFilter>('all')
  const [course, setCourse] = useState<string>('all')
  const [keyword, setKeyword] = useState('')
  const [form, setForm] = useState<FormState | null>(null)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    try {
      setData(await api.homeworks())
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) toast('登录已过期，请重新登录')
      setData(null)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const filtered = useMemo(() => {
    const items = data?.items ?? []
    const kw = keyword.trim().toLowerCase()
    return items
      .filter((h) => {
        if (course !== 'all' && h.course !== course) return false
        if (status === 'overdue') return h.overdue
        if (status !== 'all' && h.status !== status) return false
        if (kw && !`${h.title} ${h.course} ${h.detail}`.toLowerCase().includes(kw)) return false
        return true
      })
      .sort((a, b) => {
        if (a.status === 'done' && b.status !== 'done') return 1
        if (b.status === 'done' && a.status !== 'done') return -1
        const p = (PRIORITY[a.priority]?.rank ?? 1) - (PRIORITY[b.priority]?.rank ?? 1)
        return p || a.due_date.localeCompare(b.due_date)
      })
  }, [data, status, course, keyword])

  const grouped = useMemo(() => {
    const map = new Map<string, Homework[]>()
    for (const h of filtered) {
      const arr = map.get(h.course) ?? []
      arr.push(h)
      map.set(h.course, arr)
    }
    return Array.from(map.entries()).sort((a, b) => b[1].length - a[1].length)
  }, [filtered])

  const setStatusOf = async (h: Homework, next: Homework['status']) => {
    try {
      const res = await api.updateHomework(h.id, { status: next })
      if (res.points_earned) toast(`作业完成 +${res.points_earned} 积分，已记入成长轨迹 📚`)
      else toast(`已标记为${STATUS_LABEL[next]}`)
      await load()
    } catch (e) {
      toast(e instanceof ApiError ? e.detail : '更新失败，请重试')
    }
  }

  const save = async () => {
    if (!form) return
    if (!form.title.trim()) return toast('请填写作业名称')
    setSaving(true)
    try {
      if (form.id) {
        await api.updateHomework(form.id, {
          course: form.course, title: form.title, detail: form.detail,
          due_date: form.due_date, priority: form.priority,
        })
        toast('作业已更新')
      } else {
        await api.createHomework({
          course: form.course || '其他', title: form.title, detail: form.detail,
          due_date: form.due_date, priority: form.priority,
        })
        toast('作业已添加')
      }
      setForm(null)
      await load()
    } catch (e) {
      toast(e instanceof ApiError ? e.detail : '保存失败，请重试')
    } finally {
      setSaving(false)
    }
  }

  const remove = async (h: Homework) => {
    if (!window.confirm(`确定删除作业「${h.title}」吗？`)) return
    try {
      await api.deleteHomework(h.id)
      toast('作业已删除')
      await load()
    } catch (e) {
      toast(e instanceof ApiError ? e.detail : '删除失败，请重试')
    }
  }

  const s = data?.summary
  const courses = data?.courses ?? []

  return (
    <div className="wrap">
      <div className="page-head">
        <div>
          <h1>作业分类 📚</h1>
          <div className="sub">按科目把作业分门别类，逾期和本周截止一目了然。完成作业会回流成长积分。</div>
        </div>
        <button className="btn btn-primary" onClick={() => setForm({ ...EMPTY_FORM, course: courses[0]?.course ?? '' })}>
          <Icon name="plus" />
          添加作业
        </button>
      </div>

      <HomeworkImport refresh={() => { load() }} />
      {/* 概览统计 */}
      <div className="hw-stats">
        <div className="hw-stat"><b>{s?.total ?? 0}</b><span>全部作业</span></div>
        <div className="hw-stat"><b>{s?.todo ?? 0}</b><span>待开始</span></div>
        <div className="hw-stat"><b>{s?.doing ?? 0}</b><span>进行中</span></div>
        <div className="hw-stat warn"><b>{s?.this_week ?? 0}</b><span>本周截止</span></div>
        <div className="hw-stat over"><b>{s?.overdue ?? 0}</b><span>已逾期</span></div>
        <div className="hw-stat ok"><b>{s?.done ?? 0}</b><span>已完成</span></div>
      </div>

      {/* 科目分组概览 */}
      {courses.length > 0 && (
        <div className="card card-pad" style={{ marginBottom: 16 }}>
          <div className="card-head"><h3>科目概览</h3><span className="tag plain">{courses.length} 个科目</span></div>
          <div className="hw-courses">
            {courses.map((c) => {
              const col = colorOf(c.course)
              const pct = Math.round(c.done / Math.max(1, c.total) * 100)
              return (
                <button
                  key={c.course}
                  className={`hw-course${course === c.course ? ' active' : ''}`}
                  onClick={() => setCourse(course === c.course ? 'all' : c.course)}
                >
                  <span className="hw-course-dot" style={{ background: col.ink }} />
                  <span className="hw-course-name">{c.course}</span>
                  <span className="hw-course-num">{c.done}/{c.total}</span>
                  <span className="hw-course-bar"><i style={{ width: `${pct}%`, background: col.ink }} /></span>
                  {c.overdue > 0 && <span className="hw-course-over">{c.overdue} 逾期</span>}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* 筛选栏 */}
      <div className="hw-filters">
        <div className="hw-tabs">
          {([
            ['all', '全部'], ['todo', '待开始'], ['doing', '进行中'], ['done', '已完成'], ['overdue', '逾期'],
          ] as [StatusFilter, string][]).map(([k, label]) => (
            <button key={k} className={`hw-tab${status === k ? ' active' : ''}`} onClick={() => setStatus(k)}>
              {label}
              {k === 'overdue' && (s?.overdue ?? 0) > 0 && <span className="tab-dot" />}
            </button>
          ))}
        </div>
        <div className="hw-filter-right">
          <select className="input" value={course} onChange={(e) => setCourse(e.target.value)} style={{ width: 140 }}>
            <option value="all">所有科目</option>
            {courses.map((c) => <option key={c.course} value={c.course}>{c.course}</option>)}
          </select>
          <input
            className="input" placeholder="搜索作业…" value={keyword}
            onChange={(e) => setKeyword(e.target.value)} style={{ width: 180 }}
          />
          {course !== 'all' && <button className="btn btn-ghost" onClick={() => setCourse('all')}>清除科目</button>}
        </div>
      </div>

      {/* 作业列表（按科目分组） */}
      {grouped.length === 0 ? (
        <div className="card card-pad" style={{ textAlign: 'center', padding: '48px 20px' }}>
          <div style={{ fontSize: 40 }}>📚</div>
          <h3 style={{ marginTop: 10 }}>{data?.items.length ? '没有符合条件的作业' : '还没有作业'}</h3>
          <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>
            {data?.items.length ? '换个筛选条件试试，或清除科目过滤。' : '点右上角「添加作业」，按科目把任务收进来。'}
          </p>
          {!data?.items.length && (
            <button className="btn btn-primary" style={{ marginTop: 16 }} onClick={() => setForm({ ...EMPTY_FORM })}>
              <Icon name="plus" /> 添加第一项作业
            </button>
          )}
        </div>
      ) : (
        grouped.map(([courseName, items]) => {
          const col = colorOf(courseName)
          return (
            <div className="hw-group" key={courseName}>
              <div className="hw-group-head">
                <span className="hw-course-dot" style={{ background: col.ink }} />
                <h3>{courseName}</h3>
                <span className="tag plain">{items.length} 项</span>
              </div>
              <div className="hw-list">
                {items.map((h) => {
                  const due = dueLabel(h)
                  const p = PRIORITY[h.priority] ?? PRIORITY.normal
                  return (
                    <div className={`hw-item${h.status === 'done' ? ' done' : ''}${h.overdue ? ' overdue' : ''}`} key={h.id}>
                      <button
                        className="hw-check"
                        title={h.status === 'done' ? '标记为待开始' : '标记完成'}
                        onClick={() => setStatusOf(h, h.status === 'done' ? 'todo' : 'done')}
                      >
                        {h.status === 'done' && <Icon name="check" />}
                      </button>
                      <div className="hw-body" onClick={() => setForm({
                        id: h.id, course: h.course, title: h.title, detail: h.detail,
                        due_date: h.due_date, priority: h.priority,
                      })}>
                        <div className="hw-title">{h.title}</div>
                        {h.detail && <div className="hw-detail">{h.detail}</div>}
                        <div className="hw-meta">
                          <span className={`hw-pri ${p.cls}`}>{p.label}优先</span>
                          <span className={`hw-due ${due.cls}`}><Icon name="clock" /> {due.text}</span>
                          <span className="muted">截止 {h.due_date.replace(/-/g, '.')}</span>
                          {h.status === 'doing' && <span className="tag primary">进行中</span>}
                        </div>
                      </div>
                      <div className="hw-actions">
                        {h.status === 'todo' && (
                          <button className="icon-btn" title="开始" onClick={() => setStatusOf(h, 'doing')}><Icon name="play" /></button>
                        )}
                        {h.status === 'doing' && (
                          <button className="icon-btn" title="完成" onClick={() => setStatusOf(h, 'done')}><Icon name="check" /></button>
                        )}
                        <button className="icon-btn" title="编辑" onClick={() => setForm({
                          id: h.id, course: h.course, title: h.title, detail: h.detail,
                          due_date: h.due_date, priority: h.priority,
                        })}><Icon name="edit" /></button>
                        <button className="icon-btn danger" title="删除" onClick={() => remove(h)}><Icon name="trash" /></button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )
        })
      )}

      <div className="card card-pad" style={{ marginTop: 18, background: 'var(--bg-2)', borderColor: 'transparent' }}>
        <p className="muted" style={{ fontSize: 11.5, lineHeight: 1.8 }}>
          <b style={{ color: 'var(--ink)' }}>关于分类：</b>科目由你自己填写，同名作业自动归到一组，颜色会固定下来。
          完成一项作业得 10 积分，会计入成长分析的积分、活跃热力图和「作业清道夫」徽章。
          需要专注做作业时，可到 <a href="#/focus" onClick={(e) => { e.preventDefault(); go('focus') }}>专注番茄钟</a> 开一个番茄。
        </p>
      </div>

      {form && (
        <Modal
          title={form.id ? '编辑作业' : '添加作业'}
          subtitle="按科目归类，到期与优先级一目了然"
          onClose={() => setForm(null)}
          footer={
            <>
              <button className="btn btn-ghost" onClick={() => setForm(null)}>取消</button>
              <button className="btn btn-primary" onClick={save} disabled={saving}>
                <Icon name="check" /> {saving ? '保存中…' : '保存'}
              </button>
            </>
          }
        >
          <div className="stack" style={{ gap: 14 }}>
            <div>
              <label className="field-label">科目分类</label>
              <input
                className="input" list="hw-course-list" placeholder="如：高等数学 / 英语 / 数据结构"
                value={form.course} onChange={(e) => setForm({ ...form, course: e.target.value })}
              />
              <datalist id="hw-course-list">
                {courses.map((c) => <option key={c.course} value={c.course} />)}
                {['高等数学', '线性代数', '大学英语', '数据结构', '操作系统', '计算机网络'].map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="field-label">作业名称</label>
              <input
                className="input" placeholder="如：第三章课后习题 1-20"
                value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })}
              />
            </div>
            <div>
              <label className="field-label">备注（可选）</label>
              <textarea
                className="textarea" rows={3} placeholder="要求、提交方式、注意事项…"
                value={form.detail} onChange={(e) => setForm({ ...form, detail: e.target.value })}
              />
            </div>
            <div className="hw-form-row">
              <div>
                <label className="field-label">截止日期</label>
                <input
                  className="input" type="date" value={form.due_date}
                  onChange={(e) => setForm({ ...form, due_date: e.target.value })}
                />
              </div>
              <div>
                <label className="field-label">优先级</label>
                <select className="input" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
                  <option value="high">高</option>
                  <option value="normal">中</option>
                  <option value="low">低</option>
                </select>
              </div>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

