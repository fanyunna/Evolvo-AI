import { useEffect, useState } from 'react'
import { getToken } from '../lib/api'
import { readCourseResponse } from '../lib/courseResponse'
import { fileToBase64, MAX_UPLOAD_BYTES } from '../lib/files'
import Icon from '../components/Icon'
import './course-files-batch.css'

interface Attachment { id: number; filename: string; size: number }
interface BatchAdded { id: number; filename: string; size: number }
interface BatchFailure { filename: string; reason: string }
interface BatchResult { added?: BatchAdded[]; failed?: BatchFailure[]; count?: number }

// 与后端 /files/batch 对齐：前端按每批 ≤10 个、原文总量 ≤35 MB 分片；单文件上限沿用 20 MB。
const ALLOWED_EXTENSIONS = ['pdf', 'txt', 'docx', 'pptx', 'xlsx', 'png', 'jpg', 'jpeg']
const BATCH_MAX_FILES = 10
const BATCH_MAX_BYTES = 35 * 1024 * 1024
const TYPE_ERROR = '支持 PDF、TXT、Office 文档和 PNG/JPEG 图片'
const SIZE_ERROR = '单个文件请小于 20 MB'

function supportsImport(name: string) {
  const lower = name.trim().toLowerCase()
  const dot = lower.lastIndexOf('.')
  return dot > 0 && ALLOWED_EXTENSIONS.includes(lower.slice(dot + 1))
}

function chunkFiles(files: File[]) {
  const chunks: File[][] = []
  let current: File[] = []
  let currentBytes = 0
  for (const file of files) {
    if (current.length > 0 && (current.length >= BATCH_MAX_FILES || currentBytes + file.size > BATCH_MAX_BYTES)) {
      chunks.push(current)
      current = []
      currentBytes = 0
    }
    current.push(file)
    currentBytes += file.size
  }
  if (current.length) chunks.push(current)
  return chunks
}

function batchSummary(added: number, failures: BatchFailure[]) {
  const detail = failures.map(item => item.filename + '（' + item.reason + '）').join('；')
  return '已导入 ' + added + ' 个，' + failures.length + ' 个失败' + (detail ? '：' + detail : '')
}

export default function CourseFiles({ courseId }: { courseId: number | null }) {
  const [files, setFiles] = useState<Attachment[]>([])
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [message, setMessage] = useState('')
  const root = '/api/courses/' + courseId
  async function request(path: string, method = 'GET', data?: unknown) {
    const response = await fetch(root + path, {
      method, headers: { Authorization: 'Bearer ' + getToken(), 'Content-Type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data),
    })
    const result = await readCourseResponse(response)
    if (!response.ok) throw new Error(typeof result.detail === 'string' ? result.detail : '操作失败')
    return result
  }
  useEffect(() => {
    let current = true
    if (courseId !== null) request('/files').then(data => { if (current) setFiles(data) })
      .catch(error => { if (current) setMessage(error.message) })
    return () => { current = false }
  }, [courseId])
  async function open(file: Attachment, download: boolean) {
    const preview = download ? null : window.open('', '_blank')
    try {
      const response = await fetch(root + '/files/' + file.id + '?download=' + download, {
        headers: { Authorization: 'Bearer ' + getToken() },
      })
      if (!response.ok) throw new Error('文件打开失败，请刷新后重试')
      const url = URL.createObjectURL(await response.blob())
      if (preview && /\.(pdf|png|jpe?g|txt)$/i.test(file.filename)) {
        preview.opener = null
        preview.location.href = url
      } else {
        preview?.close()
        const link = document.createElement('a')
        link.href = url
        link.download = file.filename
        link.click()
      }
      setTimeout(() => URL.revokeObjectURL(url), 60000)
    } catch (error) {
      preview?.close()
      setMessage(error instanceof Error ? error.message : '文件打开失败')
    }
  }
  async function importFiles(selected: File[]) {
    setBusy(true)
    setMessage('')
    setProgress('')
    const failures: BatchFailure[] = []
    let addedCount = 0
    try {
      const candidates: File[] = []
      for (const file of selected) {
        if (!supportsImport(file.name)) { failures.push({ filename: file.name, reason: TYPE_ERROR }); continue }
        if (file.size > MAX_UPLOAD_BYTES) { failures.push({ filename: file.name, reason: SIZE_ERROR }); continue }
        candidates.push(file)
      }
      let refreshNote = ''
      if (candidates.length) {
        let done = 0
        for (const chunk of chunkFiles(candidates)) {
          const read: { filename: string; data: string }[] = []
          for (let index = 0; index < chunk.length; index++) {
            const file = chunk[index]
            setProgress('正在导入 ' + Math.min(done + index + 1, candidates.length) + '/' + candidates.length + '…')
            try {
              read.push({ filename: file.name, data: await fileToBase64(file) })
            } catch (error) {
              failures.push({ filename: file.name, reason: error instanceof Error ? error.message : '文件读取失败，请重试' })
            }
          }
          if (read.length) {
            try {
              const result = (await request('/files/batch', 'POST', { files: read })) as BatchResult
              const added = Array.isArray(result?.added) ? result.added : []
              addedCount += added.length
              for (const item of Array.isArray(result?.failed) ? result.failed : []) {
                if (item && typeof item.filename === 'string') {
                  failures.push({ filename: item.filename, reason: typeof item.reason === 'string' ? item.reason : '导入失败' })
                }
              }
            } catch (error) {
              const reason = error instanceof Error ? error.message : '导入失败'
              for (const item of read) failures.push({ filename: item.filename, reason })
            }
          }
          done += chunk.length
          setProgress('正在导入 ' + Math.min(done, candidates.length) + '/' + candidates.length + '…')
        }
        setProgress('正在刷新资料列表…')
        try {
          const latest = await request('/files')
          setFiles(Array.isArray(latest) ? latest : [])
        } catch (error) {
          refreshNote = '；列表刷新失败，请刷新页面重试' + (error instanceof Error ? '（' + error.message + '）' : '')
        }
      }
      // 只要有成功项就通知课程学习页刷新（一次导入只派发一次）。
      if (addedCount > 0) window.dispatchEvent(new Event('course-files-updated'))
      setMessage(batchSummary(addedCount, failures) + refreshNote)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '导入失败，请稍后重试')
    } finally {
      setBusy(false)
      setProgress('')
    }
  }
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0)
  return (
    <div className="course-files course-files-refresh">
      <div className="course-files-heading">
        <div>
          <span className="study-kicker">STEP 01 · 资料入库</span>
          <h2>本地资料库</h2>
          <p>PDF、Office、TXT 与图片支持一次多选；前端自动分批上传，单个文件最大 20 MB。</p>
        </div>
        <div className="course-files-stat">
          <b>{files.length}</b>
          <span>份资料 · {(totalBytes / 1024 / 1024).toFixed(2)} MB</span>
        </div>
      </div>

      <div className="file-format-chips" aria-label="支持的文件格式">
        <span>PDF</span><span>TXT</span><span>DOCX</span><span>PPTX</span><span>XLSX</span><span>PNG / JPG</span>
      </div>

      <label className={`course-file-add${busy ? ' busy' : ''}`}>
        <span className="course-file-add-icon"><Icon name={busy ? 'refresh' : 'upload'} /></span>
        <span>
          <b>{busy ? (progress || '正在添加资料…') : '批量添加本地文件'}</b>
          <small>{busy ? '请保持页面打开，正在逐批读取并上传' : '点击选择文件，或将多个文件一起选中；每批 ≤10 个 / ≤35 MB'}</small>
        </span>
        <input
          type="file"
          multiple
          disabled={busy || courseId === null}
          accept=".pdf,.txt,.docx,.pptx,.xlsx,.png,.jpg,.jpeg"
          onChange={(event) => {
            const selected = Array.from(event.target.files ?? [])
            event.target.value = ''
            if (selected.length) void importFiles(selected)
          }}
        />
      </label>
      {courseId === null && <p className="study-helper-note">先保存课程，即可添加资料文件。</p>}

      {files.length === 0 ? (
        <div className="file-empty">
          <span className="file-empty-icon" aria-hidden="true"><Icon name="folder" /></span>
          <div>
            <b>资料库还是空的</b>
            <p>先上传一份课件或笔记，再进入「问答与诊断」生成带原文出处的回答和练习题。</p>
          </div>
        </div>
      ) : (
        <div className="course-file-list">
          {files.map((file) => {
            const extension = file.filename.split('.').pop()?.toUpperCase() || 'FILE'
            const supportsQa = /\.(pdf|txt|docx|pptx)$/i.test(file.filename)
            return (
              <div key={file.id} className="course-file-row">
                <div className="course-file-main">
                  <span className="file-type-badge">{extension.slice(0, 4)}</span>
                  <div>
                    <strong>{file.filename}</strong>
                    <small>
                      {(file.size / 1024 / 1024).toFixed(2)} MB · {supportsQa ? '支持有据问答' : '仅保存 / 下载'}
                    </small>
                  </div>
                </div>
                <div className="course-file-actions">
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => open(file, false)}>打开</button>
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => open(file, true)}>下载</button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost danger-text"
                    disabled={busy}
                    onClick={async () => {
                      if (!window.confirm('移除这份课程资料？')) return
                      setBusy(true)
                      try {
                        await request('/records/' + file.id, 'DELETE')
                        setFiles((previous) => previous.filter((item) => item.id !== file.id))
                        window.dispatchEvent(new Event('course-files-updated'))
                      } catch (error) {
                        setMessage(error instanceof Error ? error.message : '移除失败')
                      } finally {
                        setBusy(false)
                      }
                    }}
                  >
                    移除
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}
      {(progress || message) && <p role="status" className="course-files-status">{progress || message}</p>}
    </div>
  )
}
