import { useEffect, useState } from 'react'
import type { PageProps } from '../App'
import Icon from '../components/Icon'
import { Empty, Loading, Modal, fmtDate, toast, todayISO } from '../components/ui'
import { api, ApiError } from '../lib/api'
import type { Plan, Task } from '../lib/types'

const SAMPLE_FILES = ['week3-notes.md', 'project-demo.zip', 'prompt-v2.txt', 'screenshot.png', '接口文档.md']

type ViewMode = 'status' | 'category'

const CAT_COLORS = [
  'var(--violet)', 'var(--blue)', 'var(--mint)', 'var(--amber)', 'var(--coral)', '#7c6bd8',
]
const catColor = (name: string) => {
  let h = 0
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0
  return CAT_COLORS[h % CAT_COLORS.length]
}

export default function BoardPage({ goals, activeId, go }: PageProps) {
  const [plan, setPlan] = useState<Plan | null>(null)
  const [loading, setLoading] = useState(true)
  const [openTask, setOpenTask] = useState<{ task: Task; milestone: string } | null>(null)
  const [view, setView] = useState<ViewMode>('status')
  const [category, setCategory] = useState<string>('all')

  const load = async () => {
    if (!activeId) {
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      setPlan(await api.plan(activeId))
    } catch {
      setPlan(null)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId])

  const goal = goals.find((g) => g.id === activeId) ?? null

  if (loading) return <Loading />
  if (!goal || !plan) {
    return (
      <div className="wrap">
        <Empty
          icon="board"
          title="还没有任务"
          desc="先生成成长路线，任务会自动出现在看板里。"
          action={
            <button className="btn btn-primary" onClick={() => go('goals')}>
              去创建目标
            </button>
          }
        />
      </div>
    )
  }

  const allRows = plan.milestones.flatMap((m) => m.tasks.map((t) => ({ t, m })))
  const categories = Array.from(new Set(allRows.map((r) => r.t.category || '未分类'))).sort()
  const rows = category === 'all' ? allRows : allRows.filter((r) => (r.t.category || '未分类') === category)
  const today = todayISO()
  const done = rows.filter((r) => r.t.status === 'done').length
  const doing = rows.filter((r) => r.t.status === 'doing').length
  const overdue = rows.filter((r) => r.t.status !== 'done' && r.t.due < today).length
  const pct = Math.round((done / Math.max(1, rows.length)) * 100)

  const cols: { key: Task['status']; label: string; cls: string }[] = [
    { key: 'todo', label: '待开始', cls: 'col-todo' },
    { key: 'doing', label: '进行中', cls: 'col-doing' },
    { key: 'done', label: '已完成', cls: 'col-done' },
  ]

  // 按分类分组：每个分类一个小看板
  const catGroups = categories
    .filter((c) => category === 'all' || c === category)
    .map((c) => ({
      name: c,
      items: rows.filter((r) => (r.t.category || '未分类') === c),
    }))
    .filter((g) => g.items.length > 0)

  const renderCard = ({ t, m }: { t: Task; m: { title: string } }) => (
    <div className="tcard" key={t.id} onClick={() => setOpenTask({ task: t, milestone: m.title })}>
      <b>{t.title}</b>
      <div className="tc-meta">
        <span className="ms-tag" style={view === 'category' ? { color: catColor(t.category || '未分类') } : undefined}>
          {view === 'category' ? t.category || '未分类' : m.title}
        </span>
        <span className="tag plain" style={{ padding: '0 6px' }}>
          {t.est_hours}h
        </span>
        {t.evaluation && (
          <span className="tag ok" style={{ padding: '0 6px' }}>
            评分 {t.evaluation.score}
          </span>
        )}
        {t.status !== 'done' && t.due < today && (
          <span className="tag danger" style={{ padding: '0 6px' }}>
            过期
          </span>
        )}
      </div>
      <div className="crit">
        <Icon name="check" />
        <span>{t.criteria.length} 条完成标准</span>
      </div>
    </div>
  )

  return (
    <div className="wrap" style={{ maxWidth: 1000 }}>
      <div className="page-head">
        <div>
          <h1>任务工作台</h1>
          <div className="sub">
            {done}/{rows.length} 已完成（{pct}%）· {doing} 项进行中
            {overdue > 0 && (
              <>
                {' '}
                · <span style={{ color: 'var(--coral)', fontWeight: 600 }}>{overdue} 项已过期</span>
              </>
            )}
          </div>
        </div>
        <button className="btn btn-ghost" onClick={() => go('roadmap')}>
          <Icon name="route" />
          按阶段查看
        </button>
      </div>

      <div className="board-toolbar">
        <div className="seg">
          <button className={view === 'status' ? 'on' : ''} onClick={() => setView('status')}>
            按状态
          </button>
          <button className={view === 'category' ? 'on' : ''} onClick={() => setView('category')}>
            按分类
          </button>
        </div>
        <label className="board-filter">
          分类
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="all">全部分类</option>
            {categories.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </label>
        {view === 'category' && (
          <span className="muted" style={{ fontSize: 11.5 }}>
            共 {catGroups.length} 个分类 · 点任务卡片可改分类
          </span>
        )}
      </div>

      <div
        style={{
          height: 8,
          borderRadius: 999,
          background: 'var(--bg-2)',
          overflow: 'hidden',
          marginBottom: 20,
        }}
      >
        <div style={{ width: `${pct}%`, height: '100%', background: 'var(--violet)', borderRadius: 999 }} />
      </div>

      {view === 'status' ? (
        <div className="board">
          {cols.map((c) => {
            const items = rows.filter((r) => r.t.status === c.key)
            return (
              <div className={`col ${c.cls}`} key={c.key}>
                <div className="col-head">
                  <span className="col-mark" aria-hidden="true" />
                  <span>{c.label}</span>
                  <span className="n">{items.length}</span>
                </div>
                {items.length === 0 && (
                  <p className="muted" style={{ padding: '10px 8px', fontSize: 11.5 }}>
                    暂无任务
                  </p>
                )}
                {items.map(renderCard)}
              </div>
            )
          })}
        </div>
      ) : (
        <div className="cat-board">
          {catGroups.length === 0 && <p className="muted">该分类下暂无任务</p>}
          {catGroups.map((g) => {
            const gDone = g.items.filter((r) => r.t.status === 'done').length
            return (
              <section className="cat-group" key={g.name}>
                <div className="cat-group-head">
                  <span className="cat-dot" style={{ background: catColor(g.name) }} />
                  <b>{g.name}</b>
                  <span className="cat-count">{gDone}/{g.items.length} 完成</span>
                </div>
                <div className="cat-cards">
                  {g.items.map(renderCard)}
                </div>
              </section>
            )
          })}
        </div>
      )}

      <p className="muted" style={{ marginTop: 14, fontSize: 11.5 }}>
        点击任意任务卡片可查看完成标准、提交成果并获得 AI 评价。
      </p>

      {openTask && (
        <TaskDetail
          key={openTask.task.id}
          task={openTask.task}
          milestone={openTask.milestone}
          categories={categories}
          onClose={() => setOpenTask(null)}
          onCategorySaved={(id, category) => {
            // 切换全页加载态会卸载详情弹窗并清空尚未提交的文字与文件名。
            const merge = (task: Task) => task.id === id ? { ...task, category } : task
            setOpenTask((current) => current && { ...current, task: merge(current.task) })
            setPlan((current) => current && {
              ...current,
              milestones: current.milestones.map((m) => ({ ...m, tasks: m.tasks.map(merge) })),
            })
          }}
          onChanged={async () => {
            await load()
          }}
        />
      )}
    </div>
  )
}

function TaskDetail({
  task,
  milestone,
  categories,
  onClose,
  onCategorySaved,
  onChanged,
}: {
  task: Task
  milestone: string
  categories: string[]
  onClose: () => void
  onCategorySaved: (id: number, category: string) => void
  onChanged: () => Promise<void>
}) {
  const [content, setContent] = useState(task.submission?.content ?? '')
  const [fileName, setFileName] = useState(task.submission?.file_name ?? '')
  const [category, setCategory] = useState(task.category || '未分类')
  const [savingCategory, setSavingCategory] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')

  const saveCategory = async (next: string) => {
    if (savingCategory) return
    const val = next.trim().slice(0, 40) || '未分类'
    setCategory(val)
    if (val === (task.category || '未分类')) return
    setSavingCategory(true)
    try {
      const saved = await api.patchTask(task.id, { goal_id: task.goal_id, category: val })
      onCategorySaved(saved.id, saved.category)
      toast('分类已更新')
    } catch (e) {
      setCategory(task.category || '未分类')
      toast(e instanceof ApiError ? e.detail : '分类保存失败')
    } finally {
      setSavingCategory(false)
    }
  }

  const submit = async () => {
    setError('')
    if (content.replace(/\s/g, '').length < 20) {
      setError('成果说明太短，至少 20 个字，后端才有依据评价')
      return
    }
    setBusy(true)
    try {
      const res = await api.submit(task.id, task.goal_id, content, fileName)
      setNote(res.note ?? '')
      await onChanged()
      onClose()
      toast(`评价已生成：${res.evaluation?.score ?? 0} 分`)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '提交失败')
    } finally {
      setBusy(false)
    }
  }

  const toggle = async () => {
    const next: Task['status'] = task.status === 'todo' ? 'doing' : task.status === 'doing' ? 'done' : 'todo'
    setBusy(true)
    try {
      await api.patchTask(task.id, { goal_id: task.goal_id, status: next })
      await onChanged()
      onClose()
    } catch (e) {
      toast(e instanceof ApiError ? e.detail : '状态更新失败')
    } finally {
      setBusy(false)
    }
  }

  const label = task.status === 'todo' ? '开始执行' : task.status === 'doing' ? '标记完成' : '重新打开'

  return (
    <Modal
      title={task.title}
      subtitle={`${milestone} · 预计 ${task.est_hours} 小时 · 截止 ${fmtDate(task.due)}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>
            关闭
          </button>
          <button className="btn btn-ghost" onClick={toggle} disabled={busy}>
            {label}
          </button>
          {!task.evaluation && (
            <button className="btn btn-primary" onClick={submit} disabled={busy}>
              <Icon name="sparkle" />
              {busy ? '评价中…' : '提交并让 AI 评价'}
            </button>
          )}
        </>
      }
    >
      <p className="muted" style={{ marginBottom: 14, lineHeight: 1.7 }}>
        {task.description}
      </p>

      <div className="cat-edit">
        <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 7 }}>任务分类</div>
        <div className="cat-edit-row">
          <input
            className="input"
            value={category}
            disabled={savingCategory}
            onChange={(e) => setCategory(e.target.value)}
            onBlur={() => saveCategory(category)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); saveCategory(category) } }}
            placeholder="输入分类名"
          />
        </div>
        {categories.length > 0 && (
          <div className="cat-chips">
            {categories.filter((c) => c !== category).map((c) => (
              <button key={c} className="cat-chip" disabled={savingCategory}
                onMouseDown={(event) => event.preventDefault()} onClick={() => saveCategory(c)}>{c}</button>
            ))}
          </div>
        )}
      </div>

      <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 8 }}>
        完成标准 <span className="muted" style={{ fontWeight: 400 }}>（后端会逐条比对）</span>
      </div>
      <div className="card" style={{ padding: '2px 14px', marginBottom: 16, background: 'var(--bg-2)', border: 'none' }}>
        {task.criteria.map((c, i) => (
          <div className="crit-line" key={c}>
            <span className="mk p" style={{ background: '#fff', color: 'var(--violet)' }}>
              {i + 1}
            </span>
            <span>{c}</span>
          </div>
        ))}
      </div>

      {error && <div className="auth-error">{error}</div>}

      {task.evaluation ? (
        <>
          <div className="score-box">
            <div className="score-num">
              {task.evaluation.score}
              <small>/100</small>
            </div>
            <div style={{ flex: 1, fontSize: 12.3, color: 'var(--ink-2)', lineHeight: 1.7 }}>
              <b style={{ color: 'var(--ink)' }}>AI 成果评价</b> · {fmtDate(task.evaluation.at)}
              <br />
              {task.evaluation.results.filter((r) => r.passed).length}/{task.evaluation.results.length} 条完成标准已覆盖
            </div>
          </div>

          <div className="card" style={{ padding: '2px 14px', marginBottom: 14, background: 'var(--bg-2)', border: 'none' }}>
            {task.evaluation.results.map((r) => (
              <div className="crit-line" key={r.criterion}>
                <span className={`mk ${r.passed ? 'p' : 'f'}`}>{r.passed ? '✓' : '!'}</span>
                <span style={{ color: r.passed ? 'var(--ink-2)' : 'var(--ink)' }}>{r.criterion}</span>
              </div>
            ))}
          </div>

          <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>改进建议</div>
          <div className="stack" style={{ gap: 5, fontSize: 12.5, color: 'var(--ink-2)' }}>
            {task.evaluation.advice.map((a) => (
              <div style={{ display: 'flex', gap: 7, lineHeight: 1.65 }} key={a}>
                <span style={{ color: 'var(--violet)' }}>·</span>
                <span>{a}</span>
              </div>
            ))}
          </div>
          <p className="muted" style={{ fontSize: 11, marginTop: 10 }}>
            演示模式：评价由后端规则引擎生成，接入大模型后可输出更细的依据。{note}
          </p>
        </>
      ) : (
        <>
          <div className="field">
            <label>
              提交成果说明 <span className="tip">描述你做了什么、怎么验证的</span>
            </label>
            <textarea
              className="textarea"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="例如：完成了 xxx，用 xxx 方式验证，遇到 xxx 问题并这样解决……"
            />
          </div>
          <div className="field">
            <label>
              附件 <span className="tip">演示版只记录文件名</span>
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                className="input"
                value={fileName}
                onChange={(e) => setFileName(e.target.value)}
                placeholder="如：week3-notes.md"
              />
              <button
                className="btn btn-ghost"
                onClick={() => setFileName(SAMPLE_FILES[Math.floor(Math.random() * SAMPLE_FILES.length)])}
              >
                <Icon name="upload" />
                选择
              </button>
            </div>
          </div>
          <p className="muted" style={{ fontSize: 11 }}>
            提交后任务会自动标记为已完成，并由后端按完成标准逐条给出判定。
          </p>
        </>
      )}
    </Modal>
  )
}
