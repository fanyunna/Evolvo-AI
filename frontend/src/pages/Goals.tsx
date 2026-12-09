import { useState } from 'react'
import type { PageProps } from '../App'
import Icon from '../components/Icon'
import { Empty, Modal, fmtDate, toast } from '../components/ui'
import { api, ApiError } from '../lib/api'
import type { Goal } from '../lib/types'

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00`)
  d.setDate(d.getDate() + n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const todayISO = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const EMOJIS = ['🎯', '🚀', '📚', '💡', '🧩', '🌱']

export default function GoalsPage({ goals, activeId, setActiveId, reload, go }: PageProps) {
  const [creating, setCreating] = useState(false)
  const [analyzing, setAnalyzing] = useState<Goal | null>(null)

  const generate = async (g: Goal) => {
    try {
      await api.generatePlan(g.id)
      await reload()
      setAnalyzing(null)
      toast('路线已生成')
      go('roadmap')
    } catch (e) {
      toast(e instanceof ApiError ? e.message : '生成失败')
    }
  }

  return (
    <div className="wrap">
      <div className="page-head">
        <div>
          <h1>我的目标 🎯</h1>
          <div className="sub">目标先经过 AI 可行性分析，再由你确认是否生成正式路线</div>
        </div>
        <button className="btn btn-primary" onClick={() => setCreating(true)}>
          <Icon name="plus" />
          新建目标
        </button>
      </div>

      {goals.length === 0 && (
        <Empty
          icon="target"
          title="还没有目标"
          desc="用一个具体、带期限的目标开始。"
          action={
            <button className="btn btn-primary" onClick={() => setCreating(true)}>
              创建目标
            </button>
          }
        />
      )}

      <div className="stack" style={{ gap: 14 }}>
        {goals.map((g, gi) => {
          const on = g.id === activeId
          const fe = g.feasibility
          const tone = fe >= 70 ? 'var(--mint)' : fe >= 45 ? 'var(--amber)' : 'var(--coral)'
          return (
            <div className={`goal-card${on ? ' on' : ''}`} key={g.id}>
              <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start' }}>
                <div
                  style={{
                    width: 46,
                    height: 46,
                    borderRadius: 16,
                    flex: 'none',
                    display: 'grid',
                    placeItems: 'center',
                    fontSize: 22,
                    background: on ? 'var(--violet-soft)' : 'var(--bg-2)',
                  }}
                >
                  {EMOJIS[gi % EMOJIS.length]}
                </div>

                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', gap: 7, alignItems: 'center', marginBottom: 7, flexWrap: 'wrap' }}>
                    {on && <span className="tag primary">当前主目标</span>}
                    <span className="tag plain">截止 {fmtDate(g.deadline)}</span>
                    <span className="tag" style={{ background: 'var(--bg-2)', color: tone }}>
                      ● 可行性 {fe}%
                    </span>
                  </div>
                  <b style={{ fontSize: 15, letterSpacing: '-.015em', lineHeight: 1.5 }}>{g.title}</b>
                  {g.detail && (
                    <p className="muted" style={{ marginTop: 6, lineHeight: 1.7 }}>
                      {g.detail}
                    </p>
                  )}
                  <div style={{ display: 'flex', gap: 16, marginTop: 12, flexWrap: 'wrap', fontSize: 11.5 }}>
                    {g.plan ? (
                      <>
                        <span className="muted">
                          <b style={{ color: 'var(--ink)' }}>{g.plan.milestone_count}</b> 个阶段
                        </span>
                        <span className="muted">
                          <b style={{ color: 'var(--ink)' }}>{g.plan.task_count}</b> 项任务
                        </span>
                        <span className="muted">
                          已完成 <b style={{ color: 'var(--mint)' }}>{g.plan.done_count}</b> 项
                        </span>
                        <span className="muted">计划版本 v{g.plan.version}</span>
                      </>
                    ) : (
                      <span className="muted">尚未生成成长路线</span>
                    )}
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 7, flex: 'none' }}>
                  {g.plan ? (
                    <>
                      <button
                        className="btn btn-sm btn-ghost"
                        onClick={() => {
                          setActiveId(g.id)
                          go('roadmap')
                        }}
                      >
                        查看路线
                      </button>
                      <button
                        className="btn btn-sm btn-ghost"
                        title="导出为日历文件，可导入系统日历"
                        onClick={async () => {
                          try {
                            await api.downloadCalendar(g.id)
                            toast('日历已导出')
                          } catch {
                            toast('导出失败')
                          }
                        }}
                      >
                        📅 导出日历
                      </button>
                    </>
                  ) : (
                    <button className="btn btn-sm btn-primary" onClick={() => setAnalyzing(g)}>
                      <Icon name="sparkle" />
                      查看分析
                    </button>
                  )}
                  {!on && (
                    <button
                      className="btn btn-sm btn-ghost"
                      onClick={async () => {
                        setActiveId(g.id)
                        toast('已切换主目标')
                      }}
                    >
                      设为主目标
                    </button>
                  )}
                </div>
              </div>

              {on && g.analysis?.gaps?.length > 0 && (
                <>
                  <div className="divider" />
                  <div className="grid g2" style={{ gap: 16 }}>
                    <div
                      style={{
                        background: 'var(--violet-soft)',
                        borderRadius: 16,
                        padding: '13px 15px',
                      }}
                    >
                      <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--violet)', marginBottom: 7 }}>
                        🔍 AI 目标分析
                      </div>
                      <div className="stack" style={{ gap: 6, fontSize: 12.3, color: 'var(--ink-2)' }}>
                        {g.analysis.gaps.map((t) => (
                          <div style={{ display: 'flex', gap: 7, lineHeight: 1.65 }} key={t}>
                            <span style={{ color: 'var(--violet)' }}>·</span>
                            <span>{t}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                    <div
                      style={{
                        background: 'var(--mint-soft)',
                        borderRadius: 16,
                        padding: '13px 15px',
                      }}
                    >
                      <div style={{ fontSize: 11.5, fontWeight: 700, color: '#12856A', marginBottom: 7 }}>
                        ✅ 优化建议
                      </div>
                      <div className="stack" style={{ gap: 6, fontSize: 12.3, color: 'var(--ink-2)' }}>
                        {g.analysis.suggestions.map((t) => (
                          <div style={{ display: 'flex', gap: 7, lineHeight: 1.65 }} key={t}>
                            <span style={{ color: 'var(--mint)' }}>✓</span>
                            <span>{t}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          )
        })}
      </div>

      <div
        className="card card-pad"
        style={{ marginTop: 16, background: 'var(--amber-soft)', borderColor: 'transparent', padding: '15px 18px' }}
      >
        <div style={{ display: 'flex', gap: 10, fontSize: 12.3, color: '#8A5A0A', lineHeight: 1.75 }}>
          <span style={{ flex: 'none', fontSize: 15 }}>📌</span>
          <div>
            <b>产品规则：</b>AI 生成的目标分析与路线都只是草稿。必须由你确认后，才会写入正式计划；
            已完成的里程碑不会因为重新规划而被删除。
          </div>
        </div>
      </div>

      {creating && (
        <NewGoal
          onClose={() => setCreating(false)}
          onCreated={async (g) => {
            await reload()
            setCreating(false)
            setAnalyzing(g)
          }}
        />
      )}

      {analyzing && (
        <Modal
          title="AI 目标分析"
          subtitle="确认后才会生成正式计划"
          onClose={() => setAnalyzing(null)}
          footer={
            <>
              <button className="btn btn-ghost" onClick={() => setAnalyzing(null)}>
                再改改
              </button>
              <button className="btn btn-primary" onClick={() => generate(analyzing)}>
                <Icon name="check" />
                确认并生成成长路线
              </button>
            </>
          }
        >
          <div className="score-box">
            <div className="score-num">
              {analyzing.analysis.feasibility}
              <small>%</small>
            </div>
            <div style={{ flex: 1, fontSize: 12.4, color: 'var(--ink-2)', lineHeight: 1.7 }}>
              <b style={{ color: 'var(--ink)' }}>可行性评估</b>
              <br />
              剩余 {analyzing.analysis.days} 天 · 可投入约 {analyzing.analysis.capacity} 小时 / 预计需要{' '}
              {analyzing.analysis.need} 小时
            </div>
          </div>

          <div style={{ fontSize: 12.5, fontWeight: 700, margin: '14px 0 7px' }}>关键判断</div>
          <div className="stack" style={{ gap: 6, fontSize: 12.5, color: 'var(--ink-2)' }}>
            {analyzing.analysis.gaps.map((t) => (
              <div style={{ display: 'flex', gap: 7, lineHeight: 1.65 }} key={t}>
                <span style={{ color: 'var(--violet)' }}>·</span>
                <span>{t}</span>
              </div>
            ))}
          </div>

          <div style={{ fontSize: 12.5, fontWeight: 700, margin: '16px 0 7px' }}>优化建议</div>
          <div className="stack" style={{ gap: 6, fontSize: 12.5, color: 'var(--ink-2)' }}>
            {analyzing.analysis.suggestions.map((t) => (
              <div style={{ display: 'flex', gap: 7, lineHeight: 1.65 }} key={t}>
                <span style={{ color: 'var(--mint)' }}>✓</span>
                <span>{t}</span>
              </div>
            ))}
          </div>

          <p className="muted" style={{ fontSize: 11, marginTop: 14 }}>
            {analyzing.analysis.note}
          </p>
        </Modal>
      )}
    </div>
  )
}

function NewGoal({ onClose, onCreated }: { onClose: () => void; onCreated: (g: Goal) => void }) {
  const [title, setTitle] = useState('')
  const [detail, setDetail] = useState('')
  const [deadline, setDeadline] = useState(addDays(todayISO(), 56))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    setError('')
    if (title.trim().length < 4) {
      setError('目标描述太短了，至少写 4 个字')
      return
    }
    setBusy(true)
    try {
      const g = await api.createGoal(title.trim(), detail.trim(), deadline)
      onCreated(g)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '创建失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title="新建成长目标"
      subtitle="先用一句话描述，再让 AI 判断可行性"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>
            取消
          </button>
          <button className="btn btn-primary" onClick={submit} disabled={busy}>
            <Icon name="sparkle" />
            {busy ? '分析中…' : 'AI 分析目标'}
          </button>
        </>
      }
    >
      {error && <div className="auth-error">{error}</div>}
      <div className="field">
        <label>目标描述</label>
        <textarea
          className="textarea"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="例如：两个月内掌握 AI 应用开发，并完成一个可展示的个人项目"
          maxLength={200}
        />
      </div>
      <div className="field">
        <label>
          补充说明 <span className="tip">选填，越具体分析越准</span>
        </label>
        <textarea
          className="textarea"
          style={{ minHeight: 64 }}
          value={detail}
          onChange={(e) => setDetail(e.target.value)}
          placeholder="例如：每周 10 小时，基础有 Python，希望最后能部署上线"
        />
      </div>
      <div className="field">
        <label>期望完成时间</label>
        <input className="input" type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
      </div>
      <p className="muted" style={{ fontSize: 11.5 }}>
        演示模式：结论由后端规则引擎生成，接入大模型 API 后可替换为真实推理。
      </p>
    </Modal>
  )
}
