import TodayLearning from './TodayLearning'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { PageProps } from '../App'
import Icon from '../components/Icon'
import { toast, todayISO } from '../components/ui'
import { api, ApiError } from '../lib/api'
import type { TodayData, TodayTask } from '../lib/types'

const WEEKDAY = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

function dueText(due: string, overdue: boolean, dueToday: boolean) {
  if (overdue) {
    const days = Math.round((new Date(`${todayISO()}T00:00:00`).getTime() - new Date(`${due}T00:00:00`).getTime()) / 86400000)
    return { text: `逾期 ${days} 天`, cls: 'over' }
  }
  if (dueToday) return { text: '今天截止', cls: 'warn' }
  const days = Math.round((new Date(`${due}T00:00:00`).getTime() - new Date(`${todayISO()}T00:00:00`).getTime()) / 86400000)
  return { text: `${days} 天后`, cls: '' }
}

export default function TodayPage({ me, go }: PageProps) {
  const [data, setData] = useState<TodayData | null>(null)
  const [busy, setBusy] = useState<number | null>(null)

  const load = useCallback(async () => {
    try {
      setData(await api.today())
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) toast('登录已过期，请重新登录')
      setData(null)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const complete = async (item: TodayTask) => {
    setBusy(item.id)
    try {
      if (item.kind === 'homework') {
        const res = await api.updateHomework(item.id, { status: 'done' })
        if (res.points_earned) toast(`作业完成 +${res.points_earned} 积分`)
      } else {
        await api.patchTask(item.id, { goal_id: item.goal_id, status: 'done' })
        toast('任务已完成')
      }
      await load()
    } catch (e) {
      toast(e instanceof ApiError ? e.detail : '操作失败，请重试')
    } finally {
      setBusy(null)
    }
  }

  const now = new Date()
  const dateLabel = `${now.getFullYear()} 年 ${now.getMonth() + 1} 月 ${now.getDate()} 日 · ${WEEKDAY[now.getDay()]}`

  // 合并所有待办：逾期在前，今天其次，其余按日期
  const all = useMemo(() => {
    const rows = [...(data?.tasks ?? []), ...(data?.homeworks ?? [])]
    return rows.sort((a, b) => {
      if (a.overdue !== b.overdue) return a.overdue ? -1 : 1
      if (a.due_today !== b.due_today) return a.due_today ? -1 : 1
      return a.due.localeCompare(b.due)
    })
  }, [data])

  const overdue = all.filter((x) => x.overdue)
  const dueToday = all.filter((x) => x.due_today && !x.overdue)
  const soon = all.filter((x) => !x.overdue && !x.due_today)
  const c = data?.counts

  const row = (item: TodayTask) => {
    const due = dueText(item.due, item.overdue, item.due_today)
    return (
      <div className={`td-row${item.overdue ? ' over' : ''}`} key={`${item.kind}-${item.id}`}>
        <button
          className="td-check" disabled={busy !== null}
          title="标记完成" onClick={() => complete(item)}
        >
          {busy === item.id && <span className="td-spin" />}
        </button>
        <div className="td-main">
          <div className="td-title">{item.title}</div>
          <div className="td-meta">
            <span className={`td-kind ${item.kind}`}>{item.kind === 'homework' ? '作业' : '任务'}</span>
            {item.kind === 'homework' ? (
              <span>{item.course}</span>
            ) : (
              <span>{item.goal_title}{item.milestone ? ` · ${item.milestone}` : ''}</span>
            )}
            {item.kind === 'homework' && item.priority === 'high' && <span className="td-pri">高优先</span>}
            {item.kind === 'task' && item.status === 'doing' && <span className="tag primary">进行中</span>}
          </div>
          {item.reason && <div className="td-reason"><Icon name="sparkle" /> 排期理由：{item.reason}</div>}
        </div>
        <div className={`td-due ${due.cls}`}>
          <Icon name="clock" /> {due.text}
        </div>
        <button className="icon-btn" title="查看" onClick={() => go(item.kind === 'homework' ? 'homeworks' : 'board')}>
          <Icon name="arrow" />
        </button>
      </div>
    )
  }

  return (
    <div className="wrap">< TodayLearning open={() => go('courses')} />
      <div className="page-head">
        <div>
          <h1>今天 {greet()}，{me.name}</h1>
          <div className="sub">{dateLabel} · 这是你今天要处理的全部事项</div>
        </div>
        <button className="btn btn-primary" onClick={() => go('focus')}>
          <Icon name="clock" />
          开始专注
        </button>
      </div>

      <div className="td-hero">
        <div className="td-hero-main">
          <div className="td-hero-k">今日待办</div>
          <div className="td-hero-n">{all.length}<small> 项</small></div>
          <div className="td-hero-sub">
            {overdue.length > 0 ? `先清掉 ${overdue.length} 项逾期的` : all.length ? '按截止顺序做，一次一件' : '今天没有待办，享受一下'}
          </div>
        </div>
        <div className="td-hero-side">
          <div><b>{dueToday.length}</b><span>今天截止</span></div>
          <div><b>{c?.hw_overdue ?? 0}</b><span>逾期作业</span></div>
          <div><b>{data?.focus.count ?? 0}</b><span>今日番茄</span></div>
          <div><b>{data?.focus.minutes ?? 0}</b><span>专注分钟</span></div>
        </div>
      </div>

      {data?.load && (
        <section className="td-load">
          <div className="td-load-head">
            <b>近 7 天学习负荷</b>
            <span className={`td-load-level ${data.load.level}`}>
              {data.load.level === 'high' ? '偏高' : data.load.level === 'medium' ? '适中' : '轻松'}
            </span>
          </div>
          <div className="td-load-bars">
            {data.load.daily.map((d) => {
              const max = Math.max(1, ...data.load.daily.map((x) => x.count))
              return (
                <div className="td-load-bar" key={d.date} title={`${d.date} · ${d.count} 次行动`}>
                  <span style={{ height: `${Math.max(6, (d.count / max) * 100)}%` }} />
                </div>
              )
            })}
          </div>
          <div className="td-load-tip"><Icon name="sparkle" /> {data.load.tip}</div>
        </section>
      )}

      {overdue.length > 0 && (
        <section className="td-section">
          <div className="td-section-head"><h2>先处理逾期</h2><span className="tag danger">{overdue.length} 项</span></div>
          <div className="td-list">{overdue.map(row)}</div>
        </section>
      )}

      <section className="td-section">
        <div className="td-section-head"><h2>今天截止</h2><span className="tag warn">{dueToday.length} 项</span></div>
        {dueToday.length ? <div className="td-list">{dueToday.map(row)}</div> : (
          <div className="td-empty-line">今天没有到期的事项。</div>
        )}
      </section>

      <section className="td-section">
        <div className="td-section-head">
          <h2>未来 7 天</h2>
          <span className="tag plain">{soon.length} 项</span>
        </div>
        {soon.length ? <div className="td-list">{soon.map(row)}</div> : (
          <div className="td-empty-line">接下来一周暂时没有到期任务。</div>
        )}
      </section>

      <div className="td-quick">
        <button onClick={() => go('board')}><Icon name="board" /><span>任务工作台</span></button>
        <button onClick={() => go('homeworks')}><Icon name="file" /><span>作业分类</span></button>
        <button onClick={() => go('vocab')}><Icon name="layers" /><span>词书复习</span></button>
        <button onClick={() => go('analysis')}><Icon name="chart" /><span>成长分析</span></button>
      </div>
    </div>
  )
}

function greet() {
  const h = new Date().getHours()
  if (h < 6) return '夜深了'
  if (h < 12) return '早上好'
  if (h < 18) return '下午好'
  return '晚上好'
}


