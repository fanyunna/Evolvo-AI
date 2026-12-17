import { useState } from 'react'
import type { PageProps } from '../App'
import Icon from '../components/Icon'
import PlanTabs from '../components/PlanTabs'
import { fmtDate, toast } from '../components/ui'
import { api, ApiError } from '../lib/api'
import type { AssessmentQuestion, Goal } from '../lib/types'

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00`)
  d.setDate(d.getDate() + n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const todayISO = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const BASELINES = [
  { value: '零基础：刚开始接触，需要从核心概念和入门练习开始', label: '零基础', desc: '刚开始接触，需要先搭框架' },
  { value: '入门：能跟着课程学习，但还缺少体系化练习', label: '入门', desc: '能跟课，但缺少独立完成能力' },
  { value: '有基础：已经能独立完成小练习，希望系统提升', label: '有基础', desc: '做过练习，想查漏补缺' },
  { value: '进阶：目标明确，主要想补短板或完成综合项目', label: '进阶', desc: '有明确短板，优先做项目和验收' },
]

const STEPS = ['想解决什么', '现在在哪里', '验收与时间', '确认信息']

interface WizardForm {
  title: string
  detail: string
  baseline: string
  motivation: string
  success_criteria: string
  constraints: string
  deadline: string
  weekly_hours: number
}

const makeForm = (weeklyHours: number): WizardForm => ({
  title: '',
  detail: '',
  baseline: '',
  motivation: '',
  success_criteria: '',
  constraints: '',
  deadline: addDays(todayISO(), 56),
  weekly_hours: weeklyHours || 8,
})

export default function GoalsPage({ me, goals, activeId, setActiveId, reload, go }: PageProps) {
  const activeGoal = goals.find((g) => g.id === activeId) ?? goals[0] ?? null
  const [showWizard, setShowWizard] = useState(goals.length === 0)
  const [step, setStep] = useState(0)
  const [form, setForm] = useState<WizardForm>(() => makeForm(me.profile.weekly_hours))
  const [result, setResult] = useState<Goal | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [assessment, setAssessment] = useState<AssessmentQuestion[] | null>(null)
  const [assessmentAnswers, setAssessmentAnswers] = useState<number[]>([])
  const [assessmentBusy, setAssessmentBusy] = useState(false)
  const [assessmentNote, setAssessmentNote] = useState('')

  const startAssessment = async () => {
    setAssessmentBusy(true)
    setAssessmentNote('')
    try {
      const res = await api.assessmentStart(form.title, form.detail)
      setAssessment(res.questions)
      setAssessmentAnswers(res.questions.map(() => -1))
    } catch (e) {
      toast(e instanceof ApiError ? e.detail : '出题失败，请稍后重试')
    } finally {
      setAssessmentBusy(false)
    }
  }

  const submitAssessment = async () => {
    if (!assessment || assessmentAnswers.some((a) => a < 0)) {
      toast('请先完成所有题目')
      return
    }
    setAssessmentBusy(true)
    try {
      const res = await api.assessmentScore(assessment, assessmentAnswers)
      patchForm({ baseline: res.baseline })
      setAssessmentNote(res.note)
      setAssessment(null)
      toast(`基线评估完成，答对 ${res.correct}/${res.total} 题`)
    } catch (e) {
      toast(e instanceof ApiError ? e.detail : '评分失败，请稍后重试')
    } finally {
      setAssessmentBusy(false)
    }
  }

  const startNew = () => {
    setForm(makeForm(me.profile.weekly_hours))
    setStep(0)
    setResult(null)
    setError('')
    setShowWizard(true)
  }

  const patchForm = (patch: Partial<WizardForm>) => setForm((previous) => ({ ...previous, ...patch }))

  const stepValid =
    step === 0
      ? form.title.trim().length >= 4
      : step === 1
        ? form.baseline.trim().length > 0
        : step === 2
          ? form.success_criteria.trim().length >= 4
            && form.deadline > todayISO()
            && form.weekly_hours >= 1
            && form.weekly_hours <= 60
          : true

  const submitClarification = async () => {
    setError('')
    setBusy(true)
    try {
      const goal = await api.createGoal({
        title: form.title.trim(),
        detail: form.detail.trim(),
        deadline: form.deadline,
        baseline: form.baseline,
        motivation: form.motivation.trim(),
        success_criteria: form.success_criteria.trim(),
        constraints: form.constraints.trim(),
        weekly_hours: form.weekly_hours,
      })
      await reload()
      setActiveId(goal.id)
      setResult(goal)
      setShowWizard(false)
      toast('目标澄清完成，已生成可行性分析')
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '分析失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  const generatePlan = async (goal: Goal) => {
    setGenerating(true)
    try {
      await api.generatePlan(goal.id)
      await reload()
      setActiveId(goal.id)
      setResult(null)
      toast('学习路线已生成，可以继续预览和调整计划')
      go('roadmap')
    } catch (e) {
      toast(e instanceof ApiError ? e.message : '路线生成失败')
    } finally {
      setGenerating(false)
    }
  }

  return (
    <div className="wrap plan-clarify-page">
      <PlanTabs active="clarify" onChange={(tab) => go(tab === 'clarify' ? 'goals' : 'roadmap')} />

      <div className="page-head">
        <div>
          <h1>目标澄清</h1>
          <div className="sub">先问清楚 4 件事，再分析可行性、生成路线；不用先写一份完美计划。</div>
        </div>
        {goals.length > 0 && (
          <button className="btn btn-primary" onClick={startNew}>
            <Icon name="plus" />
            新建目标
          </button>
        )}
      </div>

      {result ? (
        <GoalAnalysisResult
          goal={result}
          busy={generating}
          onGenerate={() => void generatePlan(result)}
          onOpenPlan={() => go('roadmap')}
          onLater={() => {
            setResult(null)
            setShowWizard(false)
          }}
        />
      ) : showWizard || !activeGoal ? (
        <section className="goal-wizard">
          <div className="goal-wizard-heading">
            <div>
              <span className="study-kicker">CLARIFY FIRST · 先问清楚</span>
              <h2>{goals.length ? '新建学习目标' : '从一个具体问题开始'}</h2>
              <p>按步骤回答即可。每一步只问一类信息，确认后再生成目标分析和学习路线。</p>
            </div>
            {goals.length > 0 && (
              <button className="btn btn-sm btn-ghost" onClick={() => setShowWizard(false)}>返回当前目标</button>
            )}
          </div>

          <div className="wizard-steps" aria-label="目标澄清步骤">
            {STEPS.map((label, index) => (
              <button
                key={label}
                type="button"
                className={`${index === step ? 'active' : ''}${index < step ? ' done' : ''}`}
                onClick={() => index <= step && setStep(index)}
                disabled={index > step}
              >
                <span>{String(index + 1).padStart(2, '0')}</span>
                <b>{label}</b>
              </button>
            ))}
          </div>

          <div className="wizard-panel">
            {step === 0 && (
              <div className="wizard-fields">
                <div className="wizard-question">
                  <span>01</span>
                  <div>
                    <h3>你具体想解决什么问题？</h3>
                    <p>用“2 个月内完成什么”或“期末前学会什么”描述，越具体越容易拆成计划。</p>
                  </div>
                </div>
                <label>
                  目标描述
                  <textarea
                    rows={3}
                    maxLength={200}
                    value={form.title}
                    onChange={(event) => patchForm({ title: event.target.value })}
                    placeholder="例如：两个月内掌握 AI 应用开发，并做出一个能展示的个人项目"
                  />
                  <small>{form.title.trim().length}/200 · 至少 4 个字</small>
                </label>
                <label>
                  补充背景 <span className="optional">选填</span>
                  <textarea
                    rows={3}
                    value={form.detail}
                    onChange={(event) => patchForm({ detail: event.target.value })}
                    placeholder="为什么现在要学？目前卡在哪里？例如：课程项目需要，但之前只学过 Python 基础。"
                  />
                </label>
              </div>
            )}

            {step === 1 && (
              <div className="wizard-fields">
                <div className="wizard-question">
                  <span>02</span>
                  <div>
                    <h3>你现在处在哪个起点？</h3>
                    <p>先选最接近的当前水平，也可以做 3 题小测，用结果自动判断起点。</p>
                  </div>
                </div>
                <div className="baseline-quick">
                  <button type="button" className="btn btn-sm btn-primary" onClick={startAssessment} disabled={assessmentBusy || !form.title.trim()}>
                    <Icon name="sparkle" /> {assessmentBusy ? '出题并批改中…' : '做 3 题基线小测'}
                  </button>
                  <span className="muted" style={{ fontSize: 11.5 }}>不测也可以直接手选下面的起点</span>
                </div>
                {assessmentNote && <div className="baseline-note"><Icon name="check" /> {assessmentNote}</div>}
                {assessment && (
                  <div className="assessment-box">
                    {assessment.map((q, qi) => (
                      <div className="assessment-q" key={qi}>
                        <div className="assessment-q-title">{qi + 1}. {q.question}</div>
                        <div className="assessment-options">
                          {q.options.map((option, oi) => (
                            <label className={`assessment-option${assessmentAnswers[qi] === oi ? ' selected' : ''}`} key={oi}>
                              <input
                                type="radio"
                                name={`assess-${qi}`}
                                checked={assessmentAnswers[qi] === oi}
                                onChange={() => setAssessmentAnswers((prev) => prev.map((v, i) => i === qi ? oi : v))}
                              />
                              <span>{String.fromCharCode(65 + oi)}. {option}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                    ))}
                    <button type="button" className="btn btn-sm btn-primary" onClick={submitAssessment} disabled={assessmentBusy}>
                      提交小测并填入起点
                    </button>
                  </div>
                )}
                <div className="baseline-grid" role="radiogroup" aria-label="当前基础">
                  {BASELINES.map((item) => (
                    <label className={`baseline-option${form.baseline === item.value ? ' selected' : ''}`} key={item.label}>
                      <input
                        type="radio"
                        name="baseline"
                        value={item.value}
                        checked={form.baseline === item.value}
                        onChange={() => patchForm({ baseline: item.value })}
                      />
                      <b>{item.label}</b>
                      <span>{item.desc}</span>
                    </label>
                  ))}
                </div>
                <label>
                  为什么想完成它？ <span className="optional">选填</span>
                  <textarea
                    rows={2}
                    value={form.motivation}
                    onChange={(event) => patchForm({ motivation: event.target.value })}
                    placeholder="例如：为了写进简历、完成课程设计，或准备期末复习。"
                  />
                </label>
              </div>
            )}

            {step === 2 && (
              <div className="wizard-fields">
                <div className="wizard-question">
                  <span>03</span>
                  <div>
                    <h3>做到什么程度算完成？你有多少时间？</h3>
                    <p>完成标准要能被检查；时间约束会直接影响可行性判断和后续排期。</p>
                  </div>
                </div>
                <label>
                  验收标准
                  <textarea
                    rows={2}
                    value={form.success_criteria}
                    onChange={(event) => patchForm({ success_criteria: event.target.value })}
                    placeholder="例如：能独立做出一个带前后端的作品，并完成一次 5 分钟演示。"
                  />
                </label>
                <div className="wizard-grid-2">
                  <label>
                    截止日期
                    <input
                      type="date"
                      value={form.deadline}
                      min={addDays(todayISO(), 1)}
                      onChange={(event) => patchForm({ deadline: event.target.value })}
                    />
                  </label>
                  <label>
                    每周可投入（小时）
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={form.weekly_hours}
                      onChange={(event) => patchForm({ weekly_hours: Number(event.target.value) })}
                    />
                  </label>
                </div>
                <label>
                  时间限制 <span className="optional">选填</span>
                  <textarea
                    rows={2}
                    value={form.constraints}
                    onChange={(event) => patchForm({ constraints: event.target.value })}
                    placeholder="例如：周三、周五晚上没空；周末最多 2 小时；月底有考试。"
                  />
                </label>
              </div>
            )}

            {step === 3 && (
              <div className="wizard-fields">
                <div className="wizard-question">
                  <span>04</span>
                  <div>
                    <h3>确认一下，再交给 AI 分析</h3>
                    <p>以下信息会成为计划和后续调整的依据，未确认的画像事实不会参与。</p>
                  </div>
                </div>
                <div className="wizard-summary">
                  <div><span>想解决的问题</span><b>{form.title}</b></div>
                  <div><span>当前基础</span><b>{form.baseline}</b></div>
                  <div><span>完成标准</span><b>{form.success_criteria}</b></div>
                  <div><span>时间安排</span><b>截止 {fmtDate(form.deadline)} · 每周 {form.weekly_hours} 小时</b></div>
                  {form.motivation && <div><span>学习动机</span><b>{form.motivation}</b></div>}
                  {form.constraints && <div><span>时间限制</span><b>{form.constraints}</b></div>}
                </div>
              </div>
            )}

            {error && <div className="auth-error wizard-error">{error}</div>}
          </div>

          <div className="wizard-actions">
            <button className="btn btn-ghost" disabled={step === 0 || busy} onClick={() => setStep((value) => Math.max(0, value - 1))}>
              上一步
            </button>
            <span>{step + 1} / {STEPS.length}</span>
            {step < STEPS.length - 1 ? (
              <button className="btn btn-primary" disabled={!stepValid} onClick={() => setStep((value) => value + 1)}>
                下一步
              </button>
            ) : (
              <button className="btn btn-primary" disabled={busy} onClick={() => void submitClarification()}>
                <Icon name="sparkle" />
                {busy ? '正在分析可行性…' : '分析可行性'}
              </button>
            )}
          </div>
        </section>
      ) : (
        <CurrentGoalCard
          goal={activeGoal}
          goals={goals}
          onSelect={setActiveId}
          onShowAnalysis={() => setResult(activeGoal)}
          onPlan={() => go('roadmap')}
          onGenerate={() => void generatePlan(activeGoal)}
          generating={generating}
        />
      )}
    </div>
  )
}

function CurrentGoalCard({
  goal,
  goals,
  onSelect,
  onShowAnalysis,
  onPlan,
  onGenerate,
  generating,
}: {
  goal: Goal
  goals: Goal[]
  onSelect: (id: number) => void
  onShowAnalysis: () => void
  onPlan: () => void
  onGenerate: () => void
  generating: boolean
}) {
  const c = goal.clarification ?? goal.analysis?.clarification ?? {}
  const done = goal.plan?.done_count ?? 0
  const total = goal.plan?.task_count ?? 0
  return (
    <section className="goal-current-card">
      <div className="goal-current-head">
        <div>
          <span className="study-kicker">CURRENT GOAL · 当前目标</span>
          <h2>{goal.title}</h2>
          {goal.detail && <p>{goal.detail}</p>}
        </div>
        {goals.length > 1 && (
          <select
            className="goal-select"
            aria-label="切换学习目标"
            value={goal.id}
            onChange={(event) => onSelect(Number(event.target.value))}
          >
            {goals.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select>
        )}
      </div>

      <div className="goal-current-stats">
        <div><span>可行性</span><b>{goal.feasibility}%</b></div>
        <div><span>截止日期</span><b>{fmtDate(goal.deadline)}</b></div>
        <div><span>当前版本</span><b>{goal.plan ? `v${goal.plan.version}` : '尚未生成'}</b></div>
        <div><span>计划进度</span><b>{goal.plan ? `${done}/${total}` : '—'}</b></div>
      </div>

      <div className="goal-clarification-block">
        <div className="goal-clarification-head">
          <b>已经问清楚的信息</b>
          <span>这些回答已进入可行性分析</span>
        </div>
        {c.baseline || c.success_criteria || c.constraints ? (
          <div className="goal-clarification-grid">
            {c.baseline && <div><span>当前基础</span><p>{c.baseline}</p></div>}
            {c.success_criteria && <div><span>验收标准</span><p>{c.success_criteria}</p></div>}
            {c.motivation && <div><span>学习动机</span><p>{c.motivation}</p></div>}
            {c.constraints && <div><span>时间限制</span><p>{c.constraints}</p></div>}
          </div>
        ) : (
          <p className="muted">这个目标创建时还没有完成结构化澄清，可以点击“查看目标分析”查看已有判断。</p>
        )}
      </div>

      <div className="goal-current-actions">
        {goal.plan ? (
          <button className="btn btn-primary" onClick={onPlan}>
            <Icon name="route" />
            查看路线与计划调整
          </button>
        ) : (
          <>
            <button className="btn btn-ghost" onClick={onShowAnalysis}>查看目标分析</button>
            <button className="btn btn-primary" onClick={onGenerate} disabled={generating}>
              <Icon name="sparkle" />
              {generating ? '正在生成…' : '确认并生成学习路线'}
            </button>
          </>
        )}
        {goal.plan && (
          <button className="btn btn-ghost" onClick={onShowAnalysis}>查看可行性分析</button>
        )}
      </div>
    </section>
  )
}

function GoalAnalysisResult({
  goal,
  busy,
  onGenerate,
  onOpenPlan,
  onLater,
}: {
  goal: Goal
  busy: boolean
  onGenerate: () => void
  onOpenPlan: () => void
  onLater: () => void
}) {
  const analysis = goal.analysis
  return (
    <section className="goal-result-card">
      <div className="goal-result-head">
        <div>
          <span className="study-kicker">FEASIBILITY · 可行性分析</span>
          <h2>{goal.title}</h2>
          <p>先看判断依据，再决定是否生成正式路线。</p>
        </div>
        <div className={`goal-score${analysis.feasibility >= 45 ? ' ok' : ' warn'}`}>
          <b>{analysis.feasibility}<small>%</small></b>
          <span>可行性</span>
        </div>
      </div>

      <div className="goal-result-metrics">
        <div><span>剩余时间</span><b>{analysis.days} 天</b></div>
        <div><span>可用投入</span><b>{analysis.capacity} 小时</b></div>
        <div><span>预计需要</span><b>{analysis.need} 小时</b></div>
        <div><span>当前基础</span><b>{goal.clarification?.baseline?.split('：')[0] || '已记录'}</b></div>
      </div>

      <div className="goal-result-grid">
        <div>
          <h3>关键判断</h3>
          <ul>
            {analysis.gaps.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </div>
        <div>
          <h3>建议怎么调整</h3>
          <ul className="suggestions">
            {analysis.suggestions.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </div>
      </div>

      <p className="goal-result-note">{analysis.note}</p>
      <div className="goal-result-actions">
        <button className="btn btn-ghost" onClick={onLater}>稍后再规划</button>
        {goal.plan ? (
          <button className="btn btn-primary" onClick={onOpenPlan}>
            <Icon name="route" />
            查看路线与计划调整
          </button>
        ) : (
          <button className="btn btn-primary" disabled={busy} onClick={onGenerate}>
            <Icon name="check" />
            {busy ? '正在生成…' : '确认，生成学习路线'}
          </button>
        )}
      </div>
    </section>
  )
}
