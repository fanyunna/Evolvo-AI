import { useEffect, useState } from 'react'
import type { PageProps } from '../App'
import Icon from '../components/Icon'
import { Empty, Loading, Modal, fmtDate, toast, todayISO } from '../components/ui'
import { api, ApiError } from '../lib/api'
import type { Plan, Suggestion } from '../lib/types'

const TONES = ['c0', 'c1', 'c2', 'c3']

export default function RoadmapPage({ goals, activeId, go, reload }: PageProps) {
  const [plan, setPlan] = useState<Plan | null>(null)
  const [loading, setLoading] = useState(true)
  const [collapsed, setCollapsed] = useState<Record<number, boolean>>({})
  const [adjusting, setAdjusting] = useState(false)
  const [history, setHistory] = useState(false)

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
          icon="route"
          title="还没有成长路线"
          desc="先在「我的目标」里创建目标并生成路线。"
          action={
            <button className="btn btn-primary" onClick={() => go('goals')}>
              去创建
            </button>
          }
        />
      </div>
    )
  }

  const all = plan.milestones.flatMap((m) => m.tasks)
  const done = all.filter((t) => t.status === 'done').length
  const pct = Math.round((done / Math.max(1, all.length)) * 100)
  const today = todayISO()

  return (
    <div className="wrap">
      <div className="page-head">
        <div>
          <h1>成长路线 🗺️</h1>
          <div className="sub">
            {plan.milestones.length} 个阶段 · {all.length} 项任务 · 已完成 {done} 项 · 计划版本 v{plan.version}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-ghost" onClick={() => setHistory(true)}>
            <Icon name="layers" />
            版本记录
          </button>
          <button className="btn btn-primary" onClick={() => setAdjusting(true)}>
            <Icon name="sparkle" />
            AI 重新规划
          </button>
        </div>
      </div>

      <div
        style={{
          background: 'var(--violet-soft)',
          borderRadius: 24,
          padding: '18px 22px',
          marginBottom: 18,
          display: 'flex',
          gap: 20,
          alignItems: 'center',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ flex: 1, minWidth: 200 }}>
          <div style={{ fontSize: 11.5, color: 'var(--violet)', fontWeight: 700, letterSpacing: '.03em' }}>
            当前目标
          </div>
          <div style={{ fontSize: 14.5, fontWeight: 700, marginTop: 5, lineHeight: 1.5, letterSpacing: '-.015em' }}>
            {goal.title}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 22 }}>
          <div>
            <div style={{ fontSize: 10.5, color: 'var(--ink-3)' }}>整体完成度</div>
            <div style={{ fontSize: 22, fontWeight: 700, letterSpacing: '-.04em', color: 'var(--violet)' }}>{pct}%</div>
          </div>
          <div>
            <div style={{ fontSize: 10.5, color: 'var(--ink-3)' }}>截止</div>
            <div style={{ fontSize: 13, fontWeight: 700, marginTop: 6 }}>{fmtDate(goal.deadline)}</div>
          </div>
        </div>
      </div>

      <div className="stack" style={{ gap: 14 }}>
        {plan.milestones.map((m, i) => {
          const d = m.tasks.filter((t) => t.status === 'done').length
          const fin = d === m.tasks.length && m.tasks.length > 0
          const on = !fin && (m.tasks.some((t) => t.status !== 'todo') || m.start <= today)
          const closed = collapsed[m.id]
          const tone = TONES[i % TONES.length]
          const mp = Math.round((d / Math.max(1, m.tasks.length)) * 100)
          return (
            <div className="ms" key={m.id}>
              <div className="ms-head" onClick={() => setCollapsed((p) => ({ ...p, [m.id]: !p[m.id] }))}>
                <div
                  className={`ms-idx ${fin ? '' : tone}`}
                  style={fin ? { background: 'var(--mint-soft)', color: '#12856A' } : {}}
                >
                  {fin ? '✓' : i + 1}
                </div>
                <div className="ms-title">
                  <b>{m.title}</b>
                  <span>
                    {fmtDate(m.start)} – {fmtDate(m.end)} · {d}/{m.tasks.length} 项已完成
                  </span>
                </div>
                <span className={`tag ${fin ? 'ok' : on ? 'primary' : 'plain'}`}>
                  {fin ? '已完成' : on ? '进行中' : '未开始'}
                </span>
                <span
                  style={{
                    fontSize: 11,
                    color: 'var(--ink-3)',
                    transition: '.2s',
                    transform: closed ? 'rotate(0deg)' : 'rotate(180deg)',
                  }}
                >
                  ▾
                </span>
              </div>
              <div style={{ padding: '0 18px' }}>
                <div className={`ms-prog ${fin ? 'fin' : tone}`}>
                  <i style={{ width: `${mp}%` }} />
                </div>
              </div>
              {!closed && (
                <div className="ms-body">
                  <p className="muted" style={{ margin: '10px 0 8px', lineHeight: 1.7 }}>
                    {m.description}
                  </p>
                  {m.tasks.map((t) => (
                    <div className={`trow${t.status === 'done' ? ' done' : ''}`} key={t.id} onClick={() => go('board')}>
                      <div className="box">
                        <Icon name="check" />
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="tt">{t.title}</div>
                        <div className="tm">
                          <span>{t.est_hours}h</span>
                          <span>·</span>
                          <span>截止 {fmtDate(t.due)}</span>
                          {t.evaluation && (
                            <span className="tag ok" style={{ padding: '0 6px' }}>
                              {t.evaluation.score} 分
                            </span>
                          )}
                          {t.status === 'doing' && (
                            <span className="tag warn" style={{ padding: '0 6px' }}>
                              进行中
                            </span>
                          )}
                          {t.status !== 'done' && t.due < today && (
                            <span className="tag danger" style={{ padding: '0 6px' }}>
                              已过期
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>

      {adjusting && activeId && (
        <AdjustPanel
          goalId={activeId}
          onClose={() => setAdjusting(false)}
          onApplied={async () => {
            setAdjusting(false)
            await load()
            await reload()
            toast('已应用调整')
          }}
        />
      )}

      {history && (
        <Modal
          title="计划版本记录"
          subtitle={`当前版本 v${plan.version}`}
          onClose={() => setHistory(false)}
          footer={
            <button className="btn btn-ghost" onClick={() => setHistory(false)}>
              关闭
            </button>
          }
        >
          {plan.history && plan.history.length ? (
            <div className="stack" style={{ gap: 8 }}>
              {plan.history.map((h, i) => (
                <div className="fact" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 4 }} key={i}>
                  <b style={{ fontSize: 12.5 }}>
                    v{h.from} → v{h.to} · {fmtDate(h.at)}
                  </b>
                  <div className="muted" style={{ lineHeight: 1.7 }}>
                    {h.items.join('；')}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="muted">还没有调整记录。当前为第 1 版。</p>
          )}
        </Modal>
      )}
    </div>
  )
}

function AdjustPanel({
  goalId,
  onClose,
  onApplied,
}: {
  goalId: number
  onClose: () => void
  onApplied: () => void
}) {
  const [items, setItems] = useState<Suggestion[] | null>(null)
  const [picked, setPicked] = useState<string[]>([])
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api
      .suggestions(goalId)
      .then((res) => {
        setItems(res.items)
        setNote(res.note)
        setPicked(res.items.filter((i) => i.key !== 'none').map((i) => i.key))
      })
      .catch(() => {
        toast('获取调整建议失败')
        onClose()
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goalId])

  const apply = async () => {
    if (!picked.length) {
      toast('没有选择任何调整')
      onClose()
      return
    }
    setBusy(true)
    try {
      await api.adjust(goalId, picked)
      onApplied()
    } catch (e) {
      toast(e instanceof ApiError ? e.message : '调整失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title="AI 计划调整"
      subtitle="只调整未完成部分，已完成的任务和成果会保留"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>
            取消
          </button>
          <button className="btn btn-primary" onClick={apply} disabled={busy || !items}>
            <Icon name="check" />
            {busy ? '应用中…' : '应用所选调整'}
          </button>
        </>
      }
    >
      {!items && <Loading text="正在分析你的进度…" />}
      {items && (
        <>
          <div className="stack" style={{ gap: 9 }}>
            {items.map((a) => {
              const on = picked.includes(a.key)
              return (
                <label
                  className="fact"
                  key={a.key}
                  style={{
                    alignItems: 'flex-start',
                    cursor: a.key === 'none' ? 'default' : 'pointer',
                    background: on ? 'var(--violet-soft)' : 'var(--bg-2)',
                    transition: '.15s',
                  }}
                >
                  <input
                    type="checkbox"
                    style={{ marginTop: 4, accentColor: '#6C4CF1' }}
                    disabled={a.key === 'none'}
                    checked={on}
                    onChange={(e) =>
                      setPicked((prev) => (e.target.checked ? [...prev, a.key] : prev.filter((k) => k !== a.key)))
                    }
                  />
                  <div className="ft">
                    <b style={{ fontSize: 12.8 }}>{a.title}</b>
                    <div className="muted" style={{ marginTop: 3, lineHeight: 1.65 }}>
                      {a.detail}
                    </div>
                  </div>
                </label>
              )
            })}
          </div>
          <p className="muted" style={{ fontSize: 11, marginTop: 14 }}>
            {note}
          </p>
        </>
      )}
    </Modal>
  )
}
