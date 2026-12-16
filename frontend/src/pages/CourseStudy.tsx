import { useEffect, useMemo, useRef, useState } from 'react'
import { Hint, Modal, Skeleton, fmtDate, toast, todayISO } from '../components/ui'
import Icon from '../components/Icon'
import { getToken } from '../lib/api'
import { revisionRequest } from './RevisionPanels'

interface Source {
  id: number
  file_id: number | null
  filename: string
  page: number
  location: string
  text: string
}

interface Practice {
  id: number
  question: string
  options: string[]
  sources: Source[]
  due: string
  version: number
  variant_of: number | null
  history?: (Result & { date: string })[]
}

interface Result {
  correct: boolean
  answer: number
  explanation: string
  diagnosis: string
  due: string
  used_hint?: boolean
  confidence?: number
}

type BusyAction = 'answer' | 'exam' | 'submit' | 'variant' | null
type StudyMode = 'bank' | 'ask'
type BankFilter = 'all' | 'review' | 'mastered'

const SUPPORTED_FILE = /\.(pdf|txt|docx|pptx)$/i

function Sources({ sources, courseId }: { sources: Source[]; courseId: number }) {
  const [message, setMessage] = useState('')
  return (
    <details className="source-accordion">
      <summary>
        <span><Icon name="file" /> 核对原文出处</span>
        <small>{sources.length} 个片段</small>
      </summary>
      <div className="source-list">
        {sources.map((source) => (
          <article className="source-card" key={source.id}>
            <div className="source-card-head">
              <strong>{source.filename}</strong>
              <span>{source.location} {source.page}</span>
            </div>
            <p>{source.text}</p>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              disabled={!source.file_id}
              onClick={async () => {
                const tab = window.open('', '_blank')
                try {
                  const response = await fetch('/api/courses/' + courseId + '/files/' + source.file_id, {
                    headers: { Authorization: 'Bearer ' + getToken() },
                  })
                  if (!response.ok) throw new Error('原文件无法打开，可能已被删除')
                  const url = URL.createObjectURL(await response.blob())
                  if (tab) {
                    tab.opener = null
                    tab.location.href = url + (source.location === '页' ? '#page=' + source.page : '')
                  }
                  setTimeout(() => URL.revokeObjectURL(url), 60000)
                } catch (error) {
                  tab?.close()
                  setMessage(error instanceof Error ? error.message : '打开失败')
                }
              }}
            >
              打开原文件
            </button>
          </article>
        ))}
      </div>
      {message && <p role="status" className="inline-error">{message}</p>}
    </details>
  )
}

export default function CourseStudy({ courseId }: { courseId: number }) {
  const [files, setFiles] = useState<{ id: number; filename: string }[]>([])
  const [selectedFileIds, setSelectedFileIds] = useState<number[]>([])
  const knownFileIds = useRef<number[]>([])
  const [practices, setPractices] = useState<Practice[]>([])
  const [mode, setMode] = useState<StudyMode>('bank')
  const [filter, setFilter] = useState<BankFilter>('all')
  const [fileId, setFileId] = useState('')
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState<{ answer: string; sources: Source[] } | null>(null)
  const [examTopic, setExamTopic] = useState('')
  const [examCount, setExamCount] = useState(5)
  const [examReport, setExamReport] = useState<{
    count: number
    skipped: { question?: string; reason: string }[]
    fallback?: boolean
    engine?: string
    note?: string
  } | null>(null)
  const [studyError, setStudyError] = useState('')
  const [choices, setChoices] = useState<Record<number, number>>({})
  const [confidence, setConfidence] = useState<Record<number, number>>({})
  const [hints, setHints] = useState<Record<number, boolean>>({})
  const [results, setResults] = useState<Record<number, Result>>({})
  const [resultModal, setResultModal] = useState<{ practice: Practice; result: Result } | null>(null)
  const [started, setStarted] = useState(Date.now())
  const [loading, setLoading] = useState(true)
  const [busyAction, setBusyAction] = useState<BusyAction>(null)
  const [message, setMessage] = useState('')
  const root = '/courses/' + courseId

  const supportedFiles = useMemo(
    () => files.filter((file) => SUPPORTED_FILE.test(file.filename)),
    [files],
  )
  const unsupportedCount = files.length - supportedFiles.length

  async function load() {
    try {
      const [attachments, exercises] = await Promise.all([
        revisionRequest(root + '/files'),
        revisionRequest(root + '/practice'),
      ])
      const nextFiles = Array.isArray(attachments) ? attachments : []
      const supportedIds = nextFiles
        .filter((file: { filename: string }) => SUPPORTED_FILE.test(file.filename))
        .map((file: { id: number }) => file.id)
      setFiles(nextFiles)
      if (!knownFileIds.current.length) {
        setSelectedFileIds(supportedIds)
      } else {
        const newlyAdded = supportedIds.filter((id: number) => !knownFileIds.current.includes(id))
        setSelectedFileIds((previous) => [
          ...new Set([
            ...previous.filter((id) => supportedIds.includes(id)),
            ...newlyAdded,
          ]),
        ])
      }
      knownFileIds.current = supportedIds
      setPractices(Array.isArray(exercises) ? exercises : [])
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '读取课程学习数据失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    const refresh = () => load()
    void refresh()
    window.addEventListener('course-files-updated', refresh)
    return () => window.removeEventListener('course-files-updated', refresh)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courseId])

  const stateOf = (practice: Practice): 'mastered' | 'review' => {
    const current = results[practice.id]
    if (current) {
      return current.correct && !current.used_hint && (current.confidence ?? 2) >= 2 ? 'mastered' : 'review'
    }
    const latest = practice.history?.[0]
    const independent = !!latest && latest.correct && !latest.used_hint && (latest.confidence ?? 2) >= 2
    return independent ? 'mastered' : 'review'
  }

  const bankStats = useMemo(() => {
    const today = todayISO()
    let mastered = 0
    let due = 0
    for (const practice of practices) {
      if (stateOf(practice) === 'mastered') mastered += 1
      if (practice.due <= today) due += 1
    }
    // stateOf 依赖会话内的 results，这里显式声明依赖以保持统计同步。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return { total: practices.length, mastered, review: practices.length - mastered, due }
  }, [practices, results])

  const visiblePractices = useMemo(() => {
    if (filter === 'all') return practices
    return practices.filter((practice) => stateOf(practice) === filter)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [practices, filter, results])

  const generateExam = async () => {
    if (busyAction) return
    if (!supportedFiles.length) {
      setMessage('请先在资料库上传 PDF、TXT、DOCX 或 PPTX 文件')
      return
    }
    if (!selectedFileIds.length) {
      setMessage('请至少选择一份用于出题的资料')
      return
    }
    setBusyAction('exam')
    setMessage('')
    setStudyError('')
    setExamReport(null)
    try {
      const res = await revisionRequest(root + '/review/generate', 'POST', {
        file_ids: selectedFileIds,
        topic: examTopic.trim(),
        count: examCount,
      })
      await load()
      setExamReport({
        count: res.count || res.created?.length || 0,
        skipped: res.skipped || [],
        fallback: !!res.fallback,
        engine: res.engine,
        note: res.note,
      })
      setFilter('review')
      const createdCount = res.count || res.created?.length || 0
      const notice = res.fallback
        ? `已用本地规则生成 ${createdCount} 道填空题`
        : `已生成 ${createdCount} 道复习题`
      setMessage(`${notice}，没有通过原文审核的题目不会加入题库`)
      toast(notice)
    } catch (error) {
      const detail = error instanceof Error ? error.message : '生成复习题失败，请换一个主题重试'
      setStudyError(detail)
      setMessage('')
    } finally {
      setBusyAction(null)
    }
  }

  const ask = async () => {
    if (!fileId || !question.trim() || busyAction) return
    setBusyAction('answer')
    setMessage('')
    setAnswer(null)
    try {
      const data = await revisionRequest(root + '/source-chat', 'POST', {
        file_id: Number(fileId),
        question: question.trim(),
      })
      setAnswer(data)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '回答失败，请稍后重试')
    } finally {
      setBusyAction(null)
    }
  }

  const submitPractice = async (practice: Practice) => {
    if (busyAction || choices[practice.id] === undefined) return
    setBusyAction('submit')
    setMessage('')
    try {
      const result: Result = await revisionRequest(root + '/practice/' + practice.id + '/answer', 'POST', {
        choice: choices[practice.id],
        confidence: confidence[practice.id] || 2,
        used_hint: hints[practice.id] || false,
        seconds: Math.min(86400, Math.round((Date.now() - started) / 1000)),
        version: practice.version,
        request_id: crypto.randomUUID(),
      })
      setResults((previous) => ({ ...previous, [practice.id]: result }))
      setResultModal({ practice, result })
      await load()
      window.dispatchEvent(new Event('learning-updated'))
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '提交失败，请稍后重试')
    } finally {
      setBusyAction(null)
    }
  }

  const generateVariant = async (practice: Practice) => {
    if (busyAction) return
    setBusyAction('variant')
    setMessage('')
    try {
      const res = await revisionRequest(root + '/practice/' + practice.id + '/variant', 'POST')
      await load()
      setMode('bank')
      setFilter('review')
      setResultModal(null)
      const notice = res.reused
        ? '这道题已有同考点变式题，已保留在题库中'
        : res.fallback
          ? '大模型不可用，已用本地规则生成 1 道填空题变式'
          : '已生成 1 道同考点变式题，加入复习题库'
      setMessage(notice)
      toast(notice)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '生成变式题失败，请稍后重试')
    } finally {
      setBusyAction(null)
    }
  }

  const resetPractice = (practiceId: number) => {
    setResults((previous) => {
      const next = { ...previous }
      delete next[practiceId]
      return next
    })
    setChoices((previous) => {
      const next = { ...previous }
      delete next[practiceId]
      return next
    })
    setStarted(Date.now())
  }

  if (loading) {
    return (
      <section className="course-study">
        <div className="study-loading-grid">
          <Skeleton lines={5} />
          <Skeleton lines={4} />
        </div>
      </section>
    )
  }

  return (
    <section className="course-study course-study-simple">
      <div className="panel-intro">
        <span className="tag primary">期末复习</span>
        <h2>从课程资料出题，到掌握为止</h2>
        <p>选择多份资料批量生成期末复习题；答错后生成同考点变式题，并按掌握程度安排下次复习。</p>
      </div>

      <div className="study-mode-tabs" role="tablist" aria-label="课程学习模式">
        <button
          role="tab"
          aria-selected={mode === 'bank'}
          className={mode === 'bank' ? 'active' : ''}
          onClick={() => setMode('bank')}
        >
          <b>期末复习题库</b>
          <span>{practices.length} 题</span>
        </button>
        <button
          role="tab"
          aria-selected={mode === 'ask'}
          className={mode === 'ask' ? 'active' : ''}
          onClick={() => setMode('ask')}
        >
          <b>资料问答</b>
          <span>带原文出处</span>
        </button>
      </div>

      {message && <p className="study-status" role="status">{message}</p>}

      {mode === 'ask' ? (
        <div className="study-card study-ask-only">
          <div className="study-card-head">
            <div>
              <span className="study-kicker">ASK YOUR MATERIALS</span>
              <h3>针对一份资料提问</h3>
            </div>
            <Hint text="后端会先检索资料片段，再验证模型引用的 source_ids 必须真实存在；引用不合法不会保存回答。" />
          </div>
          {supportedFiles.length === 0 ? (
            <div className="study-empty">
              <span className="empty-icon" aria-hidden="true"><Icon name="file" /></span>
              <div><b>还没有可用于问答的资料</b><p>请先在「资料库」上传 PDF、TXT、DOCX 或 PPTX。</p></div>
            </div>
          ) : (
            <>
              <div className="study-form-row">
                <label>
                  选择依据文件
                  <select value={fileId} onChange={(event) => { setFileId(event.target.value); setAnswer(null) }}>
                    <option value="">请选择资料文件</option>
                    {supportedFiles.map((file) => <option key={file.id} value={file.id}>{file.filename}</option>)}
                  </select>
                </label>
                <button
                  className="btn btn-ghost btn-sm"
                  type="button"
                  onClick={() => setQuestion('请概括这份资料的核心知识点，并标出重要概念之间的关系。')}
                >
                  填入示例问题
                </button>
              </div>
              <label>
                问题
                <textarea
                  rows={3}
                  maxLength={2000}
                  value={question}
                  onChange={(event) => setQuestion(event.target.value)}
                  placeholder="例如：这一章的核心概念是什么？请结合原文解释，并给出一个容易混淆的点。"
                />
              </label>
              <div className="study-actions">
                <button className="btn btn-primary" disabled={!fileId || !question.trim() || busyAction !== null} onClick={ask}>
                  {busyAction === 'answer' ? '正在检索并回答…' : '依据文件回答'}
                </button>
              </div>
            </>
          )}
          {busyAction === 'answer' && (
            <div className="study-inline-loading">
              <span className="thinking-dots"><i /><i /><i /></span>
              <Skeleton lines={4} />
            </div>
          )}
          {answer && (
            <article className="answer-card">
              <div className="answer-card-head">
                <div>
                  <span className="answer-avatar">AI</span>
                  <div><b>依据资料回答</b><small>已通过引用片段校验</small></div>
                </div>
                <span className="tag ok">出处已验证</span>
              </div>
              <p className="answer-copy">{answer.answer}</p>
              <Sources sources={answer.sources} courseId={courseId} />
            </article>
          )}
        </div>
      ) : (
        <>
          <div className="exam-stat-strip">
            <div><span>题库</span><b>{bankStats.total}</b><small>道复习题</small></div>
            <div><span>待复习</span><b>{bankStats.review}</b><small>未独立掌握</small></div>
            <div><span>已掌握</span><b>{bankStats.mastered}</b><small>独立且未看提示</small></div>
            <div><span>今日到期</span><b>{bankStats.due}</b><small>建议今天完成</small></div>
          </div>

          <div className="study-card exam-builder">
            <div className="study-card-head">
              <div>
                <span className="study-kicker">STEP 01 · 生成期末题</span>
                <h3>选择资料和范围，一次生成多道复习题</h3>
              </div>
              <Hint text="先按主题从资料中挑选覆盖不同页面的片段，再批量生成题目；每道题都必须通过原文引文审核才会入库。" />
            </div>
            {supportedFiles.length === 0 ? (
              <div className="study-empty">
                <span className="empty-icon" aria-hidden="true"><Icon name="file" /></span>
                <div>
                  <b>还没有可出题的资料</b>
                  <p>请先在「资料库」上传 PDF、TXT、DOCX 或 PPTX。生成后会先提取正文，再出题并核对原文。</p>
                </div>
              </div>
            ) : (
              <>
                <div className="exam-file-picker">
                  <div className="exam-picker-label">
                    <b>出题资料</b>
                    <button
                      type="button"
                      onClick={() => setSelectedFileIds(
                        selectedFileIds.length === supportedFiles.length ? [] : supportedFiles.map((file) => file.id),
                      )}
                    >
                      {selectedFileIds.length === supportedFiles.length ? '清空' : '全选'}
                    </button>
                  </div>
                  <div className="exam-file-chips">
                    {supportedFiles.map((file) => {
                      const selected = selectedFileIds.includes(file.id)
                      return (
                        <button
                          type="button"
                          key={file.id}
                          className={selected ? 'selected' : ''}
                          aria-pressed={selected}
                          onClick={() => setSelectedFileIds((previous) => (
                            selected ? previous.filter((id) => id !== file.id) : [...previous, file.id]
                          ))}
                        >
                          <Icon name="check" />
                          {file.filename}
                        </button>
                      )
                    })}
                  </div>
                  {unsupportedCount > 0 && (
                    <p className="study-helper-note">另有 {unsupportedCount} 个文件暂不支持出题（当前支持 PDF / TXT / DOCX / PPTX）。</p>
                  )}
                </div>
                <div className="exam-builder-row">
                  <label>
                    复习主题或范围 <span className="optional">选填，不填则覆盖全部资料</span>
                    <input
                      value={examTopic}
                      maxLength={500}
                      onChange={(event) => setExamTopic(event.target.value)}
                      placeholder="例如：第 3-5 章、期末重点、易混概念"
                    />
                  </label>
                  <label>
                    生成题量
                    <select value={examCount} onChange={(event) => setExamCount(Number(event.target.value))}>
                      <option value={3}>3 道 · 快速复习</option>
                      <option value={5}>5 道 · 标准练习</option>
                      <option value={8}>8 道 · 章节复习</option>
                      <option value={10}>10 道 · 期末冲刺</option>
                    </select>
                  </label>
                  <button
                    className="btn btn-primary"
                    disabled={busyAction !== null}
                    onClick={() => void generateExam()}
                  >
                    <Icon name="sparkle" />
                    {busyAction === 'exam' ? '正在出题并核对原文…' : `生成 ${examCount} 道复习题`}
                  </button>
                </div>
                {selectedFileIds.length === 0 && (
                  <p className="study-helper-note">未勾选具体文件时，默认使用全部支持格式的课程资料。</p>
                )}
                {studyError && <div className="study-error" role="alert">{studyError}</div>}
                {busyAction === 'exam' && (
                  <div className="exam-generation-progress">
                    <div><span className="thinking-dots"><i /><i /><i /></span><b>解析资料</b></div>
                    <div><span className="thinking-dots"><i /><i /><i /></span><b>批量出题</b></div>
                    <div><span className="thinking-dots"><i /><i /><i /></span><b>核对原文依据</b></div>
                  </div>
                )}
                {examReport && examReport.skipped.length > 0 && (
                  <details className="exam-skipped">
                    <summary>有 {examReport.skipped.length} 道题未通过审核（不会加入题库）</summary>
                    {examReport.skipped.map((item, index) => (
                      <p key={index}>{item.question || '未命名题目'}：{item.reason}</p>
                    ))}
                  </details>
                )}
                {examReport?.note && (
                  <div className={`exam-report-note${examReport.fallback ? ' fallback' : ' ok'}`}>
                    {examReport.note}
                  </div>
                )}
              </>
            )}
          </div>

          <div className="study-section-head">
            <div>
              <span className="study-kicker">STEP 02 · 复习题库</span>
              <h3>练习、查看解析与变式题</h3>
              <p>独立答对且未看提示，才计入“已掌握”；答错后可以生成同考点变式题巩固。</p>
            </div>
            <div className="bank-filter" role="tablist" aria-label="筛选题库">
              {([
                ['all', `全部 ${bankStats.total}`],
                ['review', `待复习 ${bankStats.review}`],
                ['mastered', `已掌握 ${bankStats.mastered}`],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  role="tab"
                  aria-selected={filter === key}
                  className={filter === key ? 'active' : ''}
                  onClick={() => setFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {visiblePractices.length === 0 ? (
            <div className="study-empty study-empty-large">
              <span className="empty-icon" aria-hidden="true"><Icon name="target" /></span>
              <div>
                <b>{practices.length === 0 ? '题库还是空的' : '这个筛选下没有题目'}</b>
                <p>
                  {practices.length === 0
                    ? '在上方选择课程资料和复习范围，生成第一批期末复习题。'
                    : '切换到“全部”查看其他题目。'}
                </p>
              </div>
            </div>
          ) : (
            <div className="practice-grid">
              {visiblePractices.map((practice, index) => {
                const chosen = choices[practice.id]
                const result = results[practice.id]
                const mastered = stateOf(practice) === 'mastered'
                const variantExists = practices.some((item) => item.variant_of === practice.id)
                return (
                  <article
                    className={`practice-card${result ? (result.correct ? ' is-correct' : ' is-wrong') : ''}`}
                    key={practice.id}
                  >
                    <div className="practice-head">
                      <span className="practice-index">
                        {practice.variant_of ? '错题变式' : `复习题 ${String(index + 1).padStart(2, '0')}`}
                        {mastered && <i>已掌握</i>}
                      </span>
                      <span className="due-chip">下次复习 · {fmtDate(practice.due)}</span>
                    </div>
                    <h3>{practice.question}</h3>
                    {!!practice.history?.length && (
                      <details className="history-accordion">
                        <summary>历史作答与诊断（{practice.history.length}）</summary>
                        {practice.history.map((attempt, attemptIndex) => (
                          <p key={attemptIndex}>
                            {attempt.date.slice(0, 10)} · {attempt.correct ? '答对' : '答错'} · {attempt.diagnosis} · 下次 {fmtDate(attempt.due)}
                          </p>
                        ))}
                      </details>
                    )}
                    <fieldset disabled={busyAction !== null || !!result}>
                      <legend>选择答案</legend>
                      <div className="practice-options">
                        {practice.options.map((option, optionIndex) => (
                          <label
                            className={`practice-option${chosen === optionIndex ? ' selected' : ''}${result && result.answer === optionIndex ? ' right' : ''}${result && chosen === optionIndex && !result.correct ? ' wrong' : ''}`}
                            key={optionIndex}
                          >
                            <input
                              type="radio"
                              name={'practice-' + practice.id}
                              checked={chosen === optionIndex}
                              onChange={() => setChoices((previous) => ({ ...previous, [practice.id]: optionIndex }))}
                            />
                            <span className="option-letter">{String.fromCharCode(65 + optionIndex)}</span>
                            <span>{option}</span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                    <div className="practice-controls">
                      <label>
                        作答信心
                        <select
                          value={confidence[practice.id] || 2}
                          onChange={(event) => setConfidence((previous) => ({ ...previous, [practice.id]: Number(event.target.value) }))}
                        >
                          <option value={1}>不确定</option>
                          <option value={2}>比较确定</option>
                          <option value={3}>很确定</option>
                        </select>
                      </label>
                      <label className="practice-check">
                        <input
                          type="checkbox"
                          checked={hints[practice.id] || false}
                          onChange={(event) => setHints((previous) => ({ ...previous, [practice.id]: event.target.checked }))}
                        />
                        <span>作答时参考了原文或提示</span>
                      </label>
                    </div>
                    <Sources sources={practice.sources} courseId={courseId} />
                    {!result ? (
                      <button
                        className="btn btn-primary practice-submit"
                        disabled={busyAction !== null || chosen === undefined}
                        onClick={() => void submitPractice(practice)}
                      >
                        {busyAction === 'submit' ? '正在诊断并安排复习…' : '提交作答并安排复习'}
                      </button>
                    ) : (
                      <div className={`practice-result-summary ${result.correct ? 'ok' : 'warn'}`}>
                        <div>
                          <b>{result.correct ? '答对了' : '需要再练'} · 正确选项 {String.fromCharCode(65 + result.answer)}</b>
                          <p>{result.diagnosis} · 下次复习 {fmtDate(result.due)}</p>
                        </div>
                        <button className="btn btn-sm btn-ghost" onClick={() => setResultModal({ practice, result })}>查看解析</button>
                        {(!result.correct || result.used_hint) && (
                          variantExists ? (
                            <span className="tag ok">已有变式题</span>
                          ) : (
                            <button
                              className="btn btn-sm btn-primary"
                              disabled={busyAction !== null}
                              onClick={() => void generateVariant(practice)}
                            >
                              生成变式题
                            </button>
                          )
                        )}
                        <button className="btn btn-sm btn-ghost" onClick={() => resetPractice(practice.id)}>重做</button>
                      </div>
                    )}
                  </article>
                )
              })}
            </div>
          )}
        </>
      )}

      {resultModal && (
        <Modal
          title={resultModal.result.correct ? '答对了，继续保持' : '这道题需要再练一次'}
          subtitle={`诊断结果 · 下次复习 ${fmtDate(resultModal.result.due)}`}
          onClose={() => setResultModal(null)}
          footer={
            <>
              <button className="btn btn-ghost" onClick={() => setResultModal(null)}>关闭</button>
              {(!resultModal.result.correct || resultModal.result.used_hint) && (
                practices.some((item) => item.variant_of === resultModal.practice.id) ? (
                  <span className="tag ok modal-variant-tag">同考点变式题已在题库中</span>
                ) : (
                  <button
                    className="btn btn-primary"
                    disabled={busyAction !== null}
                    onClick={() => void generateVariant(resultModal.practice)}
                  >
                    {busyAction === 'variant' ? '正在生成变式题…' : '生成同考点变式题'}
                  </button>
                )
              )}
            </>
          }
        >
          <div className={`modal-result ${resultModal.result.correct ? 'ok' : 'warn'}`}>
            <span className="modal-result-mark" aria-hidden="true">{resultModal.result.correct ? '✓' : '↻'}</span>
            <div>
              <b>正确选项：{String.fromCharCode(65 + resultModal.result.answer)}</b>
              <p>{resultModal.result.explanation}</p>
              <p className="modal-diagnosis">{resultModal.result.diagnosis} · 系统已安排下次复习日期。</p>
            </div>
          </div>
        </Modal>
      )}
    </section>
  )
}
