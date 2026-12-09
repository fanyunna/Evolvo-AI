import { useCallback, useEffect, useRef, useState } from 'react'
import type { PageProps } from '../App'
import Icon from '../components/Icon'
import { toast, todayISO } from '../components/ui'
import { api, ApiError } from '../lib/api'
import type { FocusStats, Plan, Task } from '../lib/types'

type Mode = 'focus' | 'short_break' | 'long_break'

const MODES: { key: Mode; label: string; minutes: number; color: string; soft: string }[] = [
  { key: 'focus', label: '专注', minutes: 25, color: 'var(--violet)', soft: 'var(--violet-soft)' },
  { key: 'short_break', label: '短休息', minutes: 5, color: 'var(--mint)', soft: 'var(--mint-soft)' },
  { key: 'long_break', label: '长休息', minutes: 15, color: 'var(--blue)', soft: 'var(--blue-soft)' },
]

const STORE_KEY = 'evolve_focus_timer'

interface TimerState {
  mode: Mode
  endAt: number | null // 运行时的结束时间戳(ms)；暂停时为 null
  remain: number // 剩余秒数（暂停/初始时有效）
  taskId: number | null
  taskTitle: string
}

function loadTimer(fallbackMinutes: number): TimerState {
  try {
    const raw = localStorage.getItem(STORE_KEY)
    if (raw) {
      const s = JSON.parse(raw) as TimerState
      if (s && MODES.some((m) => m.key === s.mode)) return s
    }
  } catch {
    /* ignore */
  }
  return { mode: 'focus', endAt: null, remain: fallbackMinutes * 60, taskId: null, taskTitle: '' }
}

export default function FocusPage({ goals, activeId, go }: PageProps) {
  const [state, setState] = useState<TimerState>(() => loadTimer(25))
  const [now, setNow] = useState(Date.now())
  const [stats, setStats] = useState<FocusStats | null>(null)
  const [tasks, setTasks] = useState<{ id: number; title: string; milestone: string }[]>([])
  const savingRef = useRef(false)

  const modeInfo = MODES.find((m) => m.key === state.mode)!
  const totalSeconds = modeInfo.minutes * 60
  const remain = state.endAt ? Math.max(0, Math.ceil((state.endAt - now) / 1000)) : state.remain
  const running = state.endAt !== null
  const progress = 1 - remain / totalSeconds

  const loadStats = useCallback(async () => {
    try {
      setStats(await api.focusStats())
    } catch {
      setStats(null)
    }
  }, [])

  // 载入当前目标下的任务，供专注时绑定
  useEffect(() => {
    let alive = true
    if (!activeId) {
      setTasks([])
      return
    }
    api.plan(activeId)
      .then((p: Plan) => {
        if (!alive) return
        setTasks(p.milestones.flatMap((m) => m.tasks.map((t) => ({ id: t.id, title: t.title, milestone: m.title }))))
      })
      .catch(() => alive && setTasks([]))
    return () => {
      alive = false
    }
  }, [activeId])

  useEffect(() => {
    loadStats()
  }, [loadStats])

  // 持久化计时状态
  useEffect(() => {
    localStorage.setItem(STORE_KEY, JSON.stringify(state))
  }, [state])

  // 每秒刷新
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(id)
  }, [])

  // 完成计时：自动记录一次专注会话
  const complete = useCallback(
    async (finishedState: TimerState) => {
      if (savingRef.current) return
      savingRef.current = true
      const minutes = MODES.find((m) => m.key === finishedState.mode)!.minutes
      const isBreak = finishedState.mode !== 'focus'
      try {
        const res = await api.recordFocus({
          minutes,
          mode: finishedState.mode,
          task_id: finishedState.taskId ?? undefined,
          task_title: finishedState.taskTitle || undefined,
        })
        toast(isBreak ? `休息结束，状态不错吧 ☕` : `专注完成 +${res.points_earned} 积分，已记入成长轨迹 🍅`)
        await loadStats()
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) toast('登录已过期，请重新登录')
        else toast(isBreak ? '休息结束' : '专注完成（记录失败，请检查网络）')
      } finally {
        savingRef.current = false
      }
    },
    [loadStats],
  )

  // 倒计时归零检测
  useEffect(() => {
    if (running && state.endAt && now >= state.endAt) {
      const finished = { ...state, endAt: null, remain: 0 }
      setState(finished)
      complete(finished)
    }
  }, [running, state, now, complete])

  const start = () => {
    if (running) return
    setState((s) => ({ ...s, endAt: Date.now() + s.remain * 1000 }))
    setNow(Date.now())
  }

  const pause = () => {
    if (!state.endAt) return
    setState((s) => ({ ...s, endAt: null, remain: Math.max(0, Math.ceil((s.endAt! - Date.now()) / 1000)) }))
  }

  const reset = () => {
    setState((s) => ({ ...s, endAt: null, remain: modeInfo.minutes * 60 }))
  }

  const switchMode = (m: (typeof MODES)[number]) => {
    setState((s) => ({ ...s, mode: m.key, endAt: null, remain: m.minutes * 60 }))
  }

  const mm = String(Math.floor(remain / 60)).padStart(2, '0')
  const ss = String(remain % 60).padStart(2, '0')
  const radius = 108
  const circumference = 2 * Math.PI * radius
  const dashOffset = circumference * (1 - progress)

  return (
    <div className="wrap" style={{ maxWidth: 960 }}>
      <div className="page-head">
        <div>
          <h1>专注番茄钟 🍅</h1>
          <div className="sub">一次只做一件事。每个完成的番茄都会记入成长轨迹，点亮热力图。</div>
        </div>
        <button className="btn btn-ghost" onClick={() => go('board')}>
          <Icon name="board" />
          回到任务
        </button>
      </div>

      <div className="focus-grid">
        {/* 计时器主体 */}
        <div className="card card-pad focus-timer" style={{ textAlign: 'center' }}>
          <div className="focus-modes">
            {MODES.map((m) => (
              <button
                key={m.key}
                className={`focus-mode${state.mode === m.key ? ' active' : ''}`}
                style={state.mode === m.key ? { background: m.soft, color: m.color, borderColor: m.color } : {}}
                onClick={() => switchMode(m)}
                disabled={running}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="focus-ring">
            <svg viewBox="0 0 240 240" width="240" height="240">
              <circle cx="120" cy="120" r={radius} fill="none" stroke="var(--line)" strokeWidth="14" />
              <circle
                cx="120" cy="120" r={radius} fill="none"
                stroke={modeInfo.color} strokeWidth="14" strokeLinecap="round"
                strokeDasharray={circumference} strokeDashoffset={dashOffset}
                transform="rotate(-90 120 120)"
                style={{ transition: 'stroke-dashoffset .5s linear' }}
              />
            </svg>
            <div className="focus-ring-label">
              <div className="focus-time">{mm}:{ss}</div>
              <div className="focus-mode-name" style={{ color: modeInfo.color }}>
                {running ? '专注中…' : remain === 0 ? '已完成' : modeInfo.label}
              </div>
            </div>
          </div>

          <div className="focus-controls">
            {!running ? (
              <button className="btn btn-primary btn-lg" onClick={start} disabled={remain === 0}>
                <Icon name="check" />
                {remain === totalSeconds ? '开始专注' : '继续'}
              </button>
            ) : (
              <button className="btn btn-ghost btn-lg" onClick={pause}>
                ⏸ 暂停
              </button>
            )}
            <button className="btn btn-ghost btn-lg" onClick={reset} disabled={running && remain === totalSeconds}>
              ↺ 重置
            </button>
          </div>

          {/* 绑定任务 */}
          <div className="focus-task">
            <label className="muted" style={{ fontSize: 12 }}>本次专注的任务（可选）</label>
            <select
              className="input"
              value={state.taskId ?? ''}
              disabled={running}
              onChange={(e) => {
                const id = e.target.value ? Number(e.target.value) : null
                const found = tasks.find((t) => t.id === id)
                setState((s) => ({ ...s, taskId: id, taskTitle: found?.title ?? '' }))
              }}
            >
              <option value="">— 自由专注 —</option>
              {tasks.map((t) => (
                <option key={t.id} value={t.id}>{t.title}</option>
              ))}
            </select>
            {!activeId && (
              <p className="muted" style={{ fontSize: 11, marginTop: 6 }}>
                先创建一个目标并生成路线，才能把番茄绑定到具体任务。
              </p>
            )}
          </div>
        </div>

        {/* 侧边统计 */}
        <div className="stack" style={{ gap: 16 }}>
          <div className="card card-pad">
            <div className="card-head"><h3>专注数据</h3><span className="tag plain">🍅 番茄</span></div>
            <div className="focus-stats">
              <div className="focus-stat">
                <b>{stats?.today.count ?? 0}</b>
                <span>今日番茄</span>
              </div>
              <div className="focus-stat">
                <b>{stats?.today.minutes ?? 0}</b>
                <span>今日分钟</span>
              </div>
              <div className="focus-stat">
                <b>{stats?.week.count ?? 0}</b>
                <span>本周番茄</span>
              </div>
              <div className="focus-stat">
                <b>{stats?.total.minutes ?? 0}</b>
                <span>累计分钟</span>
              </div>
            </div>
            <p className="muted" style={{ fontSize: 11, marginTop: 12, lineHeight: 1.7 }}>
              每专注 5 分钟折算 1 积分，连续专注会点亮成长分析的活跃热力图与「专注达人」徽章。
            </p>
          </div>

          <div className="card card-pad">
            <div className="card-head"><h3>最近记录</h3></div>
            {!stats?.recent.length ? (
              <p className="muted" style={{ fontSize: 12 }}>还没有专注记录，开始第一个番茄吧。</p>
            ) : (
              <div className="focus-recent">
                {stats.recent.slice(0, 6).map((r, i) => (
                  <div className="focus-recent-item" key={i}>
                    <span>{r.text}</span>
                    <small>{r.at.slice(5)}</small>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card card-pad" style={{ background: 'var(--bg-2)', borderColor: 'transparent' }}>
            <p className="muted" style={{ fontSize: 11.5, lineHeight: 1.8 }}>
              <b style={{ color: 'var(--ink)' }}>怎么用：</b>选 25 分钟专注，绑定一个任务，按下开始就别碰手机。
              中途可以暂停，进度会保存在本机，刷新页面也不会丢。休息时切到 5 分钟短休息，
              每 4 个番茄建议来一次 15 分钟长休息。
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
