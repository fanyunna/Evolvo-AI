import { useEffect, useMemo, useState } from 'react'
import { Hint, Modal, Skeleton, fmtDate } from '../components/ui'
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
  history?: (Result & { date: string })[]
}

interface Result {
  correct: boolean
  answer: number
  explanation: string
  diagnosis: string
  due: string
}

type BusyAction = 'answer' | 'practice' | 'submit' | null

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
  const [fileId, setFileId] = useState('')
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState<{ answer: string; sources: Source[] } | null>(null)
  const [practices, setPractices] = useState<Practice[]>([])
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
    () => files.filter((file) => /\.(pdf|txt|docx|pptx)$/i.test(file.filename)),
    [files],
  )
  const unsupportedCount = files.length - supportedFiles.length

  async function load() {
    try {
      const [attachments, exercises] = await Promise.all([
        revisionRequest(root + '/files'),
        revisionRequest(root + '/practice'),
      ])
      setFiles(Array.isArray(attachments) ? attachments : [])
      setPractices(Array.isArray(exercises) ? exercises : [])
      setMessage('')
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

  const generatePractice = async () => {
    if (!fileId || !question.trim() || busyAction) return
    setBusyAction('practice')
    setMessage('')
    try {
      await revisionRequest(root + '/practice/generate', 'POST', {
        file_id: Number(fileId),
        question: question.trim(),
      })
      await load()
      setStarted(Date.now())
      setMessage('诊断题已生成：先独立作答，提交后再看解析与复习安排')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '生成练习失败，请换一个主题重试')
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
    <section className="course-study">
      <div className="panel-intro">
        <span className="tag primary">AI 学习闭环</span>
        <h2>资料问答与诊断练习</h2>
        <p>回答必须引用真实资料片段；出题后再由模型独立核对原文依据。答错或低信心作答，会自动进入后续复习安排。</p>
      </div>

      <div className="study-ask-grid">
        <div className="study-card study-ask-card">
          <div className="study-card-head">
            <div>
              <span className="study-kicker">STEP 01 · 有据问答</span>
              <h3>围绕资料提问，答案带出处</h3>
            </div>
            <Hint text="后端会先提取资料片段，再验证模型引用的 source_ids 必须真实存在；引用不合法会直接拒绝保存。" />
          </div>

          {supportedFiles.length === 0 ? (
            <div className="study-empty">
              <span className="empty-icon" aria-hidden="true"><Icon name="file" /></span>
              <div>
                <b>还没有可用于问答的资料</b>
                <p>请先在「资料库」上传 PDF、TXT、DOCX 或 PPTX。XLSX 与图片会保存，但暂不参与资料问答。</p>
              </div>
            </div>
          ) : (
            <>
              <div className="study-form-row">
                <label>
                  选择依据文件
                  <select value={fileId} onChange={(event) => { setFileId(event.target.value); setAnswer(null) }}>
                    <option value="">请选择资料文件</option>
                    {supportedFiles.map((file) => (
                      <option key={file.id} value={file.id}>{file.filename}</option>
                    ))}
                  </select>
                </label>
                <button className="btn btn-ghost btn-sm" type="button" onClick={() => setQuestion('请概括这份资料的核心知识点，并标出重要概念之间的关系。')}>
                  填入示例问题
                </button>
              </div>
              {unsupportedCount > 0 && (
                <p className="study-helper-note">另有 {unsupportedCount} 个文件暂不支持资料问答（当前支持 PDF / TXT / DOCX / PPTX）。</p>
              )}
              <label>
                问题或诊断练习主题
                <textarea
                  rows={3}
                  maxLength={2000}
                  value={question}
                  onChange={(event) => setQuestion(event.target.value)}
                  placeholder="例如：这一章的核心概念是什么？请结合原文解释，并给出一个容易混淆的点。"
                />
              </label>
              <div className="study-actions">
                <button
                  className="btn btn-primary"
                  disabled={!fileId || !question.trim() || busyAction !== null}
                  onClick={ask}
                >
                  {busyAction === 'answer' ? '正在检索并回答…' : '依据文件回答'}
                </button>
                <button
                  className="btn btn-soft"
                  disabled={!fileId || !question.trim() || busyAction !== null}
                  onClick={generatePractice}
                >
                  {busyAction === 'practice' ? '正在出题并审核…' : '生成诊断练习'}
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
                  <div>
                    <b>依据资料回答</b>
                    <small>已通过引用片段校验</small>
                  </div>
                </div>
                <span className="tag ok">出处已验证</span>
              </div>
              <p className="answer-copy">{answer.answer}</p>
              <Sources sources={answer.sources} courseId={courseId} />
            </article>
          )}
        </div>

        <aside className="study-card study-guide-card">
          <span className="study-kicker">HOW IT WORKS</span>
          <h3>一道题的四步闭环</h3>
          <ol className="study-guide-list">
            <li><b>检索</b><span>资料切块后按关键词相关性取前 6 段</span></li>
            <li><b>回答</b><span>模型只基于给定片段作答并返回引用编号</span></li>
            <li><b>审核</b><span>出题后第二次调用模型核对原文引文</span></li>
            <li><b>复习</b><span>独立答对延长间隔，否则安排次日重练</span></li>
          </ol>
          <div className="study-guide-note">
            <b>答辩关键词</b>
            <span>轻量 RAG · 引用校验 · 二次审核 · 间隔重复</span>
          </div>
        </aside>
      </div>

      <div className="study-section-head">
        <div>
          <span className="study-kicker">STEP 02 · 诊断练习</span>
          <h3>练习与复习安排</h3>
          <p>独立且有信心答对后延长间隔；答错、看提示或低信心作答会安排次日复习，规则排程上限 30 天。</p>
        </div>
        <Hint text="间隔规则：正确 + 未使用提示 + 信心至少 2 视为独立答对，间隔按 2 倍增长并封顶 30 天；其余情况次日复习。同一请求有幂等保护。" />
      </div>

      {busyAction === 'practice' && (
        <div className="practice-loading">
          <span className="thinking-dots"><i /><i /><i /></span>
          <b>正在生成题目并独立核对原文依据…</b>
          <Skeleton lines={4} />
        </div>
      )}

      {practices.length === 0 && busyAction !== 'practice' ? (
        <div className="study-empty study-empty-large">
          <span className="empty-icon" aria-hidden="true"><Icon name="target" /></span>
          <div>
            <b>还没有诊断练习</b>
            <p>在上方选择资料并输入主题，点击「生成诊断练习」。系统会先生成题目，再核对标准答案是否有原文支持。</p>
          </div>
        </div>
      ) : (
        <div className="practice-grid">
          {practices.map((practice, practiceIndex) => {
            const chosen = choices[practice.id]
            const result = results[practice.id]
            return (
              <article
                className={`practice-card${result ? (result.correct ? ' is-correct' : ' is-wrong') : ''}`}
                key={practice.id}
              >
                <div className="practice-head">
                  <span className="practice-index">诊断题 {String(practiceIndex + 1).padStart(2, '0')}</span>
                  <span className="due-chip">下次复习 · {fmtDate(practice.due)}</span>
                </div>
                <h3>{practice.question}</h3>
                {!!practice.history?.length && (
                  <details className="history-accordion">
                    <summary>历史作答与诊断（{practice.history.length}）</summary>
                    {practice.history.map((attempt, index) => (
                      <p key={index}>
                        {attempt.date.slice(0, 10)} · {attempt.correct ? '答对' : '答错'} · {attempt.diagnosis} · 下次 {fmtDate(attempt.due)}
                      </p>
                    ))}
                  </details>
                )}
                <fieldset disabled={busyAction !== null || !!result}>
                  <legend>选择你认为正确的选项</legend>
                  <div className="practice-options">
                    {practice.options.map((option, index) => (
                      <label
                        className={`practice-option${chosen === index ? ' selected' : ''}${result && result.answer === index ? ' right' : ''}${result && chosen === index && !result.correct ? ' wrong' : ''}`}
                        key={index}
                      >
                        <input
                          type="radio"
                          name={'practice-' + practice.id}
                          checked={chosen === index}
                          onChange={() => setChoices((previous) => ({ ...previous, [practice.id]: index }))}
                        />
                        <span className="option-letter">{String.fromCharCode(65 + index)}</span>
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
                    <span>作答时参考了资料或提示</span>
                  </label>
                </div>
                <Sources sources={practice.sources} courseId={courseId} />
                {!result ? (
                  <button
                    className="btn btn-primary practice-submit"
                    disabled={busyAction !== null || chosen === undefined}
                    onClick={() => submitPractice(practice)}
                  >
                    {busyAction === 'submit' ? '正在诊断并安排复习…' : '提交作答并安排复习'}
                  </button>
                ) : (
                  <div className={`practice-result-summary ${result.correct ? 'ok' : 'warn'}`}>
                    <div>
                      <b>{result.correct ? '答对了' : '需要再练'} · 正确选项 {String.fromCharCode(65 + result.answer)}</b>
                      <p>{result.diagnosis} · 下次复习 {fmtDate(result.due)}</p>
                    </div>
                    <button
                      className="btn btn-sm btn-ghost"
                      onClick={() => setResultModal({ practice, result })}
                    >
                      查看解析
                    </button>
                    <button className="btn btn-sm btn-ghost" onClick={() => resetPractice(practice.id)}>
                      重新练习
                    </button>
                  </div>
                )}
              </article>
            )
          })}
        </div>
      )}

      {message && <p className="study-status" role="status">{message}</p>}

      {resultModal && (
        <Modal
          title={resultModal.result.correct ? '答对了，继续保持' : '这道题需要再练一次'}
          subtitle={`诊断结果 · 下次复习 ${fmtDate(resultModal.result.due)}`}
          onClose={() => setResultModal(null)}
          footer={
            <button className="btn btn-primary" onClick={() => setResultModal(null)}>
              知道了
            </button>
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
