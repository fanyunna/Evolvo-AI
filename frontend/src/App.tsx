import { AdminPanel } from './pages/RevisionPanels'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Icon from './components/Icon'
import { Loading, ToastHost, toast } from './components/ui'
import { api, getToken, setToken } from './lib/api'
import type { AiStatus, AnalysisData, ChatMessage, Goal, Me } from './lib/types'
import Login from './pages/Login'
import TodayPage from './pages/Today'
import Home from './pages/Home'
import ProfilePage from './pages/Profile'
import GoalsPage from './pages/Goals'
import RoadmapPage from './pages/Roadmap'
import BoardPage from './pages/Board'
import FocusPage from './pages/Focus'
import HomeworksPage from './pages/Homeworks'
import ExamsPage from './pages/Exams'
import WeeklyPage from './pages/Weekly'
import ReviewPage from './pages/Review'
import VocabPage from './pages/Vocab'
import AppsPage from './pages/Apps'
import AnalysisPage from './pages/Analysis'
import CoursesPage from './pages/Courses'
import SettingsPage from './pages/Settings'

export type Route = 'admin' | 'courses' | 'today' | 'home' | 'profile' | 'goals' | 'roadmap' | 'board' | 'focus' | 'homeworks' | 'exams' | 'weekly' | 'vocab' | 'review' | 'apps' | 'analysis' | 'settings'

export interface PageProps {
  me: Me
  goals: Goal[]
  activeId: number | null
  setActiveId: (id: number) => void
  reload: () => Promise<void>
  go: (r: Route) => void
}

const ROUTES: Route[] = ['admin','courses', 'today', 'home', 'profile', 'goals', 'roadmap', 'board', 'focus', 'homeworks', 'exams', 'weekly', 'vocab', 'review', 'apps', 'analysis', 'settings']

type NavLink = { route: Route; icon: string; label: string }
type NavGroup = { group: string; tone?: 'plan' | 'course' | 'system' }
type NavEntry = NavGroup | NavLink

const NAV_CORE: NavEntry[] = [
  { group: '主页', tone: 'system' },
  { route: 'home', icon: 'home', label: '首页' },
  { group: '核心 · 动态学习计划', tone: 'plan' },
  { route: 'goals', icon: 'target', label: '学习计划' },
  { route: 'board', icon: 'board', label: '任务工作台' },
  { route: 'today', icon: 'sun', label: '今日执行' },
  { route: 'analysis', icon: 'chart', label: '成长复盘' },
  { group: '核心 · 课程知识库', tone: 'course' },
  { route: 'courses', icon: 'book', label: '我的课程' },
  { route: 'profile', icon: 'brain', label: '资料与画像' },
  { group: '系统', tone: 'system' },
  { route: 'settings', icon: 'settings', label: '设置' },
]

const NAV_MORE: NavLink[] = [
  { route: 'focus', icon: 'clock', label: '专注番茄钟' },
  { route: 'homeworks', icon: 'file', label: '作业分类' },
  { route: 'exams', icon: 'award', label: '考试与成绩' },
  { route: 'weekly', icon: 'news', label: '学习周报' },
  { route: 'vocab', icon: 'layers', label: '英语学习' },
  { route: 'apps', icon: 'link', label: '应用导航' },
]

// roadmap 是「学习计划」内部标签页，不单独占侧栏入口，但也不应自动展开“更多工具”。
const CORE_ROUTES = new Set<Route>([
  ...NAV_CORE.flatMap((item) => ('route' in item ? [item.route] : [])),
  'roadmap',
])

const TIPS: Record<Route, string> = { admin: '按角色管理账号。', courses: '每门课的资料、进度和问题分别保存。',
  today: '这里汇总了所有到期和逾期的事项。先清掉红色的逾期项，再按今天截止的顺序做。',
  home: '先做最接近截止的那一项，别的都往后放。要我帮你排顺序吗？',
  profile: '画像里标了「AI 推断」又没确认的，不会参与计划生成。这条规则别删。',
  goals: '目标越具体，拆出来的任务越能验收。把「学好 AI」换成「跑通一条完整链路」。',
  roadmap: '路线是草稿不是命令。已完成的阶段不会因为你重新规划而消失。',
  board: '同一时间最多推进 2 项。点卡片可以看完成标准、提交成果。',
  focus: '一个番茄 25 分钟，只绑一个任务。完成的番茄会点亮热力图，也会加积分。',
  homeworks: '按科目把作业归类，同名自动分组。完成一项作业 +10 积分，计入成长分析。',
  exams: '设好目标分，考后回来填实际分。达成目标 +15 积分，达成率会进入成长分析。',
  weekly: '本周完成任务、专注时长、作业与出分都打包在这里，一键复制或下载成周报。',
  vocab: '提取生词后可一键生成 7 天复习计划，按 1/2/4/7 天间隔排进任务工作台。',
  review: '看英文回忆中文，翻面自评掌握度。认识的词沉底，生词反复出现，每 5 词折算 1 积分。',
  apps: '常用学习工具都在这里，点卡片直接跳转。标星的应用会置顶显示，减少翻找。',
  analysis: '分数只反映覆盖了几条完成标准，不代表能力高低，别被它绑架。',
  settings: '数据在服务端，换个浏览器登录同一账号还在。',
}

const QUESTIONS: Record<Route, string[]> = { admin: [], courses: ['如何整理课程资料'],
  today: ['今天先做哪个', '有多少逾期的'],
  home: ['今天先做哪个', '我进度正常吗'],
  profile: ['推断的依据是什么', '画像还缺什么'],
  goals: ['目标是不是太大', '怎么改成可验证的'],
  roadmap: ['为什么这样分阶段', '哪一阶段最容易卡'],
  board: ['完成标准怎么看', '任务太多想砍'],
  focus: ['该先专注哪个任务', '怎么保持专注'],
  homeworks: ['作业怎么分类', '积分怎么算'],
  exams: ['达成率怎么算', '为什么要记成绩'],
  weekly: ['周报包含什么', '积分怎么算'],
  vocab: ['怎么用词书功能', '导入不背单词安全吗'],
  review: ['卡片怎么用', '积分怎么算'],
  apps: ['有哪些学习工具', '怎么加常用应用'],
  analysis: ['我短板在哪', '评分可信吗'],
  settings: ['数据存哪了', '怎么换成大模型'],
}


function routeFromHash(): Route {
  const h = window.location.hash.replace(/^#\/?/, '').split('?')[0]
  return (ROUTES as string[]).includes(h) ? (h as Route) : 'home'
}

export default function App() {
  const [me, setMe] = useState<Me | null>(null)
  const [booted, setBooted] = useState(false)
  const [route, setRoute] = useState<Route>(routeFromHash())
  const [goals, setGoals] = useState<Goal[]>([])
  const [activeId, setActiveId] = useState<number | null>(null)
  const [analysis, setAnalysis] = useState<AnalysisData | null>(null)
  const [ai, setAi] = useState<AiStatus | null>(null)
  const [moreOpen, setMoreOpen] = useState(() => !CORE_ROUTES.has(routeFromHash()))
  const [mobileAiOpen, setMobileAiOpen] = useState(false)

  const go = useCallback((r: Route) => {
    window.location.hash = `#/${r}`
    setRoute(r)
  }, [])

  useEffect(() => {
    const onHash = () => setRoute(routeFromHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  useEffect(() => {
    if (!CORE_ROUTES.has(route)) setMoreOpen(true)
    setMobileAiOpen(false)
  }, [route])

  const reload = useCallback(async () => {
    const [profile, list] = await Promise.all([api.me(), api.goals()])
    setMe(profile)
    setGoals(list)
    setActiveId((prev) => (prev && list.some((g) => g.id === prev) ? prev : list[0]?.id ?? null))
  }, [])

  useEffect(() => {
    ;(async () => {
      if (!getToken()) {
        setBooted(true)
        return
      }
      try {
        await reload()
      } catch {
        setToken(null)
      } finally {
        setBooted(true)
      }
    })()
  }, [reload])

  useEffect(() => {
    if (!activeId) {
      setAnalysis(null)
      return
    }
    api
      .analysis(activeId)
      .then(setAnalysis)
      .catch(() => setAnalysis(null))
  }, [activeId, goals, route])

  useEffect(() => {
    if (!me) return
    api.aiStatus().then(setAi).catch(() => setAi(null))
  }, [me])

  const activeGoal = useMemo(() => goals.find((g) => g.id === activeId) ?? null, [goals, activeId])

  if (!booted) return <Loading text="正在加载工作台…" />

  if (!me) {
    return (
      <>
        <Login
          onDone={async () => {
            await reload()
            go('home')
          }}
        />
        <ToastHost />
      </>
    )
  }

  const props: PageProps = { me, goals, activeId, setActiveId, reload, go }
  const pages: Record<Route, JSX.Element> = { admin: me.role === 'admin' ? <AdminPanel /> : <p>需要管理员权限</p>, courses: <CoursesPage />,
    today: <TodayPage {...props} />,
    home: <Home {...props} />,
    profile: <ProfilePage {...props} />,
    goals: <GoalsPage {...props} />,
    roadmap: <RoadmapPage {...props} />,
    board: <BoardPage {...props} />,
    focus: <FocusPage {...props} />,
    homeworks: <HomeworksPage {...props} />,
    exams: <ExamsPage {...props} />,
    weekly: <WeeklyPage {...props} />,
    vocab: <VocabPage {...props} />,
    review: <ReviewPage {...props} />,
    apps: <AppsPage {...props} />,
    analysis: <AnalysisPage {...props} />,
    settings: <SettingsPage {...props} />,
  }

  const pending = analysis ? analysis.summary.total - analysis.summary.done : 0

  return (
    <>
      <div className="app">
        <aside className="sidebar">
          <button
            type="button"
            className="brand brand-link"
            onClick={() => go('home')}
            title="回到知了计划首页"
            aria-label="回到知了计划首页"
          >
            <div className="brand-mark">知</div>
            <div className="brand-text">
              <strong>知了计划</strong>
              <span>Evolve AI · 全科目学伴</span>
            </div>
          </button>

          <nav className="nav">
            {NAV_CORE.map((n, i) =>
              'group' in n ? (
                <div className={`nav-label${n.tone ? ' ' + n.tone : ''}`} key={`g${i}`}>
                  {n.group}
                </div>
              ) : (
                <button
                  key={n.route}
                  className={`nav-item${route === n.route || (n.route === 'goals' && route === 'roadmap') ? ' active' : ''}`}
                  onClick={() => go(n.route)}
                >
                  <span className="nav-emoji" aria-hidden="true"><Icon name={n.icon} /></span>
                  <span>{n.label}</span>
                  {n.route === 'board' && pending > 0 && <span className="badge">{pending}</span>}
                </button>
              ),
            )}
            <button
              className={`nav-more-toggle${moreOpen ? ' open' : ''}`}
              onClick={() => setMoreOpen((value) => !value)}
              aria-expanded={moreOpen}
            >
              <span className="nav-emoji" aria-hidden="true"><Icon name="more" /></span>
              <span>拓展工具</span>
              <span className="nav-more-count">{NAV_MORE.length}</span>
              <span className="nav-caret" aria-hidden="true">⌄</span>
            </button>
            {moreOpen && (
              <div className="nav-more-list">
                {NAV_MORE.map((n) => (
                  <button
                    key={n.route}
                    className={`nav-item${route === n.route || (n.route === 'vocab' && route === 'review') ? ' active' : ''}`}
                    onClick={() => go(n.route)}
                  >
                    <span className="nav-emoji" aria-hidden="true"><Icon name={n.icon} /></span>
                    <span>{n.label}</span>
                  </button>
                ))}
              </div>
            )}
            {me.role === 'admin' && (
              <button className={`nav-item${route === 'admin' ? ' active' : ''}`} onClick={() => go('admin')}>
                <span className="nav-emoji" aria-hidden="true"><Icon name="shield" /></span>
                <span>管理员控制台</span>
              </button>
            )}
          </nav>

          <div className="sidebar-foot">
            <div className={`demo-badge${ai?.configured ? ' live' : ''}`}>
              <span className="dot" />
              <div>
                <b>{ai?.configured ? 'DeepSeek 实时模式' : ai ? '本地规则模式' : '正在检查 AI 引擎'}</b>
                <small>
                  {ai?.configured
                    ? `${ai.model || 'DeepSeek'} 驱动 · 失败自动降级`
                    : '未配置 Key 时，成长主线可离线使用'}
                </small>
              </div>
            </div>
            <button className="user-chip" onClick={() => go('settings')}>
              <div className="avatar">{me.name.slice(0, 1)}</div>
              <div style={{ textAlign: 'left' }}>
                <div className="u-name">{me.name}</div>
                <div className="u-sub">
                  {me.profile.major || '未填写专业'}
                  {me.profile.grade ? ` · ${me.profile.grade}` : ''}
                </div>
              </div>
            </button>
          </div>
        </aside>

        <main className="main">{pages[route]}</main>

        {mobileAiOpen && (
          <button
            type="button"
            className="copilot-backdrop"
            aria-label="关闭 AI 学伴"
            onClick={() => setMobileAiOpen(false)}
          />
        )}
        <Rail
          route={route}
          me={me}
          analysis={analysis}
          activeGoal={activeGoal}
          go={go}
          mobileOpen={mobileAiOpen}
          onClose={() => setMobileAiOpen(false)}
        />
        {!mobileAiOpen && (
          <button
            type="button"
            className="mobile-ai-fab"
            onClick={() => setMobileAiOpen(true)}
            aria-label="打开 AI 学伴"
          >
            <span className="mobile-ai-fab-mark">AI</span>
            <span>AI 学伴</span>
          </button>
        )}
      </div>
      <ToastHost />
    </>
  )
}

/* ------------------------------------------------------------------ */
function Rail({
  route,
  me,
  analysis,
  activeGoal,
  go,
  mobileOpen,
  onClose,
}: {
  route: Route
  me: Me
  analysis: AnalysisData | null
  activeGoal: Goal | null
  go: (r: Route) => void
  mobileOpen: boolean
  onClose: () => void
}) {
  const [chat, setChat] = useState<ChatMessage[]>([])
  const [historyLoading, setHistoryLoading] = useState(true)
  const [clearing, setClearing] = useState(false)
  const [input, setInput] = useState('')
  const [typing, setTyping] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)

  const loadHistory = useCallback(async () => {
    try {
      setChat(await api.chatMessages(60))
    } catch {
      // 历史加载失败不阻断新对话
    } finally {
      setHistoryLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadHistory()
    const refresh = () => void loadHistory()
    window.addEventListener('ai-chat-updated', refresh)
    return () => window.removeEventListener('ai-chat-updated', refresh)
  }, [loadHistory])

  useEffect(() => {
    const el = bodyRef.current
    if (!el) return
    requestAnimationFrame(() => {
      el.scrollTo({ top: el.scrollHeight, behavior: typing || chat.length ? 'smooth' : 'auto' })
    })
  }, [chat.length, typing, historyLoading, mobileOpen])

  const answer = (q: string) => {
    const t = q.replace(/\s/g, '')
    const s = analysis?.summary
    if (/进度|正常|落后/.test(t) && s) {
      return `已完成 ${s.done}/${s.total}（${s.pct}%），计划进度 ${s.pace}%。${
        s.pct >= s.pace ? '略快于计划，可以把单项产出的标准调高一点。' : '比计划慢，先集中做完当前阶段。'
      }`
    }
    if (/先做|今天|排|顺序/.test(t) && s) {
      return s.overdue
        ? `有 ${s.overdue} 项过期了。先去任务工作台把最近那项处理掉，或者让我帮你顺延。`
        : `还有 ${s.total - s.done} 项没完成，按截止时间从近到远做，一次只推 1–2 项。`
    }
    if (/可行|太大|来不来得及/.test(t) && activeGoal) {
      const a = activeGoal.analysis
      return `规则引擎算下来可行性 ${a.feasibility}%：剩 ${a.days} 天，可投入约 ${a.capacity} 小时，通常需要 ${a.need} 小时。${
        a.capacity < a.need ? '偏紧，建议砍掉 30% 范围。' : '总量够，关键在节奏。'
      }`
    }
    if (/标准|提交|成果/.test(t)) {
      return '完成标准就是任务创建时定下的几条可检查要求。提交成果时后端逐条比对，告诉你哪条没覆盖，而不是甩个分数。'
    }
    if (/依据|推断|画像/.test(t)) {
      return '每条画像都记了来源和确认状态。AI 推断的在你确认前不参与计划生成，可以直接删掉。'
    }
    if (/评分|可信/.test(t)) {
      return '现在的分数是规则引擎按「覆盖了几条标准」算的，不是能力测量。接大模型后会同时给出依据。'
    }
    if (/阶段|为什么/.test(t)) {
      return '分阶段是把长目标切成能验收的短周期。每阶段必须交一份可检查的成果，才允许进下一阶段。'
    }
    if (/砍|太多|没时间/.test(t)) {
      return '去「学习计划 → 路线与调整」打开计划调整中心，先勾选动作并查看前后差异，再确认应用。'
    }
    if (/数据|大模型|换|保存/.test(t)) {
      return '数据在服务端 SQLite，换浏览器登录还在。在 backend/.env 配置 DEEPSEEK_API_KEY 即可启用 DeepSeek，规则引擎负责失败降级。'
    }
    return '这个我记下了。规则引擎目前只能答和目标、任务、成果相关的问题，接上大模型后才能自由聊。'
  }

  const send = async (text: string) => {
    const q = text.trim()
    if (!q || typing) return
    setChat((prev) => [...prev, { id: -Date.now(), role: 'user', content: q, engine: 'user' }])
    setInput('')
    setTyping(true)
    try {
      const context = {
        route,
        page_tip: TIPS[route],
        summary: analysis?.summary ?? null,
        active_goal: activeGoal
          ? { title: activeGoal.title, feasibility: activeGoal.feasibility, deadline: activeGoal.deadline }
          : null,
        insight: analysis?.insight ?? null,
      }
      const res = await api.chat(q, context)
      const reply = res.answer || answer(q)
      setChat((prev) => [
        ...prev,
        {
          id: res.message_id ?? -(Date.now() + 1),
          role: 'assistant',
          content: reply,
          engine: res.engine,
          created_at: res.created_at,
        },
      ])
    } catch {
      // 后端不可用时用本地规则引擎回答，保证助手永远有回应
      setTimeout(() => {
        setChat((prev) => [
          ...prev,
          { id: -(Date.now() + 1), role: 'assistant', content: answer(q), engine: 'rule-based' },
        ])
      }, 260)
    } finally {
      setTyping(false)
    }
  }

  const clearHistory = async () => {
    if (!chat.length || clearing) return
    if (!window.confirm('清空当前账号的 AI 对话历史？清空后 AI 将不再记得之前的对话。')) return
    setClearing(true)
    try {
      await api.clearChatMessages()
      setChat([])
      toast('AI 对话历史已清空')
    } catch {
      toast('清空失败，请稍后重试')
    } finally {
      setClearing(false)
    }
  }

  const hm = analysis?.heatmap ?? []
  const weeks: { date: string; count: number }[][] = []
  for (let i = 0; i < hm.length; i += 7) weeks.push(hm.slice(i, i + 7))
  const level = (c: number) => (c === 0 ? '' : c === 1 ? 'l1' : c === 2 ? 'l2' : c <= 4 ? 'l3' : 'l4')
  const badges = analysis?.badges ?? []

  return (
    <aside className={`copilot${mobileOpen ? ' mobile-open' : ''}`}>
      <div className="profile-head">
        <div className="av">{me.name.slice(0, 1)}</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="nm">{me.name}</div>
          <div className="rl">你的 AI 学伴</div>
        </div>
        <button className="icon-btn" onClick={() => go('settings')}>
          <Icon name="settings" />
        </button>
        <button className="icon-btn copilot-close" onClick={onClose} aria-label="关闭 AI 学伴">
          <Icon name="close" />
        </button>
      </div>

      <div className="copilot-body" ref={bodyRef}>
        <div className="rail-block" style={{ paddingTop: 0 }}>
          <div className="rail-title">我的目标</div>
          {activeGoal ? (
            <>
              <div style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.55, letterSpacing: '-.01em' }}>
                {activeGoal.title}
              </div>
              <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>
                可行性 {activeGoal.feasibility}% · 截止 {activeGoal.deadline.replace(/-/g, '.')}
              </div>
            </>
          ) : (
            <div className="muted" style={{ fontSize: 12 }}>
              还没有目标，去「学习计划」先完成目标澄清。
            </div>
          )}
        </div>

        {analysis && (
          <>
            <div className="rail-block" style={{ paddingTop: 0 }}>
              <div className="rail-title">成长状态</div>
              <div className="reward-grid">
                <div className="reward hi">
                  <div className="k">连续行动</div>
                  <div className="streak-num">
                    <b>{analysis.streak}</b>
                    <span className="streak-unit">天</span>
                  </div>
                </div>
                <div className="reward">
                  <div className="k">成长积分</div>
                  <div className="v">{analysis.points}</div>
                </div>
                <div className="reward">
                  <div className="k">阶段通关</div>
                  <div className="v">{analysis.stages_cleared}</div>
                </div>
                <div className="reward">
                  <div className="k">成果评价</div>
                  <div className="v">{analysis.summary.avg_score || '—'}</div>
                </div>
              </div>
            </div>

            <div className="rail-block" style={{ paddingTop: 0 }}>
              <div className="rail-title">徽章</div>
              <div className="badges">
                {badges.map((b) => (
                  <div className={`badge-chip${b.got ? ' got' : ''}`} key={b.key} title={b.name}>
                    <span className="badge-glyph" aria-hidden="true">{b.name.slice(0, 1)}</span>
                    <span className="nm">{b.name}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rail-block" style={{ paddingTop: 0 }}>
              <div className="rail-title">最近 12 周活跃</div>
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
            </div>
          </>
        )}

        <div className="rail-block" style={{ paddingTop: 0 }}>
          <div className="copilot-chat-head">
            <div>
              <div className="rail-title" style={{ margin: 0 }}>AI 对话</div>
              <small className="copilot-mode-hint">
                {analysis?.engine === 'deepseek'
                  ? 'DeepSeek · 会记住最近 12 条对话'
                  : '本地规则模式 · 配置 Key 后切换大模型'}
              </small>
            </div>
            <button
              type="button"
              className="copilot-clear"
              disabled={!chat.length || clearing}
              onClick={() => void clearHistory()}
            >
              {clearing ? '清空中…' : '清空历史'}
            </button>
          </div>
          <div className="msg copilot-insight">
            <div className="av">AI</div>
            <div className="bubble">{analysis?.insight || TIPS[route]}</div>
          </div>
          {historyLoading && (
            <div className="copilot-history-loading">
              <span className="thinking-dots"><i /><i /><i /></span>
              <span>正在载入对话历史…</span>
            </div>
          )}
          {!historyLoading && chat.length === 0 && (
            <div className="copilot-welcome">
              对话会随账号保存。切换页面或刷新后仍会保留，AI 会结合最近的问题继续回答。
            </div>
          )}
          {chat.map((message) => (
            <div className={`msg${message.role === 'user' ? ' me' : ''}`} key={message.id}>
              <div className="av">{message.role === 'user' ? '我' : 'AI'}</div>
              <div className="bubble">
                {message.content}
                {message.role === 'assistant' && message.engine && (
                  <span className="msg-engine">
                    {message.engine === 'deepseek' ? 'DeepSeek' : message.engine === 'rule-based' ? '规则' : message.engine}
                  </span>
                )}
              </div>
            </div>
          ))}
          {typing && (
            <div className="msg">
              <div className="av">AI</div>
              <div className="bubble">
                <span className="muted thinking-inline">正在思考</span>
                <span className="thinking-dots"><i /><i /><i /></span>
              </div>
            </div>
          )}
          <div className="copilot-end" aria-hidden="true" />
        </div>
      </div>

      <div className="copilot-foot">
        <div className="suggests">
          {QUESTIONS[route].map((q) => (
            <button className="suggest" key={q} onClick={() => send(q)}>
              {q}
            </button>
          ))}
        </div>
        <div className="ask">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                send(input)
              }
            }}
            placeholder="问点什么…"
          />
          <button onClick={() => send(input)} aria-label="发送">
            <Icon name="send" />
          </button>
        </div>
      </div>
    </aside>
  )
}




