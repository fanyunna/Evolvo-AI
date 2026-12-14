import { HomeworkImport } from './RevisionPanels'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { PageProps } from '../App'
import Icon from '../components/Icon'
import { Modal, toast, todayISO } from '../components/ui'
import { api, ApiError } from '../lib/api'
import type { Homework, HomeworkData, HomeworkSubject } from '../lib/types'
import './homework-import.css'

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

// 科目下拉里「＋ 自定义科目…」的哨兵值，避免与真实科目名冲突
const CUSTOM_COURSE = '__custom_course__'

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
  /** true 表示科目下拉选了「＋ 自定义科目…」或还没有任何科目可选 */
  custom: boolean
}

const EMPTY_FORM: FormState = {
  id: null, course: '', title: '', detail: '', due_date: todayISO(), priority: 'normal', custom: false,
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

  // 科目选项统一来自后端 subjects：我的课程（含暂无作业）在前，作业里出现过的科目在后
  const subjects = useMemo<HomeworkSubject[]>(() => data?.subjects ?? [], [data])
  const subjectNames = useMemo(() => new Set(subjects.map((s) => s.name)), [subjects])

  // 当前筛选的科目若已不存在（课程被删除且没有作业），回到「所有科目」
  useEffect(() => {
    if (course !== 'all' && data && !subjects.some((s) => s.name === course)) setCourse('all')
  }, [course, data, subjects])

  const activeSubject = useMemo(
    () => (course === 'all' ? null : subjects.find((s) => s.name === course) ?? null),
    [course, subjects],
  )
  const subjectHasNoHomework = Boolean(data) && course !== 'all' && (activeSubject ? activeSubject.total === 0 : true)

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

  // 新增时预填当前筛选科目；未筛选时默认选第一个科目；没有任何科目时进入自定义输入
  const openCreate = (prefill?: string) => {
    const target = prefill !== undefined ? prefill : (course !== 'all' ? course : subjects[0]?.name ?? '')
    setForm({ ...EMPTY_FORM, course: target, custom: !subjectNames.has(target) })
  }

  const openEdit = (h: Homework) => {
    setForm({
      id: h.id, course: h.course, title: h.title, detail: h.detail,
      due_date: h.due_date, priority: h.priority, custom: !subjectNames.has(h.course),
    })
  }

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
    const courseName = form.course.trim() || '其他'
    if (courseName.length > 40) return toast('科目名称最多 40 个字符，请缩短后再保存')
    setSaving(true)
    try {
      if (form.id) {
        await api.updateHomework(form.id, {
          course: courseName, title: form.title, detail: form.detail,
          due_date: form.due_date, priority: form.priority,
        })
        toast('作业已更新')
      } else {
        await api.createHomework({
          course: courseName, title: form.title, detail: form.detail,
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
  const goCourses = () => go('courses')

  return (
    <div className="wrap">
      <div className="page-head">
        <div>
          <h1>作业分类 📚</h1>
          <div className="sub">
            按科目把作业分门别类，逾期和本周截止一目了然。科目与
            <a href="#/courses" onClick={(e) => { e.preventDefault(); goCourses() }}>「我的课程」</a>
            同步；完成作业会回流成长积分。
          </div>
        </div>
        <button className="btn btn-primary" onClick={() => openCreate()}>
          <Icon name="plus" />
          添加作业
        </button>
      </div>

      <HomeworkImport subjects={subjects} refresh={() => { load() }} />
      {/* 概览统计 */}
      <div className="hw-stats">
        <div className="hw-stat"><b>{s?.total ?? 0}</b><span>全部作业</span></div>
        <div className="hw-stat"><b>{s?.todo ?? 0}</b><span>待开始</span></div>
        <div className="hw-stat"><b>{s?.doing ?? 0}</b><span>进行中</span></div>
        <div className="hw-stat warn"><b>{s?.this_week ?? 0}</b><span>本周截止</span></div>
        <div className="hw-stat over"><b>{s?.overdue ?? 0}</b><span>已逾期</span></div>
        <div className="hw-stat ok"><b>{s?.done ?? 0}</b><span>已完成</span></div>
      </div>

      {/* 科目分组概览：与「我的课程」同步，没有作业的课程也会出现（0/0） */}
      {subjects.length > 0 && (
        <div className="card card-pad" style={{ marginBottom: 16 }}>
          <div className="card-head">
            <h3>科目概览</h3>
            <span className="hw-overview-meta">
              <span className="tag plain">{subjects.length} 个科目</span>
              <button type="button" className="hw-link-btn" onClick={goCourses}>管理我的课程 →</button>
            </span>
          </div>
          <div className="hw-courses">
            {subjects.map((c) => {
              const col = colorOf(c.name)
              const pct = Math.round(c.done / Math.max(1, c.total) * 100)
              return (
                <button
                  key={c.name}
                  className={`hw-course${course === c.name ? ' active' : ''}${c.total === 0 ? ' is-empty' : ''}`}
                  onClick={() => setCourse(course === c.name ? 'all' : c.name)}
                  title={c.from_course
                    ? `来自「我的课程」${c.total === 0 ? '，暂无作业' : ''}`
                    : '来自已有作业的科目'}
                >
                  <span className="hw-course-dot" style={{ background: col.ink }} />
                  <span className="hw-course-main">
                    <span className="hw-course-name">{c.name}</span>
                    {c.from_course
                      ? <span className="hw-course-src">我的课程</span>
                      : <span className="hw-course-src homework-only">仅作业</span>}
                  </span>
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
          <select
            className="input" value={course} onChange={(e) => setCourse(e.target.value)}
            style={{ width: 140 }} aria-label="按科目筛选"
          >
            <option value="all">所有科目</option>
            {subjects.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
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
          {subjectHasNoHomework ? (
            <>
              <h3 style={{ marginTop: 10 }}>该科目还没有作业</h3>
              <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>
                {activeSubject?.from_course
                  ? `「${course}」来自「我的课程」，还没有作业记录，为它添加第一项作业吧。`
                  : `「${course}」还没有作业记录，为它添加第一项作业吧。`}
              </p>
              <div className="hw-empty-actions">
                <button className="btn btn-primary" onClick={() => openCreate(course)}>
                  <Icon name="plus" /> 为「{course}」添加作业
                </button>
                <button className="btn btn-ghost" onClick={() => setCourse('all')}>查看所有科目</button>
              </div>
            </>
          ) : !data?.items.length ? (
            <>
              <h3 style={{ marginTop: 10 }}>还没有作业</h3>
              <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>
                点右上角「添加作业」，按科目把任务收进来；科目会自动与「我的课程」同步。
              </p>
              <button className="btn btn-primary" style={{ marginTop: 16 }} onClick={() => openCreate()}>
                <Icon name="plus" /> 添加第一项作业
              </button>
            </>
          ) : (
            <>
              <h3 style={{ marginTop: 10 }}>没有符合条件的作业</h3>
              <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>
                {course !== 'all'
                  ? `「${course}」下有作业，但当前状态或搜索条件没有匹配项。`
                  : '换个筛选条件试试，或清除科目过滤。'}
              </p>
              <div className="hw-empty-actions">
                {course !== 'all' && (
                  <button className="btn btn-primary" onClick={() => openCreate(course)}>
                    <Icon name="plus" /> 为「{course}」添加作业
                  </button>
                )}
                <button className="btn btn-ghost" onClick={() => { setStatus('all'); setKeyword(''); setCourse('all') }}>
                  清除筛选
                </button>
              </div>
            </>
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
                      <div className="hw-body" onClick={() => openEdit(h)}>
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
                        <button className="icon-btn" title="编辑" onClick={() => openEdit(h)}><Icon name="edit" /></button>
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
          <b style={{ color: 'var(--ink)' }}>关于分类：</b>科目与
          <a href="#/courses" onClick={(e) => { e.preventDefault(); goCourses() }}>「我的课程」</a>
          同步：在「我的课程」新增或改名后，这里的筛选下拉、科目概览和新增/编辑选项会自动更新；作业里出现、但还没建课程的科目也会补进列表。
          同名作业自动归到一组，颜色会固定下来。完成一项作业得 10 积分，会计入成长分析的积分、活跃热力图和「作业清道夫」徽章。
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
              <label className="field-label" htmlFor="hw-form-course">科目分类</label>
              {subjects.length > 0 ? (
                <>
                  <select
                    id="hw-form-course"
                    className="input"
                    value={form.custom ? CUSTOM_COURSE : form.course}
                    onChange={(e) => {
                      const value = e.target.value
                      if (value === CUSTOM_COURSE) setForm({ ...form, custom: true, course: '' })
                      else setForm({ ...form, custom: false, course: value })
                    }}
                  >
                    {subjects.map((c) => (
                      <option key={c.name} value={c.name}>
                        {c.name}{c.from_course ? '' : '（仅作业）'}{c.total === 0 ? '（暂无作业）' : ''}
                      </option>
                    ))}
                    <option value={CUSTOM_COURSE}>＋ 自定义科目…</option>
                  </select>
                  {form.custom && (
                    <input
                      className="input"
                      style={{ marginTop: 8 }}
                      list="hw-course-list"
                      maxLength={40}
                      placeholder="输入自定义科目名称，如：高等数学"
                      value={form.course}
                      onChange={(e) => setForm({ ...form, course: e.target.value })}
                    />
                  )}
                  <div className="hw-sync-hint">
                    科目与「我的课程」同步；找不到的科目可选「＋ 自定义科目…」。
                    <button type="button" className="hw-link-btn" onClick={() => { setForm(null); goCourses() }}>管理我的课程</button>
                  </div>
                </>
              ) : (
                <>
                  <input
                    id="hw-form-course"
                    className="input"
                    list="hw-course-list"
                    maxLength={40}
                    placeholder="如：高等数学 / 英语 / 数据结构"
                    value={form.course}
                    onChange={(e) => setForm({ ...form, course: e.target.value })}
                  />
                  <div className="hw-sync-hint">
                    还没有「我的课程」，当前使用自定义科目。
                    <button type="button" className="hw-link-btn" onClick={() => { setForm(null); goCourses() }}>先去我的课程添加</button>
                    ，添加后这里的科目选项会自动同步。
                  </div>
                </>
              )}
              <datalist id="hw-course-list">
                {subjects.map((c) => <option key={c.name} value={c.name} />)}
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
