import { useEffect, useMemo, useRef, useState } from 'react'
import Icon from '../components/Icon'
import { api, ApiError, getToken } from '../lib/api'
import { readCourseResponse } from '../lib/courseResponse'
import { fileToBase64, formatFileSize } from '../lib/files'
import type { HomeworkImportItem, HomeworkSubject } from '../lib/types'

export async function revisionRequest(path: string, method = 'GET', body?: unknown) {
  const response = await fetch('/api' + path, {
    method, headers: { Authorization: 'Bearer ' + getToken(), 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await readCourseResponse(response)
  if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : '请检查输入')
  return data
}

export function PreferencesPanel() {
  const [mbti, setMbti] = useState('')
  const [answers, setAnswers] = useState([3, 3, 3, 3])
  const [subjects, setSubjects] = useState<{ subject: string; suggestion: string; evidence: { title: string; date: string; score: number; target: number }[] }[]>([])
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    revisionRequest('/profile/learning-insights').then(data => {
      setSubjects(data.subjects)
      if (data.preferences) {
        const saved = JSON.parse(data.preferences)
        setMbti(saved.mbti)
        setAnswers(saved.answers)
      }
    }).catch(error => setMessage(error.message))
  }, [])
  return <section className="learning-entry">
    <h2>学习偏好与成绩依据</h2>
    <p>问卷用于记录学习偏好，MBTI可选填。科目建议保留成绩依据，供你核对。</p>
    <form className="learning-form" onSubmit={async event => {
      event.preventDefault()
      setBusy(true)
      try {
        await revisionRequest('/profile/preferences', 'PUT', { mbti, answers })
        setMessage('偏好已保存')
      } catch (error) { setMessage(error instanceof Error ? error.message : '保存失败') }
      finally { setBusy(false) }
    }}>
      <label>MBTI（可选）<input value={mbti} placeholder="例如 INFP" maxLength={4} pattern="[EI][NS][TF][JP]" onChange={event => setMbti(event.target.value.toUpperCase())} /></label>
      {['我更喜欢先看具体例子', '我更喜欢逐步推导', '我希望先自己尝试再看提示', '我喜欢短时多次复习'].map((question, index) =>
        <label key={question}>{question}<select value={answers[index]} onChange={event => setAnswers(answers.map((value, position) => position === index ? Number(event.target.value) : value))}>
          {['很不同意', '不同意', '一般', '同意', '很同意'].map((label, index) => <option key={label} value={index + 1}>{label}</option>)}
        </select></label>)}
      <button className="btn btn-primary" disabled={busy}>保存偏好</button>
    </form>
    {subjects.map(subject => <article key={subject.subject}><h3>{subject.subject}</h3><p>{subject.suggestion}</p>
      {subject.evidence.map((exam, index) => <p key={index}>{exam.date} · {exam.title} · {exam.score} 分 / 目标 {exam.target}</p>)}
    </article>)}
    <p role="status">{message}</p>
  </section>
}

type PreviewError = { filename: string; row: number | null; message: string }
type ImportNotice = { kind: 'ok' | 'error' | 'info'; text: string }
type ImportPhase = 'idle' | 'reading' | 'parsing' | 'importing'

const MAX_IMPORT_FILES = 20
const MAX_IMPORT_TOTAL_BYTES = 60 * 1024 * 1024
const IMPORT_CHUNK_SIZE = 100
const CSV_TEMPLATE_HEADER = '课程,作业名称,截止日期,备注,优先级'
const PRIORITY_META: Record<string, { label: string; cls: string }> = {
  high: { label: '高', cls: 'high' },
  normal: { label: '中', cls: 'normal' },
  low: { label: '低', cls: 'low' },
}

/**
 * 分类批量导入作业：多文件预览 → 按科目分组/映射 → 100 项/批确认写入。
 * 科目来自 Homeworks 页的 data.subjects（与「我的课程」同步），不再写死任何科目。
 */
export function HomeworkImport({ refresh, subjects = [] }: {
  refresh: () => void
  subjects?: HomeworkSubject[]
}) {
  const [files, setFiles] = useState<File[]>([])
  const [fileInfo, setFileInfo] = useState<{ name: string; size: number }[]>([])
  const [previewItems, setPreviewItems] = useState<HomeworkImportItem[] | null>(null)
  const [errors, setErrors] = useState<PreviewError[]>([])
  const [mappings, setMappings] = useState<Record<string, string>>({})
  const [defaultCourse, setDefaultCourse] = useState('')
  const [phase, setPhase] = useState<ImportPhase>('idle')
  const [progress, setProgress] = useState('')
  const [notice, setNotice] = useState<ImportNotice | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const requestRef = useRef(0)

  const busy = phase !== 'idle'
  // 「我的课程」：只有 from_course 的科目才是映射目标
  const myCourses = useMemo(() => subjects.filter((subject) => subject.from_course), [subjects])
  const myCourseNames = useMemo(() => new Set(myCourses.map((subject) => subject.name)), [myCourses])

  // 预览按科目分组（保持首次出现的顺序），映射不影响分组展示
  const groups = useMemo(() => {
    const map = new Map<string, HomeworkImportItem[]>()
    for (const item of previewItems ?? []) {
      const list = map.get(item.course)
      if (list) list.push(item)
      else map.set(item.course, [item])
    }
    return Array.from(map.entries()).map(([course, items]) => ({ course, items }))
  }, [previewItems])
  const mappedSubjects = groups.filter((group) => Boolean(mappings[group.course]?.trim())).length

  const clearPreview = () => {
    setPreviewItems(null)
    setErrors([])
    setMappings({})
    setFiles([])
    setFileInfo([])
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const runPreview = async (picked: File[], courseName: string) => {
    const requestId = ++requestRef.current
    setNotice(null)
    setPreviewItems(null)
    setErrors([])
    setMappings({})
    setPhase('reading')
    setProgress(`正在读取 0/${picked.length} 个文件…`)
    try {
      const payload: { filename: string; data: string }[] = []
      for (let index = 0; index < picked.length; index++) {
        setProgress(`正在读取 ${index + 1}/${picked.length}：${picked[index].name}`)
        payload.push({ filename: picked[index].name, data: await fileToBase64(picked[index]) })
        if (requestId !== requestRef.current) return
      }
      setPhase('parsing')
      setProgress(`正在解析 ${picked.length} 个文件…`)
      const result = await api.previewHomeworkImport(payload, courseName)
      if (requestId !== requestRef.current) return
      setPreviewItems(result.items)
      setErrors(result.errors)
      setMappings({})
      setNotice(result.items.length === 0
        ? {
          kind: 'info',
          text: result.errors.length > 0 ? '没有可导入的作业，请先查看下方问题明细。' : '没有解析到可导入的作业，请检查文件内容。',
        }
        : {
          kind: 'ok',
          text: `解析完成：可导入 ${result.items.length} 项${result.errors.length > 0 ? `，另有 ${result.errors.length} 个问题待处理` : ''}。`,
        })
    } catch (error) {
      if (requestId !== requestRef.current) return
      setPreviewItems(null)
      setErrors([])
      setMappings({})
      setNotice({
        kind: 'error',
        text: error instanceof ApiError ? error.detail : error instanceof Error ? error.message : '预览解析失败，请稍后重试',
      })
    } finally {
      if (requestId === requestRef.current) {
        setPhase('idle')
        setProgress('')
      }
    }
  }

  const onPickFiles = (event: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (!picked.length) return
    if (picked.length > MAX_IMPORT_FILES) {
      setNotice({ kind: 'error', text: `一次最多选择 ${MAX_IMPORT_FILES} 个文件（当前选择了 ${picked.length} 个），请分批导入。` })
      return
    }
    const totalBytes = picked.reduce((sum, file) => sum + file.size, 0)
    if (totalBytes > MAX_IMPORT_TOTAL_BYTES) {
      setNotice({ kind: 'error', text: '所选文件合计超过 60 MB，请分批导入。' })
      return
    }
    setFiles(picked)
    setFileInfo(picked.map((file) => ({ name: file.name, size: file.size })))
    void runPreview(picked, defaultCourse)
  }

  const onDefaultCourseChange = (value: string) => {
    setDefaultCourse(value)
    // 已选过文件时切换默认科目，自动重新解析，让缺科目的行立刻补上
    if (files.length > 0) void runPreview(files, value)
  }

  const confirmImport = async () => {
    if (!previewItems || previewItems.length === 0 || busy) return
    const items: HomeworkImportItem[] = previewItems.map((item) => ({
      ...item,
      course: mappings[item.course]?.trim() || item.course,
    }))
    const requestId = ++requestRef.current
    setNotice(null)
    setPhase('importing')
    setProgress(`正在导入 0/${items.length} 项…`)
    let created = 0
    let skipped = 0
    let handled = 0
    try {
      const batches = Math.ceil(items.length / IMPORT_CHUNK_SIZE)
      for (let start = 0; start < items.length; start += IMPORT_CHUNK_SIZE) {
        const chunk = items.slice(start, start + IMPORT_CHUNK_SIZE)
        setProgress(`正在导入第 ${Math.floor(start / IMPORT_CHUNK_SIZE) + 1}/${batches} 批（${Math.min(start + chunk.length, items.length)}/${items.length} 项）…`)
        const result = await api.importHomeworks(chunk)
        created += result.created
        skipped += result.skipped
        handled += chunk.length
      }
      if (requestId !== requestRef.current) return
      setPhase('idle')
      setProgress('')
      setNotice({ kind: 'ok', text: `已导入 ${created} 项，跳过重复 ${skipped} 项。` })
      clearPreview()
      refresh()
    } catch (error) {
      if (requestId !== requestRef.current) return
      const reason = error instanceof ApiError ? error.detail : error instanceof Error ? error.message : '请稍后重试'
      setPhase('idle')
      setProgress('')
      setNotice({
        kind: 'error',
        text: handled > 0 || created > 0 || skipped > 0
          ? `导入中断：已导入 ${created} 项、跳过重复 ${skipped} 项；失败原因：${reason}。预览已保留，可稍后重试。`
          : `导入失败：${reason}。预览已保留，请检查后重试。`,
      })
      if (created > 0) refresh()
    }
  }

  const cancelPreview = () => {
    if (busy) return
    requestRef.current += 1
    clearPreview()
    setNotice(null)
    setProgress('')
    setPhase('idle')
  }

  const downloadTemplate = () => {
    // 带 BOM 的 UTF-8 CSV，Excel 直接打开中文表头不乱码
    const blob = new Blob([`\ufeff${CSV_TEMPLATE_HEADER}\r\n`], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = '作业导入模板.csv'
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  }

  const hasPreviewState = previewItems !== null || fileInfo.length > 0 || errors.length > 0

  return (
    <section className="learning-entry hw-import">
      <h3>分类导入作业</h3>
      <p className="hw-import-desc">
        支持一次选择多个 JSON / CSV / XLSX / XLS 文件，自动解析并预览；可识别中文字段别名与多种日期格式。
        先核对预览、按需把作业科目映射到「我的课程」，确认后写入；同课程同标题同截止日期会自动跳过。
      </p>

      <div className="hw-import-tools">
        <div className="hw-import-field">
          <label className="hw-import-label" htmlFor="hw-import-files">选择文件（可多选，单个 ≤20 MB，合计 ≤60 MB）</label>
          <input
            id="hw-import-files"
            ref={fileInputRef}
            className="hw-import-file"
            type="file"
            multiple
            accept=".json,.csv,.xlsx,.xls"
            disabled={busy}
            onChange={onPickFiles}
          />
        </div>
        <div className="hw-import-field">
          <label className="hw-import-label" htmlFor="hw-import-default">默认科目（文件中缺少科目时使用）</label>
          <select
            id="hw-import-default"
            className="input hw-import-select"
            value={defaultCourse}
            disabled={busy}
            onChange={(event) => onDefaultCourseChange(event.target.value)}
          >
            <option value="">不指定（按文件内科目）</option>
            {subjects.map((subject) => (
              <option key={subject.name} value={subject.name}>{subject.name}</option>
            ))}
          </select>
        </div>
        <button type="button" className="btn btn-ghost btn-sm hw-import-template" disabled={busy} onClick={downloadTemplate}>
          <Icon name="file" /> 下载 CSV 模板
        </button>
      </div>
      <p className="hw-import-help">
        默认科目只补齐文件中缺少科目的行，不覆盖文件里已填写的内容；下拉选项与「我的课程」同步。
        CSV 模板表头为 <span className="mono">课程,作业名称,截止日期,备注,优先级</span>；
        日期支持 2027-01-15、2027/1/15、2027.1.15、2027年1月15日 以及 Excel 日期单元格。
      </p>

      {fileInfo.length > 0 && (
        <div className="hw-import-files">
          <span className="hw-import-label">已选文件（{fileInfo.length}）</span>
          <div className="hw-import-file-chips">
            {fileInfo.map((file, index) => (
              <span className="tag plain" key={`${file.name}-${file.size}-${index}`} title={file.name}>
                {file.name} · {formatFileSize(file.size)}
              </span>
            ))}
          </div>
        </div>
      )}

      <p
        className={`hw-import-status${notice?.kind === 'ok' ? ' is-ok' : notice?.kind === 'error' ? ' is-error' : ''}`}
        role="status"
      >
        {progress || notice?.text || ''}
      </p>

      {previewItems !== null && (
        <div className="hw-import-summary">
          <span className="tag hw-import-tag-ok">可导入 {previewItems.length} 项</span>
          {previewItems.length > 0 && <span className="tag plain">{groups.length} 个科目</span>}
          {mappedSubjects > 0 && <span className="tag plain">已映射 {mappedSubjects} 个科目</span>}
          {errors.length > 0 && <span className="tag hw-import-tag-warn">{errors.length} 个问题</span>}
          <span className="muted">核对无误后点击「确认导入」；有问题的行不会写入。</span>
        </div>
      )}

      {previewItems !== null && previewItems.length === 0 && (
        <div className="hw-import-empty">
          {errors.length > 0
            ? '没有可导入的作业，请先修正下方问题后重新选择文件解析。'
            : '没有解析到可导入的作业，请检查文件是否包含科目、作业名称与截止日期。'}
        </div>
      )}

      {groups.length > 0 && (
        <div className="hw-import-preview" aria-label="导入预览">
          {groups.map(({ course, items }) => {
            const known = myCourseNames.has(course)
            const mappedTo = mappings[course]?.trim() ?? ''
            return (
              <div className="hw-import-group" key={course}>
                <div className="hw-import-group-head">
                  <span className="hw-import-group-dot" />
                  <span className="hw-import-group-name">{course}</span>
                  <span className="hw-import-group-count">{items.length} 项</span>
                  {known ? (
                    <span className="tag hw-import-tag-ok">我的课程</span>
                  ) : (
                    <>
                      <span className="tag hw-import-tag-warn">不在我的课程中</span>
                      <label className="hw-import-map">
                        映射到
                        <select
                          className="input"
                          value={mappings[course] ?? ''}
                          disabled={busy}
                          aria-label={`将「${course}」映射到课程`}
                          onChange={(event) => setMappings((prev) => ({ ...prev, [course]: event.target.value }))}
                        >
                          <option value="">保留原名「{course}」</option>
                          {myCourses.map((subject) => (
                            <option key={subject.name} value={subject.name}>{subject.name}</option>
                          ))}
                        </select>
                        {myCourses.length === 0 && (
                          <span className="hw-import-map-note">还没有「我的课程」，可先保留原名导入</span>
                        )}
                      </label>
                    </>
                  )}
                </div>
                <div className="hw-import-items">
                  {items.map((item, index) => {
                    const priority = PRIORITY_META[item.priority] ?? PRIORITY_META.normal
                    return (
                      <div
                        className="hw-import-item"
                        key={`${item.source_file ?? 'file'}-${item.title}-${item.due_date}-${index}`}
                      >
                        <div className="hw-import-item-main">
                          <span className="hw-import-item-title">{item.title}</span>
                          {item.detail && (
                            <span className="hw-import-item-detail" title={item.detail}>{item.detail}</span>
                          )}
                        </div>
                        <div className="hw-import-item-meta">
                          <span className={`hw-pri ${priority.cls}`}>{priority.label}优先</span>
                          <span className="hw-import-due"><Icon name="clock" /> {item.due_date.replace(/-/g, '.')}</span>
                          {item.source_file && <span className="hw-import-source">来自 {item.source_file}</span>}
                        </div>
                      </div>
                    )
                  })}
                </div>
                {mappedTo && (
                  <div className="hw-import-map-note">导入时将归入「{mappedTo}」。</div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {errors.length > 0 && (
        <div className="hw-import-errors">
          <div className="hw-import-errors-head">
            <strong>未导入的问题</strong>
            <span className="tag hw-import-tag-warn">{errors.length} 条</span>
          </div>
          <ul>
            {errors.map((error, index) => (
              <li key={`${error.filename}-${error.row ?? 'file'}-${index}`}>
                <span className="hw-import-error-file">{error.filename}</span>
                <span className="hw-import-error-row">{error.row === null ? '整份文件' : `第 ${error.row} 行`}</span>
                <span className="hw-import-error-msg">{error.message}</span>
              </li>
            ))}
          </ul>
          <p className="hw-import-errors-tip">以上问题对应的内容不会导入；修正后可重新选择文件解析，或继续导入其余有效项。</p>
        </div>
      )}

      {hasPreviewState && (
        <div className="hw-import-actions">
          {previewItems !== null && previewItems.length > 0 && (
            <button type="button" className="btn btn-primary" disabled={busy} onClick={confirmImport}>
              <Icon name="check" /> {phase === 'importing' ? '正在导入…' : `确认导入 ${previewItems.length} 项`}
            </button>
          )}
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={cancelPreview}>清空预览</button>
          {previewItems !== null && previewItems.length > 0 && (
            <span className="muted">按 100 项分批提交，导入过程中请勿关闭页面。</span>
          )}
        </div>
      )}
    </section>
  )
}

export function AdminPanel() {
  const [users, setUsers] = useState<{ id: number; name: string; email: string; role: string }[]>([])
  const [message, setMessage] = useState('')
  async function load() { setUsers(await revisionRequest('/admin/users')) }
  useEffect(() => { load().catch(error => setMessage(error.message)) }, [])
  return <div className="wrap"><h1>管理员控制台</h1><p>管理账号角色。普通用户的数据由各业务接口按账号隔离。</p>
    {users.map(user => <article className="learning-entry" key={user.id}><strong>{user.name}</strong><p>{user.email} · {user.role === 'admin' ? '管理员' : '用户'}</p>
      <button className="btn" onClick={async () => {
        try { await revisionRequest('/admin/users/' + user.id + '/role', 'PUT', { role: user.role === 'admin' ? 'user' : 'admin' }); await load() }
        catch (error) { setMessage(error instanceof Error ? error.message : '修改失败') }
      }}>切换角色</button></article>)}
    <p role="status">{message}</p></div>
}
