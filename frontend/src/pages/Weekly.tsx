import { useCallback, useEffect, useMemo, useState } from 'react'
import type { PageProps } from '../App'
import Icon from '../components/Icon'
import { toast } from '../components/ui'
import { api, ApiError } from '../lib/api'
import type { WeeklyReport } from '../lib/types'

const WD = ['日', '一', '二', '三', '四', '五', '六']

function toMarkdown(r: WeeklyReport, name: string): string {
  const s = r.stats
  const lines = [
    `# 学习周报 · ${r.week_start} ~ ${r.week_end}`,
    '',
    `> 生成于 ${r.generated_at} · ${name}`,
    '',
    '## 本周数据',
    '',
    `| 指标 | 数值 |`,
    `| --- | --- |`,
    `| 活跃天数 | ${s.active_days} 天 |`,
    `| 完成任务 | ${s.task_done} 项 |`,
    `| 提交成果 | ${s.evals} 次 |`,
    `| 专注番茄 | ${s.focus_count} 个 / ${s.focus_minutes} 分钟 |`,
    `| 完成作业 | ${s.homework_done} 项 |`,
    `| 考试出分 | ${s.exams_scored} 场 |`,
    `| 本周积分 | +${s.points} |`,
    '',
    '## 本周亮点',
    '',
    ...r.highlights.map((h) => `- ${h}`),
    '',
    '## 每日活跃',
    '',
    ...r.daily.map((d) => `- ${d.date}（周${WD[new Date(`${d.date}T00:00:00`).getDay()]}）：${d.count} 条记录`),
    '',
  ]
  return lines.join('\n')
}

export default function WeeklyPage({ me }: PageProps) {
  const [report, setReport] = useState<WeeklyReport | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try { setReport(await api.weeklyReport()) }
    catch (e) {
      if (e instanceof ApiError && e.status === 401) toast('登录已过期，请重新登录')
      setReport(null)
    } finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  const md = useMemo(() => report ? toMarkdown(report, me.name) : '', [report, me.name])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(md)
      toast('周报已复制，可以粘贴到任何地方')
    } catch {
      toast('复制失败，请用下载按钮保存')
    }
  }

  const download = () => {
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `evolve-周报-${report?.week_start ?? 'weekly'}.md`
    a.click()
    URL.revokeObjectURL(url)
    toast('周报已下载')
  }

  if (loading) return <div className="wrap"><p className="muted">正在生成本周报告…</p></div>

  if (!report) {
    return (
      <div className="wrap">
        <div className="card card-pad" style={{ textAlign: 'center', padding: '48px 20px' }}>
          <h3>暂时无法生成周报</h3>
          <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>请确认服务正常后重试。</p>
          <button className="btn btn-primary" style={{ marginTop: 16 }} onClick={load}>重试</button>
        </div>
      </div>
    )
  }

  const s = report.stats
  const maxCount = Math.max(1, ...report.daily.map((d) => d.count))

  return (
    <div className="wrap">
      <div className="page-head">
        <div>
          <h1>学习周报 📰</h1>
          <div className="sub">{report.week_start} ~ {report.week_end} · 生成于 {report.generated_at}</div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-ghost" onClick={copy}><Icon name="file" /> 复制</button>
          <button className="btn btn-primary" onClick={download}><Icon name="upload" /> 下载 Markdown</button>
        </div>
      </div>

      <div className="wr-banner">
        <div>
          <div className="wr-banner-k">本周成长积分</div>
          <div className="wr-banner-v">+{s.points}</div>
          <div className="wr-banner-sub">{s.active_days} 天有行动记录 · 共 {s.total_logs} 条轨迹</div>
        </div>
        <div className="wr-banner-badge">WEEKLY<br />REPORT</div>
      </div>

      <div className="wr-grid">
        <div className="wr-stat"><b>{s.active_days}</b><span>活跃天数</span></div>
        <div className="wr-stat"><b>{s.task_done}</b><span>完成任务</span></div>
        <div className="wr-stat"><b>{s.evals}</b><span>提交成果</span></div>
        <div className="wr-stat"><b>{s.focus_count}</b><span>专注番茄</span></div>
        <div className="wr-stat"><b>{s.focus_minutes}</b><span>专注分钟</span></div>
        <div className="wr-stat"><b>{s.homework_done}</b><span>完成作业</span></div>
        <div className="wr-stat"><b>{s.exams_scored}</b><span>考试出分</span></div>
        <div className="wr-stat"><b>{s.points}</b><span>本周积分</span></div>
      </div>

      <div className="grid g2" style={{ marginTop: 18, alignItems: 'start' }}>
        <div className="card card-pad">
          <div className="card-head"><h3>本周亮点</h3><span className="tag ok">✦ {report.highlights.length}</span></div>
          <div className="wr-highlights">
            {report.highlights.map((h, i) => (
              <div className="wr-highlight" key={i}><span>✦</span>{h}</div>
            ))}
          </div>
        </div>

        <div className="card card-pad">
          <div className="card-head"><h3>每日活跃</h3><span className="hint">条数</span></div>
          <div className="wr-chart">
            {report.daily.map((d) => (
              <div className="wr-bar-col" key={d.date} title={`${d.date} · ${d.count} 条`}>
                <div className="wr-bar" style={{ height: `${Math.max(4, d.count / maxCount * 100)}%` }} />
                <span>周{WD[new Date(`${d.date}T00:00:00`).getDay()]}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="card card-pad" style={{ marginTop: 18 }}>
        <div className="card-head"><h3>报告预览</h3><span className="hint">Markdown</span></div>
        <pre className="wr-preview">{md}</pre>
      </div>
    </div>
  )
}
