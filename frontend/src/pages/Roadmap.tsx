import { useEffect, useMemo, useState } from 'react'
import type { PageProps } from '../App'
import Icon from '../components/Icon'
import PlanTabs from '../components/PlanTabs'
import { Empty, Loading, Modal, Skeleton, fmtDate, toast, todayISO } from '../components/ui'
import { api, ApiError } from '../lib/api'
import type { Plan, PlanPreview, PlanSuggestionsResult, Suggestion, Task } from '../lib/types'

const TONES = ['c0', 'c1', 'c2', 'c3']

const deltaLabel = (before: string | null, after: string | null) => {
  if (!before || !after) return '已移除'
  const days = Math.round(
    (new Date(`${after}T00:00:00`).getTime() - new Date(`${before}T00:00:00`).getTime()) / 86400000,
  )
  return days === 0 ? '日期不变' : days > 0 ? `推迟 ${days} 天` : `提前 ${Math.abs(days)} 天`
}

export default function RoadmapPage({ me, goals, activeId, go, reload }: PageProps) {
  const [plan, setPlan] = useState<Plan | null>(null)
  const [loading, setLoading] = useState(true)
  const [collapsed, setCollapsed] = useState<Record<number, boolean>>({})
  const [adjusting, setAdjusting] = useState(false)
  const [history, setHistory] = useState(false)
  const [restoring, setRestoring] = useState<number | null>(null)
  const [locking, setLocking] = useState<number | null>(null)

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
    void load()
    setAdjusting(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId])

  const goal = goals.find((g) => g.id === activeId) ?? goals[0] ?? null
  const today = todayISO()

  const stats = useMemo(() => {
    if (!plan) return null
    const all = plan.milestones.flatMap((milestone) => milestone.tasks)
    const done = all.filter((task) => task.status === 'done').length
    const doing = all.filter((task) => task.status === 'doing').length
    const overdue = all.filter((task) => task.status !== 'done' && task.due < today).length
    const remainingHours = all
      .filter((task) => task.status !== 'done')
      .reduce((sum, task) => sum + task.est_hours, 0)
    const daysLeft = goal ? Math.max(1, Math.round((new Date(`${goal.deadline}T00:00:00`).getTime() - new Date(`${today}T00:00:00`).getTime()) / 86400000) + 1) : 1
    const weeklyHours = me.profile.weekly_hours || 8
    const capacityHours = Math.round((daysLeft / 7) * weeklyHours * 10) / 10
    const pct = Math.round((done / Math.max(1, all.length)) * 100)
    return { all, done, doing, overdue, remainingHours, capacityHours, daysLeft, pct }
  }, [plan, goal, me.profile.weekly_hours, today])

  const toggleLock = async (task: Task) => {
    setLocking(task.id)
    try {
      await api.patchTask(task.id, { locked: !task.locked })
      await load()
      toast(task.locked ? '已取消锁定，下次调整可以移动它' : '已锁定：调整计划时会保护这项任务')
    } catch (error) {
      toast(error instanceof ApiError ? error.detail : '锁定失败')
    } finally {
      setLocking(null)
    }
  }

  const restoreVersion = async (version: number) => {
    if (!activeId) return
    if (!window.confirm(`恢复到 v${version}？\n只会恢复计划结构与日期，已完成的任务状态和成果不会撤销。`)) return
    setRestoring(version)
    try {
      await api.restorePlan(activeId, version)
      await load()
      await reload()
      setHistory(false)
      toast(`已恢复到 v${version}，并保存为新的计划版本`)
    } catch (error) {
      toast(error instanceof ApiError ? error.detail : '恢复失败')
    } finally {
      setRestoring(null)
    }
  }

  return (
    <div className="wrap plan-workspace-page">
      <PlanTabs active="plan" onChange={(tab) => go(tab === 'clarify' ? 'goals' : 'roadmap')} />

      {loading ? (
        <div className="plan-loading">
          <Skeleton lines={3} />
          <Skeleton lines={5} />
        </div>
      ) : !goal || !plan || !stats ? (
        <>
          <div className="page-head">
            <div>
              <h1>路线与计划调整</h1>
              <div className="sub">先完成目标澄清，再生成可调整的学习路线。</div>
            </div>
          </div>
          <Empty
            icon="route"
            title="还没有学习路线"
            desc="先在「目标澄清」里回答 4 个问题，分析可行性后生成路线。"
            action={<button className="btn btn-primary" onClick={() => go('goals')}>去澄清目标</button>}
          />
        </>
      ) : (
        <>
          <div className="page-head plan-page-head">
            <div>
              <h1>路线与计划调整</h1>
              <div className="sub">
                当前计划 v{plan.version} · {plan.milestones.length} 个阶段 · 只调整必要部分，已完成与锁定任务自动保护
              </div>
            </div>
            <div className="plan-head-actions">
              <button className="btn btn-ghost" onClick={() => setHistory(true)}>
                <Icon name="layers" />
                版本记录
              </button>
              <button className="btn btn-primary" onClick={() => setAdjusting((value) => !value)}>
                <Icon name="refresh" />
                {adjusting ? '收起调整预览' : '调整计划'}
              </button>
            </div>
          </div>

          <section className="plan-health-card">
            <div className="plan-health-main">
              <span className="study-kicker">CURRENT PLAN · 当前计划</span>
              <h2>{goal.title}</h2>
              <div className="plan-health-tags">
                <span className="tag plain">截止 {fmtDate(goal.deadline)}</span>
                <span className="tag primary">可行性 {goal.feasibility}%</span>
                <span className="tag ok">已完成 {stats.pct}%</span>
                {stats.overdue > 0 && <span className="tag danger">{stats.overdue} 项逾期</span>}
              </div>
            </div>
            <div className="plan-health-grid">
              <div><span>任务</span><b>{stats.done}/{stats.all.length}</b><small>{stats.doing} 项进行中</small></div>
              <div><span>剩余预计</span><b>{stats.remainingHours}h</b><small>未完成任务估时</small></div>
              <div><span>可用容量</span><b>{stats.capacityHours}h</b><small>剩余 {stats.daysLeft} 天</small></div>
              <div className={stats.remainingHours > stats.capacityHours ? 'over' : 'ok'}>
                <span>计划余量</span>
                <b>{stats.remainingHours <= stats.capacityHours ? '充足' : '偏紧'}</b>
                <small>
                  {stats.remainingHours <= stats.capacityHours
                    ? `还可承接 ${Math.max(0, Math.round((stats.capacityHours - stats.remainingHours) * 10) / 10)}h`
                    : `超出约 ${Math.round((stats.remainingHours - stats.capacityHours) * 10) / 10}h`}
                </small>
              </div>
            </div>
          </section>

          {adjusting && activeId && (
            <AdjustmentCenter
              goalId={activeId}
              plan={plan}
              weeklyHours={me.profile.weekly_hours}
              onClose={() => setAdjusting(false)}
              onApplied={async () => {
                await load()
                await reload()
                setAdjusting(false)
                toast(`新计划已生效（v${plan.version + 1}）`)
              }}
            />
          )}

          <div className="plan-section-head">
            <div>
              <span className="study-kicker">ROADMAP · 阶段路线</span>
              <h2>阶段与任务</h2>
            </div>
            <p>点击锁图标保护不想被移动的任务；已完成任务始终不会被调整。</p>
          </div>

          <div className="stack plan-milestones">
            {plan.milestones.map((milestone, index) => {
              const done = milestone.tasks.filter((task) => task.status === 'done').length
              const finished = done === milestone.tasks.length && milestone.tasks.length > 0
              const active = !finished && (milestone.tasks.some((task) => task.status !== 'todo') || milestone.start <= today)
              const closed = collapsed[milestone.id]
              const tone = TONES[index % TONES.length]
              const mp = Math.round((done / Math.max(1, milestone.tasks.length)) * 100)
              return (
                <section className="ms plan-milestone" key={milestone.id}>
                  <div className="ms-head" onClick={() => setCollapsed((prev) => ({ ...prev, [milestone.id]: !prev[milestone.id] }))}>
                    <div
                      className={`ms-idx ${finished ? '' : tone}`}
                      style={finished ? { background: 'var(--mint-soft)', color: 'var(--mint)' } : {}}
                    >
                      {finished ? '✓' : index + 1}
                    </div>
                    <div className="ms-title">
                      <b>{milestone.title}</b>
                      <span>{fmtDate(milestone.start)} – {fmtDate(milestone.end)} · {done}/{milestone.tasks.length} 项完成</span>
                    </div>
                    <span className={`tag ${finished ? 'ok' : active ? 'primary' : 'plain'}`}>
                      {finished ? '已完成' : active ? '进行中' : '未开始'}
                    </span>
                    <span className={`plan-chevron${closed ? '' : ' open'}`} aria-hidden="true">⌄</span>
                  </div>
                  <div className="plan-milestone-progress">
                    <div className={`ms-prog ${finished ? 'fin' : tone}`}><i style={{ width: `${mp}%` }} /></div>
                  </div>
                  {!closed && (
                    <div className="ms-body">
                      <p className="muted plan-milestone-desc">{milestone.description}</p>
                      {milestone.tasks.map((task) => (
                        <div className={`trow plan-task-row${task.status === 'done' ? ' done' : ''}`} key={task.id}>
                          <button
                            type="button"
                            className={`task-lock${task.locked ? ' on' : ''}`}
                            disabled={locking === task.id}
                            title={task.locked ? '已锁定：调整计划时不会移动' : '锁定任务，调整计划时保持不动'}
                            aria-label={task.locked ? '取消锁定任务' : '锁定任务'}
                            onClick={(event) => {
                              event.stopPropagation()
                              void toggleLock(task)
                            }}
                          >
                            <Icon name={task.locked ? 'shield' : 'flag'} />
                          </button>
                          <div style={{ flex: 1, minWidth: 0 }} onClick={() => go('board')}>
                            <div className="tt">{task.title}</div>
                            <div className="tm">
                              <span>{task.est_hours}h</span>
                              <span>·</span>
                              <span>截止 {fmtDate(task.due)}</span>
                              {task.locked && <span className="tag primary">已锁定</span>}
                              {task.evaluation && <span className="tag ok">{task.evaluation.score} 分</span>}
                              {task.status === 'doing' && <span className="tag warn">进行中</span>}
                              {task.status !== 'done' && task.due < today && <span className="tag danger">已过期</span>}
                            </div>
                          </div>
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost plan-task-open"
                            onClick={() => go('board')}
                          >
                            去执行
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )
            })}
          </div>
        </>
      )}

      {history && plan && (
        <Modal
          title="计划版本记录"
          subtitle={`当前版本 v${plan.version} · 恢复只改计划结构与日期，不撤销已完成进度`}
          onClose={() => setHistory(false)}
          footer={<button className="btn btn-ghost" onClick={() => setHistory(false)}>关闭</button>}
        >
          {plan.history?.length ? (
            <div className="plan-history-list">
              {plan.history.map((item, index) => (
                <div className="plan-history-item" key={`${item.from}-${item.to}-${index}`}>
                  <div>
                    <b>v{item.from} → v{item.to}</b>
                    <small>{fmtDate(item.at)}</small>
                    <p>{item.items.join('；') || '计划调整'}</p>
                  </div>
                  {item.restorable ? (
                    <button
                      className="btn btn-sm btn-ghost"
                      disabled={restoring !== null}
                      onClick={() => void restoreVersion(item.from)}
                    >
                      {restoring === item.from ? '恢复中…' : `恢复到 v${item.from}`}
                    </button>
                  ) : (
                    <span className="tag plain">无快照</span>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="muted">还没有调整记录，当前是第 1 版计划。</p>
          )}
        </Modal>
      )}
    </div>
  )
}

function AdjustmentCenter({
  goalId,
  plan,
  weeklyHours,
  onClose,
  onApplied,
}: {
  goalId: number
  plan: Plan
  weeklyHours: number
  onClose: () => void
  onApplied: () => Promise<void>
}) {
  const [result, setResult] = useState<PlanSuggestionsResult | null>(null)
  const [picked, setPicked] = useState<string[]>([])
  const [preview, setPreview] = useState<PlanPreview | null>(null)
  const [previewError, setPreviewError] = useState('')
  const [previewing, setPreviewing] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    api.suggestions(goalId).then((res) => {
      if (!active) return
      setResult(res)
      setPicked(res.items.filter((item) => item.key !== 'none').map((item) => item.key))
    }).catch((error) => {
      if (!active) return
      toast(error instanceof ApiError ? error.detail : '获取调整建议失败')
      onClose()
    })
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goalId, plan.version])

  useEffect(() => {
    if (!picked.length) {
      setPreview(null)
      setPreviewError('')
      return
    }
    let active = true
    const timer = window.setTimeout(() => {
      setPreviewing(true)
      setPreviewError('')
      api.previewAdjust(goalId, picked, plan.version).then((data) => {
        if (active) setPreview(data)
      }).catch((error) => {
        if (!active) return
        setPreview(null)
        setPreviewError(error instanceof ApiError ? error.detail : '预览生成失败，请重试')
      }).finally(() => {
        if (active) setPreviewing(false)
      })
    }, 180)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [goalId, picked, plan.version, plan])

  const toggle = (item: Suggestion) => {
    if (item.key === 'none') return
    setPicked((previous) => (
      previous.includes(item.key) ? previous.filter((key) => key !== item.key) : [...previous, item.key]
    ))
  }

  const apply = async () => {
    if (!preview?.can_apply || busy) return
    setBusy(true)
    try {
      await api.adjust(goalId, picked, plan.version)
      await onApplied()
    } catch (error) {
      setPreviewError(error instanceof ApiError ? error.detail : '应用调整失败，请重试')
      if (error instanceof ApiError && error.status === 409) {
        setPreview(null)
      }
    } finally {
      setBusy(false)
    }
  }

  const summary = preview?.summary
  return (
    <section className="plan-adjust-center">
      <div className="plan-adjust-head">
        <div>
          <span className="study-kicker">ADJUSTMENT CENTER · 计划调整中心</span>
          <h2>先选动作，再看影响，最后确认</h2>
          <p>预览阶段不会修改计划。已完成任务和锁定任务始终保留，应用前会保存当前版本快照。</p>
        </div>
        <button className="btn btn-sm btn-ghost" onClick={onClose}>收起</button>
      </div>

      {!result ? (
        <div className="plan-adjust-loading"><Skeleton lines={4} /></div>
      ) : (
        <div className="plan-adjust-grid">
          <div className="adjust-options">
            <div className="adjust-column-title">
              <b>选择调整动作</b>
              <span>{result.health ? `剩余 ${result.health.remaining_hours}h / 可用 ${result.health.capacity_hours}h` : ''}</span>
            </div>
            {result.health && (
              <div className={`adjust-health-strip${result.health.within_capacity ? ' ok' : ' warn'}`}>
                <span>剩余 {result.health.days_left} 天</span>
                <span>每周计划投入 {weeklyHours} 小时</span>
                <b>{result.health.overdue} 项逾期</b>
              </div>
            )}
            <div className="adjust-option-list">
              {result.items.map((item) => {
                const isNone = item.key === 'none'
                const on = picked.includes(item.key)
                return (
                  <label className={`adjust-option${on ? ' selected' : ''}${isNone ? ' disabled' : ''}`} key={item.key}>
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={isNone}
                      onChange={() => toggle(item)}
                    />
                    <div>
                      <b>{item.title}</b>
                      <p>{item.detail}</p>
                    </div>
                  </label>
                )
              })}
            </div>
            <p className="adjust-note">{result.note}</p>
          </div>

          <div className="adjust-preview">
            <div className="adjust-column-title">
              <b>调整预览</b>
              {preview && <span>v{preview.current_version} → v{preview.proposed_version}</span>}
            </div>
            {previewing ? (
              <div className="adjust-preview-loading"><Skeleton lines={4} /></div>
            ) : previewError ? (
              <div className="adjust-empty warn">{previewError}</div>
            ) : !picked.length ? (
              <div className="adjust-empty">先在左侧选择至少一个调整动作。</div>
            ) : preview && summary ? (
              <>
                <div className="adjust-summary-grid">
                  <div><span>移动任务</span><b>{summary.moved_tasks}</b></div>
                  <div><span>降时任务</span><b>{summary.shortened_tasks}</b></div>
                  <div><span>移除待办</span><b>{summary.removed_tasks}</b></div>
                  <div><span>受保护任务</span><b>{summary.protected_tasks}</b></div>
                </div>
                <div className={`adjust-budget${summary.within_capacity ? ' ok' : ' warn'}`}>
                  <div>
                    <span>调整后剩余预计</span>
                    <b>{summary.remaining_hours_after}h</b>
                  </div>
                  <div>
                    <span>可用容量</span>
                    <b>{summary.capacity_hours}h</b>
                  </div>
                  <div>
                    <span>逾期任务</span>
                    <b>{summary.overdue_before} → {summary.overdue_after}</b>
                  </div>
                </div>

                {preview.changes.length > 0 ? (
                  <div className="adjust-change-list">
                    {preview.changes.slice(0, 8).map((change) => (
                      <div className="adjust-change-row" key={`${change.task_id}-${change.type}`}>
                        <b>{change.title}</b>
                        <small>{change.milestone} · {change.reason}</small>
                        <div>
                          {change.before_due !== change.after_due && (
                            <span>
                              {change.after_due
                                ? `${fmtDate(change.before_due)} → ${fmtDate(change.after_due)}（${deltaLabel(change.before_due, change.after_due)}）`
                                : '该待办将被移除'}
                            </span>
                          )}
                          {change.before_hours !== change.after_hours && change.after_hours !== null && (
                            <span>{change.before_hours}h → {change.after_hours}h</span>
                          )}
                        </div>
                      </div>
                    ))}
                    {preview.changes.length > 8 && <p className="muted">还有 {preview.changes.length - 8} 项变化，应用后可在路线中查看。</p>}
                  </div>
                ) : (
                  <div className="adjust-empty">这些动作没有产生任务级变化。</div>
                )}

                {preview.warnings.length > 0 && (
                  <div className="adjust-warnings">
                    {preview.warnings.map((warning) => <p key={warning}>{warning}</p>)}
                  </div>
                )}

                <div className="adjust-protected">
                  <Icon name="shield" />
                  <span>已自动保护 {summary.protected_tasks} 项已完成或锁定任务，不移动、不删除。</span>
                </div>
              </>
            ) : (
              <div className="adjust-empty">选择动作后会自动生成影响预览。</div>
            )}

            <div className="adjust-actions">
              <button className="btn btn-ghost" onClick={onClose}>取消</button>
              <button
                className="btn btn-primary"
                disabled={!preview?.can_apply || previewing || busy}
                onClick={() => void apply()}
              >
                <Icon name="check" />
                {busy ? '应用中…' : preview ? `确认应用，生成 v${preview.proposed_version}` : '确认应用'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
