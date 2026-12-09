import { useEffect, useState } from 'react'
import type { PageProps } from '../App'
import Icon from '../components/Icon'
import { Empty, fmtDate, Loading, diffDays, todayISO } from '../components/ui'
import { api } from '../lib/api'
import type { AnalysisData, Plan } from '../lib/types'

const greet = () => {
  const h = new Date().getHours()
  if (h < 6) return '夜深了'
  if (h < 12) return '早上好'
  if (h < 18) return '下午好'
  return '晚上好'
}

export default function Home({ me, goals, activeId, go }: PageProps) {
  const [plan, setPlan] = useState<Plan | null>(null)
  const [data, setData] = useState<AnalysisData | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let alive = true
    if (!activeId) {
      setLoading(false)
      return
    }
    setLoading(true)
    Promise.all([api.plan(activeId).catch(() => null), api.analysis(activeId).catch(() => null)]).then(([p, a]) => {
      if (!alive) return
      setPlan(p)
      setData(a)
      setLoading(false)
    })
    return () => {
      alive = false
    }
  }, [activeId])

  const goal = goals.find((g) => g.id === activeId) ?? null
  const today = todayISO()

  if (!goal) {
    return (
      <div className="wrap">
        <div className="page-head">
          <div>
            <h1>你好，{me.name} 👋</h1>
            <div className="sub">{fmtDate(today)} · 先定一个想达成的目标吧</div>
          </div>
        </div>
        <Empty
          icon="target"
          title="还没有成长目标"
          desc="用一句话说清你想达成什么，我来算可行性、拆路线。"
          action={
            <button className="btn btn-primary" onClick={() => go('goals')}>
              <Icon name="plus" />
              创建第一个目标
            </button>
          }
        />
      </div>
    )
  }

  if (loading) return <Loading />

  const tasks = plan ? plan.milestones.flatMap((m) => m.tasks.map((t) => ({ t, m }))) : []
  const pending = tasks
    .filter((x) => x.t.status !== 'done')
    .sort((a, b) => (a.t.due || '').localeCompare(b.t.due || ''))
  const nextTask = pending[0]
  const currentMs = plan?.milestones.find((m) => m.tasks.some((t) => t.status !== 'done')) ?? plan?.milestones[0]
  const msDone = currentMs ? currentMs.tasks.filter((t) => t.status === 'done').length : 0
  const msPct = currentMs ? Math.round((msDone / Math.max(1, currentMs.tasks.length)) * 100) : 0
  const s = data?.summary
  const left = diffDays(today, goal.deadline)
  const unconfirmed = me.profile.facts.filter((f) => !f.confirmed).length
  const overdue = pending.filter((x) => x.t.due && x.t.due < today).length

  return (
    <div className="wrap">
      <div className="page-head">
        <div>
          <h1>
            {greet()}，{me.name} 👋
          </h1>
          <div className="sub">
            今天是 {fmtDate(today)}，距离目标还有 {left} 天
            {s ? ` · 已完成 ${s.pct}%` : ''}
          </div>
        </div>
      </div>

      <div className="ask-box">
        <div className="row">
          <input
            placeholder="问点什么，比如：这周我该先做哪一项？"
            onKeyDown={(e) => {
              if (e.key === 'Enter') go('board')
            }}
          />
          <button className="go" onClick={() => go('board')} aria-label="开始">
            <Icon name="arrow" />
          </button>
        </div>
        <div className="pill-row">
          <button className="pill" onClick={() => go('board')}>
            <span className="emo">✅</span>今天做什么
          </button>
          <button className="pill" onClick={() => go('roadmap')}>
            <span className="emo">🗺️</span>看成长路线
          </button>
          <button className="pill" onClick={() => go('analysis')}>
            <span className="emo">📈</span>看看我的进步
          </button>
          <button className="pill" onClick={() => go('goals')}>
            <span className="emo">🎯</span>换个目标
          </button>
        </div>
      </div>

      <div className="section-head">
        <h2>继续推进</h2>
        <button className="more" onClick={() => go('roadmap')}>
          全部阶段 <Icon name="arrow" />
        </button>
      </div>

      <div className="grid g3">
        <div className="tile tile-violet" onClick={() => go('roadmap')} style={{ cursor: 'pointer' }}>
          <span className="tile-emoji">🚀</span>
          <div className="tile-title">{currentMs ? currentMs.title : '全部阶段已完成'}</div>
          <div className="tile-sub">
            第 {plan ? plan.milestones.indexOf(currentMs!) + 1 : 1} 阶段 · {msDone}/{currentMs?.tasks.length ?? 0} 项完成
          </div>
          <div className="pbar">
            <i style={{ width: `${msPct}%` }} />
          </div>
        </div>

        <div className="tile tile-amber" onClick={() => go('board')} style={{ cursor: 'pointer' }}>
          <span className="tile-emoji">⏰</span>
          <div className="tile-title">{nextTask ? nextTask.t.title : '今天的任务都完成了'}</div>
          <div className="tile-sub">
            {nextTask
              ? `${overdue ? '已过期 · ' : ''}预计 ${nextTask.t.est_hours} 小时 · 截止 ${fmtDate(nextTask.t.due)}`
              : '给自己放个假，或者推进下一个目标'}
          </div>
          <div className="pbar amber">
            <i style={{ width: `${s ? s.pct : 0}%` }} />
          </div>
        </div>

        <div className="tile tile-mint" onClick={() => go('analysis')} style={{ cursor: 'pointer' }}>
          <span className="tile-emoji">🏆</span>
          <div className="tile-title">
            {s?.avg_score ? `成果平均 ${s.avg_score} 分` : '还没有成果评价'}
          </div>
          <div className="tile-sub">
            {s?.evaluated ? `已提交 ${s.evaluated} 次 · 累计 ${s.hours} 小时` : '完成任务并提交成果，我来逐条评'}
          </div>
          <div className="pbar mint">
            <i style={{ width: `${s?.avg_score ?? 0}%` }} />
          </div>
        </div>
      </div>

      <div className="section-head">
        <h2>你的 AI 搭档</h2>
      </div>

      <div className="grid g2">
        <div className="card" style={{ padding: 18, display: 'flex', gap: 14, alignItems: 'flex-start' }}>
          <div
            style={{
              width: 52,
              height: 52,
              borderRadius: 16,
              background: 'var(--blue-soft)',
              display: 'grid',
              placeItems: 'center',
              fontSize: 26,
              flex: 'none',
            }}
          >
            🧭
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13.5, fontWeight: 700, marginBottom: 3 }}>成长规划师</div>
            <div className="muted" style={{ fontSize: 11.5, lineHeight: 1.6 }}>
              把大目标拆成阶段和任务，每项都写清完成标准。计划不合适时会重新排。
            </div>
            <button className="btn btn-sm btn-soft" style={{ marginTop: 10 }} onClick={() => go('roadmap')}>
              看它排的路线
            </button>
          </div>
        </div>

        <div className="card" style={{ padding: 18, display: 'flex', gap: 14, alignItems: 'flex-start' }}>
          <div
            style={{
              width: 52,
              height: 52,
              borderRadius: 16,
              background: 'var(--pink-soft)',
              display: 'grid',
              placeItems: 'center',
              fontSize: 26,
              flex: 'none',
            }}
          >
            🔍
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13.5, fontWeight: 700, marginBottom: 3 }}>成果评阅官</div>
            <div className="muted" style={{ fontSize: 11.5, lineHeight: 1.6 }}>
              你提交成果后，它按完成标准逐条判定，告诉你差在哪、下一步补什么。
            </div>
            <button className="btn btn-sm btn-soft" style={{ marginTop: 10 }} onClick={() => go('board')}>
              去提交成果
            </button>
          </div>
        </div>
      </div>

      <div className="section-head">
        <h2>我的进度</h2>
        <button className="more" onClick={() => go('analysis')}>
          详细分析 <Icon name="arrow" />
        </button>
      </div>

      <div className="grid g2" style={{ alignItems: 'start' }}>
        <div className="card card-pad">
          <div className="card-head">
            <h3>接下来要做</h3>
            <span className="hint">{pending.length} 项待办</span>
          </div>
          {pending.length ? (
            pending.slice(0, 4).map(({ t, m }) => (
              <div className="trow" key={t.id} onClick={() => go('board')}>
                <div className="box">
                  <Icon name="check" />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="tt">{t.title}</div>
                  <div className="tm">
                    <span>{m.title}</span>
                    <span>·</span>
                    <span>{t.est_hours}h</span>
                    {t.due && t.due < today && (
                      <span className="tag danger" style={{ padding: '1px 7px' }}>
                        已过期
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ))
          ) : (
            <p className="muted">所有任务都完成了 🎉 可以开始下一个目标。</p>
          )}
        </div>

        <div className="stack">
          <div className="card card-pad">
            <div className="card-head">
              <h3>最近成果</h3>
              <span className="hint">AI 评阅</span>
            </div>
            {(() => {
              const last = [...tasks]
                .filter((x) => x.t.evaluation)
                .sort((a, b) => (b.t.evaluation!.at || '').localeCompare(a.t.evaluation!.at || ''))[0]
              if (!last) return <p className="muted">还没有提交成果。完成任务后提交，我会逐条比对。</p>
              return (
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, marginBottom: 8 }}>
                    <b style={{ fontSize: 13 }}>{last.t.title}</b>
                    <span className="tag ok">{last.t.evaluation!.score} 分</span>
                  </div>
                  <p className="muted" style={{ lineHeight: 1.7 }}>
                    {last.t.evaluation!.advice[0]}
                  </p>
                  <div className="muted" style={{ marginTop: 8, fontSize: 11 }}>
                    {fmtDate(last.t.evaluation!.at)} · {last.t.submission?.file_name || '文字说明'}
                  </div>
                </div>
              )
            })()}
          </div>

          {unconfirmed > 0 && (
            <div className="card card-pad" style={{ background: 'var(--amber-soft)', borderColor: 'transparent' }}>
              <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                <span style={{ fontSize: 18 }}>💡</span>
                <div style={{ flex: 1, fontSize: 12.3, color: '#8A5A0A', lineHeight: 1.65 }}>
                  有 {unconfirmed} 条画像是我推断的，还没经你确认。确认后才参与排计划。
                  <button className="btn btn-sm btn-ghost" style={{ marginLeft: 8 }} onClick={() => go('profile')}>
                    去确认
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
