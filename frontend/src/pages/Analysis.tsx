import { useEffect, useState } from 'react'
import type { PageProps } from '../App'
import Icon from '../components/Icon'
import { Donut, Empty, Loading, Modal, Radar, donutColor, fmtDate, toast, todayISO } from '../components/ui'
import { api } from '../lib/api'
import type { AnalysisData } from '../lib/types'

export default function AnalysisPage({ goals, activeId, go }: PageProps) {
  const [data, setData] = useState<AnalysisData | null>(null)
  const [loading, setLoading] = useState(true)
  const [report, setReport] = useState<string | null>(null)

  useEffect(() => {
    if (!activeId) {
      setLoading(false)
      return
    }
    setLoading(true)
    api
      .analysis(activeId)
      .then(setData)
      .catch(() => setData(null))
      .finally(() => setLoading(false))
  }, [activeId])

  const goal = goals.find((g) => g.id === activeId) ?? null

  if (loading) return <Loading />
  if (!goal || !data) {
    return (
      <div className="wrap">
        <Empty
          icon="chart"
          title="还没有数据"
          desc="创建目标并推进任务后，这里会显示成长曲线。"
          action={
            <button className="btn btn-primary" onClick={() => go('goals')}>
              去创建
            </button>
          }
        />
      </div>
    )
  }

  const s = data.summary
  const badges = data.badges ?? []
  const heatmap = data.heatmap ?? []

  const buildReport = () => {
    const lines = [
      '阶段成长报告',
      `目标：${data.goal.title}`,
      `生成时间：${fmtDate(todayISO())}（由后端数据自动汇总）`,
      '',
      '一、总体进度',
      `已完成 ${s.done} / ${s.total} 项任务，完成率 ${s.pct}%。累计投入约 ${s.hours} 小时，成果平均评价 ${s.avg_score || 0} 分。`,
      `连续行动 ${data.streak} 天，成长积分 ${data.points}，通关阶段 ${data.stages_cleared} 个。`,
      '',
      '二、阶段情况',
      ...data.milestones.map((m) => `· ${m.title}：${m.done}/${m.total} 项完成`),
      '',
      '三、能力表现',
      ...data.abilities.map((a) => `· ${a.k}：${a.v}`),
      '',
      '四、结论与下一步',
      data.insight,
      s.overdue ? `当前有 ${s.overdue} 项任务过期，建议先处理积压再开新任务。` : '当前没有过期任务，节奏正常。',
      s.pct >= 60
        ? '建议把已有成果串联成一个完整作品，而不是继续增加任务数量。'
        : '建议先把当前阶段收尾，用一次完整成果建立正反馈。',
    ]
    setReport(lines.join('\n'))
  }

  return (
    <div className="wrap" style={{ maxWidth: 940 }}>
      <div className="page-head">
        <div>
          <h1>成长分析</h1>
          <div className="sub">基于你的任务、成果与评价自动汇总</div>
        </div>
        <button className="btn btn-ghost" onClick={buildReport}>
          <Icon name="file" />
          生成阶段报告
        </button>
      </div>

      <div className="grid g3" style={{ marginBottom: 14 }}>
        <div className="stat-tile" style={{ background: 'var(--violet-soft)' }}>
          <div className="k" style={{ color: 'var(--violet)' }}>
            目标完成率
          </div>
          <div className="v" style={{ color: 'var(--violet)' }}>
            {s.pct}
            <small>%</small>
          </div>
          <div className="s" style={{ color: 'var(--violet)' }}>
            {s.done}/{s.total} 项任务
          </div>
        </div>
        <div className="stat-tile" style={{ background: 'var(--blue-soft)' }}>
          <div className="k" style={{ color: '#1B7FC4' }}>
            累计投入
          </div>
          <div className="v" style={{ color: '#1B7FC4' }}>
            {s.hours}
            <small>小时</small>
          </div>
          <div className="s" style={{ color: '#1B7FC4' }}>
            按已完成任务估算
          </div>
        </div>
        <div className="stat-tile" style={{ background: 'var(--mint-soft)' }}>
          <div className="k" style={{ color: '#12856A' }}>
            成果平均评价
          </div>
          <div className="v" style={{ color: '#12856A' }}>
            {s.avg_score || '—'}
            <small>{s.avg_score ? '/ 100' : ''}</small>
          </div>
          <div className="s" style={{ color: '#12856A' }}>
            {s.evaluated} 次 AI 评价
          </div>
        </div>
      </div>

      {/* 游戏化成长状态 */}
      <div className="card card-pad" style={{ marginBottom: 14 }}>
        <div className="card-head">
          <h3>成长状态</h3>
          <span className="hint">每天推进一点就会累加</span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '215px 1fr', gap: 22, alignItems: 'start' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div
              style={{
                background: 'var(--amber-soft)',
                borderRadius: 18,
                padding: '16px 18px',
                display: 'flex',
                alignItems: 'center',
                gap: 14,
              }}
            >
              <span className="streak-mark" aria-hidden="true">DAY</span>
              <div>
                <div className="streak-num">
                  <b style={{ color: '#9A6410' }}>{data.streak}</b>
                  <span style={{ fontSize: 12, color: '#9A6410' }}>天</span>
                </div>
                <div style={{ fontSize: 10.5, color: '#B08430' }}>连续行动</div>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <div style={{ flex: 1, background: 'var(--violet-soft)', borderRadius: 16, padding: '12px 14px' }}>
                <div style={{ fontSize: 10.5, color: 'var(--violet)' }}>成长积分</div>
                <div style={{ fontSize: 21, fontWeight: 700, color: 'var(--violet)', letterSpacing: '-.04em', lineHeight: 1.2 }}>
                  {data.points}
                </div>
              </div>
              <div style={{ flex: 1, background: 'var(--mint-soft)', borderRadius: 16, padding: '12px 14px' }}>
                <div style={{ fontSize: 10.5, color: '#12856A' }}>通关阶段</div>
                <div style={{ fontSize: 21, fontWeight: 700, color: '#12856A', letterSpacing: '-.04em', lineHeight: 1.2 }}>
                  {data.stages_cleared}
                </div>
              </div>
            </div>
          </div>

          <div>
            <div className="ach-head">
              <div className="rail-title">成就墙</div>
              <span className="tag primary">{badges.filter((b) => b.got).length}/{badges.length} 已解锁</span>
            </div>
            <div className="ach-grid">
              {badges.map((b) => (
                <div className={`ach-badge${b.got ? ' got' : ''}`} key={b.key} title={b.condition || b.name}>
                  <span className="ach-glyph" aria-hidden="true">{b.name.slice(0, 1)}</span>
                  <b>{b.name}</b>
                  <small>{b.got ? '已解锁' : (b.condition || '未解锁')}</small>
                </div>
              ))}
            </div>
            <div className="rail-title" style={{ margin: '16px 0 8px' }}>
              最近 12 周活跃
            </div>
            <Heatmap cells={heatmap} />
          </div>
        </div>
      </div>

      <div className="grid g2" style={{ alignItems: 'start', marginBottom: 14 }}>
        <div className="card card-pad">
          <div className="card-head">
            <h3>能力六维</h3>
            <span className="hint">由行为数据推算</span>
          </div>
          <div className="chart-box" style={{ justifyContent: 'center' }}>
            <Radar data={data.abilities} />
          </div>
        </div>

        <div className="stack">
          <div className="card card-pad">
            <div className="card-head">
              <h3>任务状态分布</h3>
            </div>
            <div className="chart-box">
              <Donut items={data.distribution} />
              <div className="legend">
                {data.distribution.map((d, i) => (
                  <div className="row" key={d.k}>
                    <i style={{ background: donutColor(i) }} />
                    {d.k}
                    <b>{d.v}</b>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="card card-pad">
            <div className="card-head">
              <h3>阶段推进进度</h3>
            </div>
            <div className="bars">
              {data.milestones.map((m) => {
                const p = Math.round((m.done / Math.max(1, m.total)) * 100)
                return (
                  <div className="bar-row" key={m.title}>
                    <span style={{ color: 'var(--ink-2)' }}>{m.title}</span>
                    <b style={{ fontVariantNumeric: 'tabular-nums' }}>{p}%</b>
                    <div className="bar-track">
                      <div className={`bar-fill${p === 100 ? ' ok' : ''}`} style={{ width: `${p}%` }} />
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </div>

      <div className="grid g2" style={{ alignItems: 'start' }}>
        <div className="card card-pad">
          <div className="card-head">
            <h3>成长时间轴</h3>
            <span className="hint">最近 {data.timeline.length} 条</span>
          </div>
          <div className="tl">
            {data.timeline.length === 0 && <p className="muted">还没有记录。</p>}
            {data.timeline.map((l, i) => (
              <div className={`tl-item ${l.type === 'eval' ? 'fin' : 'on'}`} key={i}>
                <div className="dot">
                  <i />
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.6 }}>{l.text}</div>
                <div className="muted" style={{ fontSize: 10.5 }}>
                  {fmtDate(l.at)}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="card card-pad">
          <div className="card-head">
            <h3>AI 洞察</h3>
            <span className="tag primary">自动生成</span>
          </div>
          <p style={{ fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.8 }}>{data.insight}</p>
          <div className="divider" />
          <div className="kv-list">
            <span className="k">目标期限</span>
            <span>{fmtDate(data.goal.deadline)}</span>
            <span className="k">计划进度</span>
            <span>
              {s.pace}%（实际 {s.pct}%）
            </span>
            <span className="k">任务总数</span>
            <span>{s.total} 项</span>
            <span className="k">计划版本</span>
            <span>v{data.plan_version}</span>
          </div>
        </div>
      </div>

      {report !== null && (
        <Modal
          title="阶段成长报告"
          subtitle="可直接复制到文档里继续修改"
          wide
          onClose={() => setReport(null)}
          footer={
            <>
              <button className="btn btn-ghost" onClick={() => setReport(null)}>
                关闭
              </button>
              <button
                className="btn btn-primary"
                onClick={() => {
                  navigator.clipboard
                    .writeText(report)
                    .then(() => {
                      setReport(null)
                      toast('已复制到剪贴板')
                    })
                    .catch(() => {})
                }}
              >
                复制报告
              </button>
            </>
          }
        >
          <textarea
            className="textarea"
            style={{ minHeight: 360, fontSize: 12.5, lineHeight: 1.8, fontFamily: 'var(--mono)' }}
            value={report}
            onChange={(e) => setReport(e.target.value)}
          />
        </Modal>
      )}
    </div>
  )
}

function Heatmap({ cells }: { cells: { date: string; count: number }[] }) {
  const weeks: { date: string; count: number }[][] = []
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))
  const level = (c: number) => (c === 0 ? '' : c === 1 ? 'l1' : c === 2 ? 'l2' : c <= 4 ? 'l3' : 'l4')
  return (
    <>
      <div className="heatmap">
        {weeks.map((w, i) => (
          <div className="wk" key={i}>
            {w.map((d) => (
              <div className={`cell ${level(d.count)}`} key={d.date} title={`${d.date} · ${d.count} 条记录`} />
            ))}
          </div>
        ))}
      </div>
      <div className="hm-legend">
        少
        <span className="cell" />
        <span className="cell l1" />
        <span className="cell l2" />
        <span className="cell l3" />
        <span className="cell l4" />
        多
      </div>
    </>
  )
}
