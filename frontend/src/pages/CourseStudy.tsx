import { useEffect, useMemo, useRef, useState } from 'react'
import { Hint, Modal, Skeleton, fmtDate, toast, todayISO } from '../components/ui'
import Icon from '../components/Icon'
import { getToken } from '../lib/api'
import { submitPracticeBatches, type PracticeRequest } from '../lib/practiceBatches'
import { revisionRequest } from './RevisionPanels'
import PracticeNoteModal, { PracticeNoteThumbs, type PracticeNoteData } from './PracticeNote'

interface Source {
  id: number
  file_id: number | null
  filename: string
  page: number
  location: string
  text: string
}

type QuestionKind = 'choice' | 'truefalse' | 'blank' | 'short' | 'experiment'

interface Practice {
  id: number
  question: string
  options: string[]
  kind?: QuestionKind
  kind_label?: string
  answer_text?: string | null
  keywords?: string[]
  sources: Source[]
  due: string
  version: number
  variant_of: number | null
  attempt_count?: number
  wrong_count?: number
  ever_wrong?: boolean
  history?: (Result & { date: string })[]
  note?: PracticeNoteData | null
}

interface Result {
  correct: boolean
  answer: number | string
  explanation: string
  diagnosis: string
  due: string
  kind?: QuestionKind
  kind_label?: string
  hit_keywords?: string[]
  used_hint?: boolean
  confidence?: number
  choice?: number
  my_answer?: string
  seconds?: number
}

interface ExportItem {
  question: string
  options: string[]
  kind?: QuestionKind
  kind_label?: string
  keywords?: string[]
  correct: number | null
  answer: string
  explanation: string
  sources: Source[]
  due: string
  mastery: MasteryState
  wrong_count: number
  attempt_count: number
  variant_of: number | null
  due_today: boolean
  history: (Result & { date: string })[]
  note?: PracticeNoteData | null
}
interface ExportData {
  course_name: string
  scope: string
  total: number
  items: ExportItem[]
}
const EXPORT_SCOPE_LABEL: Record<BankFilter, string> = {
  all: '全部题库', wrong: '错题本', review: '待复习', mastered: '已掌握',
}

const LETTERS = 'ABCDEFGH'

const KIND_LABEL: Record<QuestionKind, string> = {
  choice: '选择题', truefalse: '判断题', blank: '填空题', short: '简答题', experiment: '实验题',
}
function isObjective(kind?: QuestionKind): boolean {
  return kind === 'choice' || kind === 'truefalse' || !kind
}
function kindLabel(kind?: QuestionKind): string {
  return (kind && KIND_LABEL[kind]) || '选择题'
}
/** 统一格式化正确答案：客观题显示选项字母+文本，主观题显示采分关键词+参考答案文本。 */
function formatAnswer(item: { kind?: QuestionKind; options: string[]; correct: number | null; answer: string; keywords?: string[] }): string {
  const kind = item.kind || 'choice'
  if (isObjective(kind)) {
    const idx = typeof item.correct === 'number' ? item.correct : -1
    return `${LETTERS[idx] || '?'}. ${item.answer || item.options[idx] || ''}`
  }
  const keys = item.keywords?.length ? `（采分点：${item.keywords.join('、')}）` : ''
  return `${item.answer || '见解析'}${keys}`
}

function buildPracticeMarkdown(data: ExportData, scopeLabel: string): string {
  const lines: string[] = []
  lines.push(`# ${data.course_name} · 复习题库（${scopeLabel}）`, '')
  lines.push(`> 导出时间：${new Date().toLocaleString('zh-CN')}　共 ${data.total} 题　下次复习日期由系统按掌握度安排`, '')
  lines.push('---', '')
  data.items.forEach((item, index) => {
    const stateLabel = MASTERY_LABEL[item.mastery] || item.mastery
    const flags = [kindLabel(item.kind), stateLabel]
    if (item.wrong_count > 0) flags.push(`曾答错 ${item.wrong_count} 次`)
    lines.push(`## ${index + 1}. [${kindLabel(item.kind)}] ${item.question}`, '')
    lines.push(`> ${flags.join(' · ')}　下次复习：${fmtDate(item.due)}${item.due_today ? '（今日到期）' : ''}`, '')
    if (isObjective(item.kind)) item.options.forEach((option, i) => lines.push(`- ${LETTERS[i]}. ${option}`))
    lines.push('', `**正确答案：${formatAnswer(item)}**`, '')
    lines.push(`**解析：** ${item.explanation}`, '')
    if (item.sources?.length) {
      lines.push('**原文出处：**')
      item.sources.forEach((source) => {
        const loc = `${source.filename || '资料'} · ${source.location || ''}${source.page ? ` ${source.page}` : ''}`.trim()
        lines.push(`- ${loc}${source.text ? `：${source.text.replace(/\s+/g, ' ').slice(0, 160)}` : ''}`)
      })
      lines.push('')
    }
    const noteContent = item.note?.content?.trim()
    const noteImages = item.note?.images ?? []
    if (noteContent || noteImages.length) {
      lines.push('**我的做题笔记 / 错因与感悟：**', '')
      if (noteContent) lines.push(noteContent, '')
      noteImages.forEach((image) => {
        const dataUrl = item.note?.imageData?.[image.id]
        const name = (image.filename || '做题图片').replace(/[[\]]/g, '')
        if (dataUrl) lines.push(`![${name}](${dataUrl})`, '')
        else lines.push(`- 图片：${name}`, '')
      })
      lines.push('')
    }
    if (item.history?.length) {
      lines.push('<details><summary>错题与作答记录</summary>', '')
      item.history.forEach((h) => {
        const myAnswer = typeof h.my_answer === 'string' && h.my_answer
          ? `我的作答「${h.my_answer.slice(0, 60)}」`
          : (typeof h.choice === 'number' ? `我的选择 ${LETTERS[h.choice]}` : '')
        const correctAnswer = typeof h.answer === 'number' ? `正确选项 ${LETTERS[h.answer]}` : `参考答案 ${h.answer}`
        const parts = [
          h.date.slice(0, 10),
          h.correct ? '答对' : '答错',
          myAnswer,
          correctAnswer,
          h.hit_keywords?.length ? `命中采分点 ${h.hit_keywords.join('、')}` : '',
          h.used_hint ? '参考了提示' : '',
          h.diagnosis || '',
          `下次 ${fmtDate(h.due)}`,
        ].filter(Boolean)
        lines.push(`- ${parts.join(' · ')}`)
      })
      lines.push('', '</details>', '')
    }
    lines.push('---', '')
  })
  return lines.join('\n')
}

async function fetchNoteImageDataUrl(courseId: number, noteId: number, imageId: string): Promise<string> {
  const response = await fetch(`/api/courses/${courseId}/notes/${noteId}/images/${imageId}`, {
    headers: { Authorization: 'Bearer ' + getToken() },
  })
  if (!response.ok) throw new Error('图片读取失败')
  const blob = await response.blob()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('图片读取失败'))
    reader.readAsDataURL(blob)
  })
}

async function enrichExportImages(courseId: number, data: ExportData): Promise<ExportData> {
  const items = await Promise.all(data.items.map(async (item) => {
    const note = item.note
    if (!note || !note.images?.length) return item
    const imageData: Record<string, string> = {}
    await Promise.all(note.images.map(async (image) => {
      try {
        imageData[image.id] = await fetchNoteImageDataUrl(courseId, note.id, image.id)
      } catch {
        // 单张图片读取失败不阻断整体导出，导出内容会保留图片文件名。
      }
    }))
    return { ...item, note: { ...note, imageData } }
  }))
  return { ...data, items }
}

function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c))
}

function openPrintPage(data: ExportData, scopeLabel: string) {
  const esc = escapeHtml
  const cards = data.items.map((item, index) => {
    const stateLabel = MASTERY_LABEL[item.mastery] || item.mastery
    const flags = [kindLabel(item.kind), stateLabel]
    if (item.wrong_count > 0) flags.push(`曾答错 ${item.wrong_count} 次`)
    const options = isObjective(item.kind)
      ? item.options.map((option, i) =>
          `<li class="${i === item.correct ? 'right' : ''}"><b>${LETTERS[i]}.</b> ${esc(option)}${i === item.correct ? ' ✓' : ''}</li>`).join('')
      : ''
    const sources = item.sources?.length
      ? `<div class="src"><b>原文出处</b>${item.sources.map((s) => `<div>${esc(s.filename || '资料')} · ${esc(s.location || '')}${s.page ? ' ' + s.page : ''}${s.text ? '<br><span>' + esc(s.text.replace(/\s+/g, ' ').slice(0, 180)) + '</span>' : ''}</div>`).join('')}</div>`
      : ''
    const history = item.history?.length
      ? `<div class="hist"><b>错题与作答记录</b>${item.history.map((h) => {
          const myAnswer = typeof h.my_answer === 'string' && h.my_answer
            ? `我的作答「${h.my_answer.slice(0, 60)}」`
            : (typeof h.choice === 'number' ? `我的选择 ${LETTERS[h.choice]}` : '')
          const correctAnswer = typeof h.answer === 'number' ? `正确选项 ${LETTERS[h.answer]}` : `参考答案 ${h.answer}`
          const parts = [
            h.date.slice(0, 10), h.correct ? '答对' : '答错', myAnswer, correctAnswer,
            h.hit_keywords?.length ? `命中采分点 ${h.hit_keywords.join('、')}` : '',
            h.used_hint ? '参考了提示' : '', h.diagnosis || '', `下次 ${fmtDate(h.due)}`,
          ].filter(Boolean)
          return `<div>${esc(parts.join(' · '))}</div>`
        }).join('')}</div>`
      : ''
    const noteContent = item.note?.content || ''
    const noteImages = (item.note?.images ?? []).map((image) => {
      const src = item.note?.imageData?.[image.id]
      return src
        ? `<figure><img src="${src}" alt="${esc(image.filename)}" /><figcaption>${esc(image.filename)}</figcaption></figure>`
        : `<div>图片：${esc(image.filename)}</div>`
    }).join('')
    const note = noteContent.trim() || noteImages
      ? `<div class="note"><b>我的做题笔记 / 错因与感悟</b>${noteContent.trim() ? `<p>${esc(noteContent)}</p>` : ''}${noteImages}</div>`
      : ''
    const answerHtml = isObjective(item.kind) ? `${LETTERS[item.correct as number] || '?'}. ${esc(item.answer)}` : esc(formatAnswer(item))
    return `<article class="card"><div class="meta">${index + 1}. [${esc(kindLabel(item.kind))}] ${esc(item.question)}<span class="flags">${esc(flags.join(' · '))}　下次复习 ${esc(fmtDate(item.due))}${item.due_today ? '（今日到期）' : ''}</span></div>${options ? `<ol class="opts">${options}</ol>` : ''}<p class="answer"><b>正确答案：${answerHtml}</b></p><p class="exp"><b>解析：</b>${esc(item.explanation)}</p>${sources}${note}${history}</article>`
  }).join('')
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${esc(data.course_name)} · 复习题库（${esc(scopeLabel)}）</title><style>
    @page{size:A4;margin:16mm}body{font-family:"Microsoft YaHei","PingFang SC",sans-serif;color:#1f2733;line-height:1.6;margin:0}
    h1{font-size:20px;margin:0 0 4px}h2.sub{font-size:12px;font-weight:400;color:#667;margin:0 0 16px;padding-bottom:10px;border-bottom:2px solid #2f7d6e}
    .card{break-inside:avoid;page-break-inside:avoid;border:1px solid #e3e8ee;border-radius:8px;padding:12px 14px;margin:0 0 12px}
    .meta{font-weight:700;font-size:14px;margin-bottom:8px}.flags{display:block;font-weight:400;font-size:11px;color:#778;margin-top:2px}
    .opts{margin:6px 0 10px;padding-left:22px}.opts li{margin:2px 0}.opts li.right{color:#1a7f5a;font-weight:700}
    .answer,.exp{margin:4px 0;font-size:13px}.exp{color:#444}
    .src,.hist{margin-top:8px;padding:8px 10px;background:#f6f8fa;border-radius:6px;font-size:11px;color:#555}
    .src b,.hist b{display:block;color:#2f7d6e;margin-bottom:3px}.src div,.hist div{margin:2px 0}.src span{color:#889}
    .note{margin-top:8px;padding:8px 10px;background:#fffaf2;border:1px solid #f0e2c8;border-radius:6px;font-size:12px;color:#444}
    .note b{display:block;color:#9a6b1f;margin-bottom:3px}.note p{margin:0 0 6px;white-space:pre-wrap}
    .note figure{margin:6px 0;break-inside:avoid;page-break-inside:avoid}.note img{max-width:100%;max-height:260px;border-radius:4px;border:1px solid #e5e0d5}
    .note figcaption{font-size:10px;color:#888}
    .no-print{position:fixed;top:10px;right:10px}@media print{.no-print{display:none}}
  </style></head><body><button class="no-print" onclick="window.print()">打印 / 另存为 PDF</button><h1>${esc(data.course_name)} · 复习题库（${esc(scopeLabel)}）</h1><h2 class="sub">共 ${data.total} 题　导出时间 ${esc(new Date().toLocaleString('zh-CN'))}　下次复习日期由系统按掌握度安排</h2>${cards}</body></html>`
  const win = window.open('', '_blank')
  if (!win) return null
  win.document.open()
  win.document.write(html)
  win.document.close()
  return win
}

type BusyAction = 'answer' | 'exam' | 'submit' | 'variant' | null
type StudyMode = 'bank' | 'ask'
type BankFilter = 'all' | 'wrong' | 'review' | 'mastered'
type MasteryState = 'untouched' | 'exposed' | 'practicing' | 'mastered'
const MASTERY_LABEL: Record<MasteryState, string> = {
  untouched: '未接触', exposed: '已接触', practicing: '练习中', mastered: '已掌握',
}

const SUPPORTED_FILE = /\.(pdf|txt|docx|pptx)$/i

async function openSourceFile(source: Source, courseId: number): Promise<void> {
  if (!source.file_id) return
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
    throw error
  }
}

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
                try {
                  await openSourceFile(source, courseId)
                } catch (error) {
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

function CitedAnswer({ text, sources, courseId }: { text: string; sources: Source[]; courseId: number }) {
  const [error, setError] = useState('')
  const parts = text.split(/(\[\d+\])/g)
  return (
    <>
      <p className="answer-copy">
        {parts.map((part, index) => {
          const match = /^\[(\d+)\]$/.exec(part)
          if (!match) return <span key={index}>{part}</span>
          const n = Number(match[1])
          const source = sources[n - 1]
          if (!source) return <span key={index}>{part}</span>
          return (
            <button
              type="button"
              key={index}
              className="cite-mark"
              title={`${source.filename} · ${source.location}${source.page}`}
              disabled={!source.file_id}
              onClick={async () => {
                try {
                  await openSourceFile(source, courseId)
                } catch (e) {
                  setError(e instanceof Error ? e.message : '打开失败')
                }
              }}
            >
              {n}
            </button>
          )
        })}
      </p>
      {error && <p role="status" className="inline-error">{error}</p>}
    </>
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
  const [examKinds, setExamKinds] = useState<QuestionKind[]>([])  // 空=混合全部题型
  const [examReport, setExamReport] = useState<{
    count: number
    skipped: { question?: string; reason: string }[]
    fallback?: boolean
    engine?: string
    note?: string
  } | null>(null)
  const [studyError, setStudyError] = useState('')
  const [choices, setChoices] = useState<Record<number, number>>({})
  const [textAnswers, setTextAnswers] = useState<Record<number, string>>({})
  const [confidence, setConfidence] = useState<Record<number, number>>({})
  const [hints, setHints] = useState<Record<number, boolean>>({})
  const [results, setResults] = useState<Record<number, Result>>({})
  const pendingRequests = useRef(new Map<number, PracticeRequest>())
  const [resultModal, setResultModal] = useState<{ practice: Practice; result: Result } | null>(null)
  const [started, setStarted] = useState(Date.now())
  const [loading, setLoading] = useState(true)
  const [busyAction, setBusyAction] = useState<BusyAction>(null)
  const [message, setMessage] = useState('')
  const [exportScope, setExportScope] = useState<BankFilter>('all')
  const [exportBusy, setExportBusy] = useState<'md' | 'pdf' | null>(null)
  const [noteEditor, setNoteEditor] = useState<Practice | null>(null)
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

  const stateOf = (practice: Practice): MasteryState => {
    // history 按时间倒序（[0] 为最近一次）。会话内新作答优先。
    const current = results[practice.id]
    const latest = current ?? practice.history?.[0]
    if (!latest) return 'untouched'
    const independent = latest.correct && !latest.used_hint && (latest.confidence ?? 2) >= 2
    if (independent) return 'mastered'
    // 看提示答对 / 低信心答对 / 答错：至少已接触。
    // 连续两次及以上作答仍未独立掌握 → 练习中；首次作答 → 已接触。
    // 提交后会重新拉取题库，服务端总数已包含本次作答。
    const attempts = practice.attempt_count ?? practice.history?.length ?? 0
    return attempts >= 2 ? 'practicing' : 'exposed'
  }

  const isWrong = (practice: Practice): boolean =>
    !!practice.ever_wrong || results[practice.id]?.correct === false

  const bankStats = useMemo(() => {
    const today = todayISO()
    const states: Record<MasteryState, number> = { untouched: 0, exposed: 0, practicing: 0, mastered: 0 }
    let due = 0
    let wrong = 0
    for (const practice of practices) {
      states[stateOf(practice)] += 1
      if (practice.due <= today) due += 1
      if (isWrong(practice)) wrong += 1
    }
    // stateOf / isWrong 依赖会话内的 results，这里显式声明依赖以保持统计同步。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return { total: practices.length, ...states, review: practices.length - states.mastered, due, wrong }
  }, [practices, results])

  const visiblePractices = useMemo(() => {
    if (filter === 'all') return practices
    if (filter === 'wrong') return practices.filter(isWrong)
    if (filter === 'mastered') return practices.filter((p) => stateOf(p) === 'mastered')
    return practices.filter((p) => stateOf(p) !== 'mastered')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [practices, filter, results])

  const exportBank = async (format: 'md' | 'pdf') => {
    if (exportBusy) return
    setExportBusy(format)
    setMessage('')
    try {
      const raw = await revisionRequest(root + '/practice/export?scope=' + exportScope) as ExportData
      const data = await enrichExportImages(courseId, raw)
      const label = EXPORT_SCOPE_LABEL[exportScope]
      const stamp = new Date().toISOString().slice(0, 10)
      if (data.total === 0) {
        toast('当前范围没有可导出的题目')
        return
      }
      if (format === 'md') {
        const markdown = buildPracticeMarkdown(data, label)
        downloadFile(`复习题库-${data.course_name}-${label}-${stamp}.md`, markdown, 'text/markdown;charset=utf-8')
      } else {
        const win = openPrintPage(data, label)
        if (!win) {
          toast('弹窗被拦截，请允许本站弹出窗口后重试')
          return
        }
        win.focus()
        toast('在打印窗口选择“另存为 PDF”即可保存')
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '导出失败，请稍后重试')
    } finally {
      setExportBusy(null)
    }
  }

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
        kinds: examKinds.length ? examKinds : undefined,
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
      const labels = new Set((res.created ?? []).map((p: Practice) => kindLabel(p.kind)))
      const questionType = labels.size === 1 ? [...labels][0] : '复习题'
      const notice = res.fallback
        ? `已用本地规则生成 ${createdCount} 道${questionType}`
        : `已生成 ${createdCount} 道${questionType}`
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

  // 已作答（客观题选中选项 / 主观题填写文字）、但尚未提交的题目。
  const isAnswered = (p: Practice) => isObjective(p.kind)
    ? choices[p.id] !== undefined
    : (textAnswers[p.id] ?? '').trim().length > 0
  const pendingPractices = useMemo(
    () => practices.filter((p) => isAnswered(p) && !results[p.id]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [practices, choices, textAnswers, results],
  )

  const submitAll = async () => {
    if (busyAction || pendingPractices.length === 0) return
    const seconds = Math.min(86400, Math.round((Date.now() - started) / 1000))
    setBusyAction('submit')
    setMessage('')
    let saved = 0
    let notice = ''
    try {
      const items = pendingPractices.map((p) => ({
        practice_id: p.id,
        choice: isObjective(p.kind) ? choices[p.id] : undefined,
        answer: isObjective(p.kind) ? undefined : (textAnswers[p.id] ?? '').trim(),
        confidence: confidence[p.id] || 2,
        used_hint: hints[p.id] || false,
        seconds,
        version: p.version,
      }))
      await submitPracticeBatches<Result>(
        items, pendingRequests.current,
        (batch) => revisionRequest(root + '/practice/answer-batch', 'POST', { items: batch }),
        (results) => {
          saved += Object.keys(results).length
          setResults((previous) => ({ ...previous, ...results }))
        },
      )
      const failed = items.length - saved
      notice = `已提交 ${saved} 道题并安排复习${failed ? `，${failed} 道未提交，请核对后重试` : ''}`
      if (saved) toast(`已提交 ${saved} 道题`)
    } catch (error) {
      const reason = error instanceof Error ? error.message : '提交中断'
      notice = `${reason}。已确认保存 ${saved} 道，剩余 ${pendingPractices.length - saved} 道可直接重试`
    } finally {
      await load()
      setMessage(notice)
      if (saved) window.dispatchEvent(new Event('learning-updated'))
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
          ? `已用本地规则生成 1 道${kindLabel(res.kind)}变式`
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
    setTextAnswers((previous) => {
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
              <CitedAnswer text={answer.answer} sources={answer.sources} courseId={courseId} />
              <Sources sources={answer.sources} courseId={courseId} />
            </article>
          )}
        </div>
      ) : (
        <>
          <div className="exam-stat-strip">
            <div><span>题库</span><b>{bankStats.total}</b><small>道复习题</small></div>
            <div><span>错题本</span><b>{bankStats.wrong}</b><small>答错过</small></div>
            <div><span>待复习</span><b>{bankStats.review}</b><small>未独立掌握</small></div>
            <div><span>已掌握</span><b>{bankStats.mastered}</b><small>独立且未看提示</small></div>
          </div>

          <div className="bank-export-bar">
            <span className="bank-export-label"><Icon name="file" /> 导出题库 / 错题记录</span>
            <label className="bank-export-scope">
              范围
              <select value={exportScope} onChange={(event) => setExportScope(event.target.value as BankFilter)}>
                <option value="all">全部题库（{bankStats.total}）</option>
                <option value="wrong">错题本（{bankStats.wrong}）</option>
                <option value="review">待复习（{bankStats.review}）</option>
                <option value="mastered">已掌握（{bankStats.mastered}）</option>
              </select>
            </label>
            <button className="btn btn-sm btn-ghost" disabled={exportBusy !== null} onClick={() => void exportBank('md')}>
              {exportBusy === 'md' ? '导出中…' : '导出 Markdown'}
            </button>
            <button className="btn btn-sm btn-ghost" disabled={exportBusy !== null} onClick={() => void exportBank('pdf')}>
              {exportBusy === 'pdf' ? '导出中…' : '导出 PDF'}
            </button>
            <small>导出内容含答案、解析、原文出处与我的做题笔记（含图片）</small>
          </div>
          {message && <p role="status" className="inline-error">{message}</p>}

          <div className="mastery-strip">
            {(['untouched', 'exposed', 'practicing', 'mastered'] as MasteryState[]).map((state) => (
              <span className={`mastery-${state}`} key={state}>
                <i />{MASTERY_LABEL[state]} {bankStats[state]}
              </span>
            ))}
            <small>看提示答对不升级为已掌握，连续作答仍未独立通过会停留在练习中</small>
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
                  {selectedFileIds.length > 8 && (
                    <p className="study-helper-note">已选 {selectedFileIds.length} 份资料，系统会自动取其中前 8 份用于出题。</p>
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
                  <div className="exam-kind-picker">
                    <span>题型 <small>不选时由模型决定。本地出题支持选择、判断、填空，默认选择题。</small></span>
                    <div className="exam-kind-options">
                      {(Object.keys(KIND_LABEL) as QuestionKind[]).map((kind) => (
                        <label key={kind} className={`exam-kind${examKinds.includes(kind) ? ' active' : ''}`}>
                          <input
                            type="checkbox"
                            checked={examKinds.includes(kind)}
                            onChange={() => setExamKinds((previous) =>
                              previous.includes(kind) ? previous.filter((k) => k !== kind) : [...previous, kind])}
                          />
                          {KIND_LABEL[kind]}
                        </label>
                      ))}
                    </div>
                  </div>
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
                ['wrong', `错题本 ${bankStats.wrong}`],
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
                const mastery = stateOf(practice)
                const variantExists = practices.some((item) => item.variant_of === practice.id)
                return (
                  <article
                    className={`practice-card${result ? (result.correct ? ' is-correct' : ' is-wrong') : ''}`}
                    key={practice.id}
                  >
                    <div className="practice-head">
                      <span className="practice-index">
                        {practice.variant_of ? '错题变式' : `复习题 ${String(index + 1).padStart(2, '0')}`}
                        <i className="kind-chip">{practice.kind_label || kindLabel(practice.kind)}</i>
                        <i className={`mastery-${mastery}`}>{MASTERY_LABEL[mastery]}</i>
                        {isWrong(practice) && <i className="wrong-chip">错题</i>}
                      </span>
                      <span className="due-chip">下次复习 · {fmtDate(practice.due)}</span>
                    </div>
                    <h3>{practice.question}</h3>
                    {!!practice.history?.length && (
                      <details className="history-accordion">
                        <summary>
                          错题与作答记录（共作答 {practice.attempt_count ?? practice.history.length} 次
                          {practice.wrong_count ? ` · 答错 ${practice.wrong_count} 次` : ''}
                          {(practice.attempt_count ?? 0) > practice.history.length && ` · 仅显示最近 ${practice.history.length} 次`}）
                        </summary>
                        <div className="practice-history-list">
                          {practice.history.map((attempt, attemptIndex) => {
                            const parts = [
                              attempt.date.slice(0, 10),
                              attempt.correct ? '答对' : '答错',
                              typeof attempt.choice === 'number' ? `我的选择 ${LETTERS[attempt.choice]}` : '',
                              typeof attempt.answer === 'number' ? `正确答案 ${LETTERS[attempt.answer]}` : '',
                              attempt.used_hint ? '参考了提示' : '',
                              attempt.confidence ? `信心 ${attempt.confidence}/3` : '',
                              attempt.diagnosis || '',
                              `下次 ${fmtDate(attempt.due)}`,
                            ].filter(Boolean)
                            return (
                              <p
                                key={attemptIndex}
                                className={`practice-history-item${attempt.correct ? '' : ' wrong'}`}
                              >
                                {parts.join(' · ')}
                              </p>
                            )
                          })}
                        </div>
                      </details>
                    )}
                    <fieldset disabled={busyAction !== null || !!result}>
                      <legend>{isObjective(practice.kind) ? '选择答案' : '写出你的答案'}</legend>
                      {isObjective(practice.kind) ? (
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
                      ) : (
                        <div className="practice-text-answer">
                          <textarea
                            value={textAnswers[practice.id] ?? ''}
                            placeholder={practice.kind === 'blank' ? '填入空白处应填的内容…' : '分点写出要点，命中关键词即可判分…'}
                            rows={practice.kind === 'blank' ? 2 : 4}
                            maxLength={2000}
                            onChange={(event) => setTextAnswers((previous) => ({ ...previous, [practice.id]: event.target.value }))}
                          />
                          {result && result.hit_keywords && result.hit_keywords.length > 0 && (
                            <p className="answer-hit-tip">命中采分点：{result.hit_keywords.join('、')}</p>
                          )}
                        </div>
                      )}
                    </fieldset>
                    <div className="practice-controls">
                      <label>
                        作答信心
                        <select
                          disabled={busyAction !== null || !!result}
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
                          disabled={busyAction !== null || !!result}
                          checked={hints[practice.id] || false}
                          onChange={(event) => setHints((previous) => ({ ...previous, [practice.id]: event.target.checked }))}
                        />
                        <span>作答时参考了原文或提示</span>
                      </label>
                    </div>
                    <Sources sources={practice.sources} courseId={courseId} />
                    {practice.note ? (
                      <div className="practice-note">
                        <div className="practice-note-head">
                          <b>我的做题笔记{practice.note.images?.length ? ` · ${practice.note.images.length} 张图片` : ''}</b>
                          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setNoteEditor(practice)}>
                            编辑笔记
                          </button>
                        </div>
                        {practice.note.content && <p>{practice.note.content}</p>}
                        <PracticeNoteThumbs courseId={courseId} note={practice.note} />
                      </div>
                    ) : (
                      <div className="practice-note-bar">
                        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setNoteEditor(practice)}>
                          <Icon name="layers" /> 写做题笔记 / 记错因
                        </button>
                      </div>
                    )}
                    {!result ? (
                      <div className={`practice-pending${isAnswered(practice) ? ' picked' : ''}`}>
                        {isAnswered(practice) ? '已作答，提交后统一诊断并安排复习' : '作答后，在下方统一提交'}
                      </div>
                    ) : (
                      <div className={`practice-result-summary ${result.correct ? 'ok' : 'warn'}`}>
                        <div>
                          <b>{result.correct ? '答对了' : '需要再练'} · 正确答案 {typeof result.answer === 'number' ? `${String.fromCharCode(65 + result.answer)}. ${practice.options[result.answer] || ''}` : result.answer}</b>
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
                        <button className="btn btn-sm btn-ghost" disabled={busyAction !== null} onClick={() => resetPractice(practice.id)}>重做</button>
                      </div>
                    )}
                  </article>
                )
              })}
            </div>
          )}

          {practices.length > 0 && (
            <div className="practice-submit-bar">
              <div className="submit-bar-copy">
                <b>已选好 {pendingPractices.length} 道题</b>
                <small>所有题选完后一次提交，系统会逐题诊断对错并安排复习；做错的自动进入错题本</small>
              </div>
              <button
                className="btn btn-primary"
                disabled={busyAction !== null || pendingPractices.length === 0}
                onClick={() => void submitAll()}
              >
                <Icon name="check" />
                {busyAction === 'submit' ? '正在提交并安排复习…' : `提交全部作答${pendingPractices.length ? `（${pendingPractices.length}）` : ''}`}
              </button>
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
              <button
                className="btn btn-ghost"
                onClick={() => {
                  const current = practices.find((item) => item.id === resultModal.practice.id) ?? resultModal.practice
                  setResultModal(null)
                  setNoteEditor(current)
                }}
              >
                {resultModal.practice.note ? '编辑做题笔记' : '写做题笔记'}
              </button>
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
              <b>{typeof resultModal.result.answer === 'number'
                ? `正确选项：${String.fromCharCode(65 + resultModal.result.answer)}. ${resultModal.practice.options[resultModal.result.answer] || ''}`
                : `参考答案：${resultModal.result.answer}`}</b>
              {resultModal.result.my_answer && <p className="modal-my-answer">我的作答：{resultModal.result.my_answer}</p>}
              {resultModal.result.hit_keywords && resultModal.result.hit_keywords.length > 0 && (
                <p className="modal-hit-tip">命中采分点：{resultModal.result.hit_keywords.join('、')}</p>
              )}
              <p>{resultModal.result.explanation}</p>
              <p className="modal-diagnosis">{resultModal.result.diagnosis} · 系统已安排下次复习日期。</p>
            </div>
          </div>
        </Modal>
      )}

      {noteEditor && (
        <PracticeNoteModal
          key={noteEditor.id}
          courseId={courseId}
          practiceId={noteEditor.id}
          question={noteEditor.question}
          note={noteEditor.note ?? null}
          onClose={() => setNoteEditor(null)}
          onSaved={(saved) => {
            setPractices((previous) => previous.map((item) => (
              item.id === noteEditor.id ? { ...item, note: saved } : item
            )))
          }}
        />
      )}
    </section>
  )
}
