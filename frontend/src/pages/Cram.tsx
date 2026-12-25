import { useEffect, useState } from 'react'
import { getToken } from '../lib/api'
import { readCourseResponse, apiErrorDetail } from '../lib/courseResponse'
import { toast } from '../components/ui'
import Icon from '../components/Icon'
import './cram.css'

interface CourseFile { id: number; filename: string; size: number }
interface Source { filename: string; page: number | null; location: string }
interface KeyPoint { title: string; detail: string; source: Source }
interface CramSection {
  file_id: number
  filename: string
  summary: string
  points: KeyPoint[]
  must_memorize: string[]
  confusable: string[]
  engine: string
  chunk_count: number
}
interface CramDoc {
  course_name: string
  goal: string
  depth: string
  engine: string
  total_files: number
  sections: CramSection[]
  advice: string[]
}

const DEPTH_LABEL: Record<string, string> = { brief: '速览', standard: '标准', detailed: '详尽' }
const SUPPORTED_CRAM = /\.(pdf|txt|docx|pptx)$/i
const MAX_CRAM_FILES = 10
const NOTE_CONTENT_LIMIT = 7600

/** 把较长的重点文档按行拆成多段，每段不超过笔记接口 8000 字上限。 */
function splitMarkdown(markdown: string, limit = NOTE_CONTENT_LIMIT): string[] {
  const chunks: string[] = []
  let current = ''
  const pushLine = (line: string) => {
    if (line.length > limit) {
      if (current) { chunks.push(current); current = '' }
      let rest = line
      while (rest.length > limit) {
        chunks.push(rest.slice(0, limit))
        rest = rest.slice(limit)
      }
      current = rest
      return
    }
    if (current && current.length + line.length + 1 > limit) {
      chunks.push(current)
      current = line
    } else {
      current = current ? current + '\n' + line : line
    }
  }
  for (const line of markdown.split('\n')) pushLine(line)
  if (current) chunks.push(current)
  return chunks.length ? chunks : ['']
}

async function cramRequest(courseId: number, path: string, init: RequestInit = {}) {
  const headers: Record<string, string> = { Authorization: 'Bearer ' + getToken() }
  if (init.body) headers['Content-Type'] = 'application/json'
  const response = await fetch('/api/courses/' + courseId + path, {
    ...init,
    headers: { ...headers, ...((init.headers as Record<string, string> | undefined) ?? {}) },
  })
  const data = await readCourseResponse(response)
  if (!response.ok) throw new Error(apiErrorDetail(data))
  return data
}

function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c))
}

function toMarkdown(doc: CramDoc): string {
  const lines: string[] = [`# ${doc.course_name} · 突击复习重点`, '']
  if (doc.goal) lines.push(`> 突击目标：${doc.goal}`, '')
  lines.push(`- 提炼深度：${DEPTH_LABEL[doc.depth] || doc.depth}`, `- 覆盖资料：${doc.total_files} 份`, `- 生成引擎：${doc.engine === 'ai' ? 'AI 提炼' : '规则提炼'}`, `- 生成时间：${new Date().toLocaleString('zh-CN')}`, '')
  doc.sections.forEach((section, index) => {
    lines.push(`## ${index + 1}. ${section.filename}`, '')
    if (section.summary) lines.push(section.summary, '')
    if (section.points.length) {
      lines.push('### 核心考点', '')
      section.points.forEach((point, i) => {
        const where = [point.source?.filename, point.source?.location, point.source?.page ? `第${point.source.page}${point.source.location === '幻灯片' ? '页幻灯片' : '页'}` : ''].filter(Boolean).join(' · ')
        lines.push(`${i + 1}. **${point.title}**：${point.detail}${where ? `（出处：${where}）` : ''}`)
      })
      lines.push('')
    }
    if (section.must_memorize.length) {
      lines.push('### 必背清单', '')
      section.must_memorize.forEach((item) => lines.push(`- ${item}`))
      lines.push('')
    }
    if (section.confusable.length) {
      lines.push('### 易混点', '')
      section.confusable.forEach((item) => lines.push(`- ${item}`))
      lines.push('')
    }
  })
  if (doc.advice.length) {
    lines.push('## 复习建议', '')
    doc.advice.forEach((item) => lines.push(`- ${item}`))
    lines.push('')
  }
  return lines.join('\n')
}

function openPrintPage(doc: CramDoc) {
  const esc = escapeHtml
  const sections = doc.sections.map((section, index) => {
    const points = section.points.map((point, i) => {
      const where = [point.source?.filename, point.source?.location, point.source?.page ? `第${point.source.page}${point.source.location === '幻灯片' ? '页幻灯片' : '页'}` : ''].filter(Boolean).join(' · ')
      return `<li><b>${i + 1}. ${esc(point.title)}</b><div>${esc(point.detail)}</div>${where ? `<small>出处：${esc(where)}</small>` : ''}</li>`
    }).join('')
    const memorize = section.must_memorize.length
      ? `<div class="block"><h4>必背清单</h4><ul>${section.must_memorize.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`
      : ''
    const confusable = section.confusable.length
      ? `<div class="block"><h4>易混点</h4><ul>${section.confusable.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`
      : ''
    return `<article class="card"><h3>${index + 1}. ${esc(section.filename)}</h3>${section.summary ? `<p class="summary">${esc(section.summary)}</p>` : ''}${points ? `<div class="block"><h4>核心考点</h4><ol class="points">${points}</ol></div>` : ''}${memorize}${confusable}</article>`
  }).join('')
  const advice = doc.advice.length ? `<article class="card"><h3>复习建议</h3><ul>${doc.advice.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></article>` : ''
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${esc(doc.course_name)} · 突击复习重点</title><style>
    @page{size:A4;margin:16mm}body{font-family:"Microsoft YaHei","PingFang SC",sans-serif;color:#1f2733;line-height:1.6;margin:0}
    h1{font-size:20px;margin:0 0 4px}h2.sub{font-size:12px;font-weight:400;color:#667;margin:0 0 16px;padding-bottom:10px;border-bottom:2px solid #2f7d6e}
    .card{break-inside:avoid;page-break-inside:avoid;border:1px solid #e3e8ee;border-radius:8px;padding:12px 14px;margin:0 0 12px}
    h3{font-size:15px;margin:0 0 6px;color:#2f7d6e}.summary{font-size:13px;color:#444;margin:0 0 8px}
    .block{margin-top:8px}h4{font-size:12px;margin:0 0 4px;color:#9a6b1f}
    .points,.block ul{margin:0;padding-left:20px}.points li,.block li{margin:4px 0;font-size:12px}
    .points li div{margin:2px 0}.points li small{color:#889;font-size:10px}
    .no-print{position:fixed;top:10px;right:10px}@media print{.no-print{display:none}}
  </style></head><body><button class="no-print" onclick="window.print()">打印 / 另存为 PDF</button><h1>${esc(doc.course_name)} · 突击复习重点</h1><h2 class="sub">${doc.goal ? `目标：${esc(doc.goal)}　` : ''}覆盖 ${doc.total_files} 份资料　${DEPTH_LABEL[doc.depth] || esc(doc.depth)}　导出时间 ${esc(new Date().toLocaleString('zh-CN'))}</h2>${sections}${advice}</body></html>`
  const win = window.open('', '_blank')
  if (!win) { toast('请允许弹出窗口后重试'); return }
  win.document.open()
  win.document.write(html)
  win.document.close()
}

export default function CramPage({ courseId }: { courseId: number }) {
  const [files, setFiles] = useState<CourseFile[]>([])
  const [selected, setSelected] = useState<number[]>([])
  const [goal, setGoal] = useState('')
  const [depth, setDepth] = useState('standard')
  const [doc, setDoc] = useState<CramDoc | null>(null)
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    cramRequest(courseId, '/files').then((data) => {
      setFiles(Array.isArray(data) ? data : [])
      setSelected([])
      setDoc(null)
      setMessage('')
    }).catch((error) => setMessage(error instanceof Error ? error.message : '资料加载失败'))
  }, [courseId])

  const supportedFiles = files.filter((file) => SUPPORTED_CRAM.test(file.filename))
  const unsupportedCount = files.length - supportedFiles.length

  const toggleFile = (id: number) => {
    if (!selected.includes(id) && selected.length >= MAX_CRAM_FILES) {
      setMessage(`最多选择 ${MAX_CRAM_FILES} 份资料`)
      return
    }
    setMessage('')
    setSelected((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id])
  }

  const generate = async () => {
    if (busy) return
    if (!selected.length) { setMessage('请先勾选至少一份资料'); return }
    if (selected.length > MAX_CRAM_FILES) { setMessage(`最多选择 ${MAX_CRAM_FILES} 份资料`); return }
    setBusy(true)
    setMessage('')
    setDoc(null)
    try {
      const result = await cramRequest(courseId, '/cram/generate', {
        method: 'POST',
        body: JSON.stringify({ file_ids: selected, goal, depth }),
      }) as CramDoc
      setDoc(result)
      if (!result.sections?.length) setMessage('未能从资料中提炼出重点，请检查资料是否含可提取文字')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '生成失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  const saveToNotes = async () => {
    if (!doc || saving) return
    setSaving(true)
    setMessage('')
    try {
      const baseTitle = `${doc.course_name} · 突击复习重点（${doc.total_files} 份资料）`
      const parts = splitMarkdown(toMarkdown(doc))
      for (let i = 0; i < parts.length; i += 1) {
        const title = parts.length > 1 ? `${baseTitle}（${i + 1}/${parts.length}）` : baseTitle
        await cramRequest(courseId, '/notes', {
          method: 'POST',
          body: JSON.stringify({ title, content: parts[i], images: [] }),
        })
      }
      toast(parts.length > 1
        ? `重点文档较长，已拆分为 ${parts.length} 篇笔记存入「笔记感悟」`
        : '已存入「笔记感悟」，可在该标签页查看')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="cram-page">
      <header className="cram-head">
        <h2>突击复习 · 划重点</h2>
        <p>勾选资料，一键提炼核心考点、必背清单和易混点，汇总成一份重点文档，可导出或存入笔记。</p>
      </header>

      <div className="cram-grid">
        <section className="cram-panel">
          <h3><Icon name="book" /> 选择资料 <span className="cram-count">已选 {selected.length}/{MAX_CRAM_FILES}</span></h3>
          {supportedFiles.length === 0 ? (
            <p className="cram-empty">
              {files.length > 0
                ? `当前没有可用于划重点的资料（支持 PDF、TXT、DOCX、PPTX；另有 ${unsupportedCount} 个文件暂不支持）。`
                : '还没有资料。请先在「资料库」上传 PDF、TXT、DOCX 或 PPTX。'}
            </p>
          ) : (
            <>
              <div className="cram-files">
                {supportedFiles.map((file) => {
                  const checked = selected.includes(file.id)
                  const blocked = !checked && selected.length >= MAX_CRAM_FILES
                  return (
                    <label key={file.id} className={`cram-file${checked ? ' checked' : ''}${blocked ? ' disabled' : ''}`}>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={blocked}
                        onChange={() => toggleFile(file.id)}
                      />
                      <span className="cram-file-name">{file.filename}</span>
                      <small>{Math.max(1, Math.round(file.size / 1024))} KB</small>
                    </label>
                  )
                })}
              </div>
              {unsupportedCount > 0 && (
                <p className="cram-empty">另有 {unsupportedCount} 个文件暂不支持划重点（支持 PDF、TXT、DOCX、PPTX）。</p>
              )}
              {selected.length >= MAX_CRAM_FILES && (
                <p className="cram-empty">已达到最多 {MAX_CRAM_FILES} 份资料的上限。</p>
              )}
            </>
          )}
          <div className="cram-field">
            <label htmlFor="cram-goal">突击目标 <span className="optional">选填</span></label>
            <input id="cram-goal" value={goal} maxLength={200} placeholder="例如：明天上午考试，重点看概念和公式" onChange={(e) => setGoal(e.target.value)} />
          </div>
          <div className="cram-field">
            <label>提炼深度</label>
            <div className="cram-depth">
              {(['brief', 'standard', 'detailed'] as const).map((level) => (
                <button key={level} type="button" className={depth === level ? 'active' : ''} onClick={() => setDepth(level)}>{DEPTH_LABEL[level]}</button>
              ))}
            </div>
          </div>
          <button className="btn btn-primary cram-generate" disabled={busy || !selected.length} onClick={() => void generate()}>
            {busy ? '正在提炼重点…' : '生成重点文档'}
          </button>
          {message && <p className="cram-message">{message}</p>}
        </section>

        <section className="cram-panel cram-preview">
          {!doc ? (
            <div className="cram-placeholder">
              <Icon name="sparkle" />
              <p>生成后，这里会显示按资料整理的重点文档预览。</p>
            </div>
          ) : (
            <>
              <div className="cram-preview-head">
                <div>
                  <h3>{doc.course_name} · 重点文档</h3>
                  <p>{doc.goal ? `目标：${doc.goal}　` : ''}覆盖 {doc.total_files} 份资料 · {doc.engine === 'ai' ? 'AI 提炼' : '规则提炼'}</p>
                </div>
                <div className="cram-actions">
                  <button className="btn" onClick={() => downloadFile(`${doc.course_name}-突击复习重点.md`, toMarkdown(doc), 'text/markdown;charset=utf-8')}>导出 Markdown</button>
                  <button className="btn" onClick={() => openPrintPage(doc)}>导出 PDF</button>
                  <button className="btn btn-primary" disabled={saving} onClick={() => void saveToNotes()}>{saving ? '保存中…' : '存入笔记感悟'}</button>
                </div>
              </div>
              <div className="cram-doc">
                {doc.sections.map((section, index) => (
                  <article key={section.file_id} className="cram-section">
                    <h4>{index + 1}. {section.filename}</h4>
                    {section.summary && <p className="cram-summary">{section.summary}</p>}
                    {section.points.length > 0 && (
                      <div className="cram-block">
                        <b>核心考点</b>
                        <ol>
                          {section.points.map((point, i) => (
                            <li key={i}>
                              <strong>{point.title}</strong>
                              <div>{point.detail}</div>
                              {point.source?.page != null && <small>出处：{point.source.filename} · {point.source.page}{point.source.location === '幻灯片' ? '页幻灯片' : '页'}</small>}
                            </li>
                          ))}
                        </ol>
                      </div>
                    )}
                    {section.must_memorize.length > 0 && (
                      <div className="cram-block"><b>必背清单</b><ul>{section.must_memorize.map((item, i) => <li key={i}>{item}</li>)}</ul></div>
                    )}
                    {section.confusable.length > 0 && (
                      <div className="cram-block"><b>易混点</b><ul>{section.confusable.map((item, i) => <li key={i}>{item}</li>)}</ul></div>
                    )}
                  </article>
                ))}
                {doc.advice.length > 0 && (
                  <article className="cram-section"><h4>复习建议</h4><ul>{doc.advice.map((item, i) => <li key={i}>{item}</li>)}</ul></article>
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  )
}
