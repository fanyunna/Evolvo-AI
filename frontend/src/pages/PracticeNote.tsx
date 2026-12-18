import { useEffect, useState } from 'react'
import { Modal, toast } from '../components/ui'
import Icon from '../components/Icon'
import { getToken } from '../lib/api'
import { revisionRequest } from './RevisionPanels'
import './course-notes.css'
import './practice-notes.css'

export interface PracticeNoteImageMeta {
  id: string
  filename: string
  mime: string
  size: number
}

export interface PracticeNoteData {
  id: number
  title?: string
  content: string
  images: PracticeNoteImageMeta[]
  updated_at?: string | null
  imageData?: Record<string, string>
}

interface PendingImage {
  key: string
  filename: string
  dataUrl: string
  size: number
}

const MAX_IMAGES = 4
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const ALLOWED_TYPES = ['image/png', 'image/jpeg']

function newKey() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('图片读取失败'))
    reader.readAsDataURL(file)
  })
}

function fileError(file: File): string {
  if (!ALLOWED_TYPES.includes(file.type)) return '仅支持 PNG 或 JPEG 图片'
  if (file.size > MAX_IMAGE_BYTES) return '单张图片不能超过 5 MB'
  return ''
}

async function readPendingFiles(selected: File[], slots: number): Promise<{ images: PendingImage[]; errors: string[] }> {
  const images: PendingImage[] = []
  const errors: string[] = []
  if (selected.length > slots) errors.push(`每篇笔记最多 ${MAX_IMAGES} 张图片，已忽略多余文件`)
  for (const file of selected.slice(0, Math.max(0, slots))) {
    const reason = fileError(file)
    if (reason) {
      errors.push(`${file.name}：${reason}`)
      continue
    }
    try {
      images.push({ key: newKey(), filename: file.name, dataUrl: await fileToDataUrl(file), size: file.size })
    } catch (error) {
      errors.push(`${file.name}：${error instanceof Error ? error.message : '读取失败'}`)
    }
  }
  return { images, errors }
}

function PracticeNoteThumb({ courseId, noteId, image }: { courseId: number; noteId: number; image: PracticeNoteImageMeta }) {
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let active = true
    let objectUrl = ''
    setUrl('')
    setFailed(false)
    fetch(`/api/courses/${courseId}/notes/${noteId}/images/${image.id}`, {
      headers: { Authorization: 'Bearer ' + getToken() },
    })
      .then((response) => {
        if (!response.ok) throw new Error('图片加载失败')
        return response.blob()
      })
      .then((blob) => {
        if (!active) return
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [courseId, noteId, image.id])

  if (failed) return <span className="note-image-fail">图片加载失败</span>
  if (!url) return <span className="note-image-loading">图片加载中…</span>
  return (
    <figure className="note-image practice-note-image">
      <button type="button" onClick={() => window.open(url, '_blank', 'noopener')} title="点击查看大图">
        <img src={url} alt={image.filename} />
      </button>
      <figcaption>{image.filename}</figcaption>
    </figure>
  )
}

export function PracticeNoteThumbs({ courseId, note }: { courseId: number; note: PracticeNoteData }) {
  if (!note.images?.length) return null
  return (
    <div className="practice-note-thumbs">
      {note.images.map((image) => (
        <PracticeNoteThumb key={image.id} courseId={courseId} noteId={note.id} image={image} />
      ))}
    </div>
  )
}

function PendingGallery({
  pending,
  recognizing,
  disabled,
  onRecognize,
  onRemove,
}: {
  pending: PendingImage[]
  recognizing: string | null
  disabled: boolean
  onRecognize: (image: PendingImage) => void
  onRemove: (key: string) => void
}) {
  if (!pending.length) return null
  return (
    <div className="cn-pending-grid">
      {pending.map((image) => (
        <div className="cn-pending-item" key={image.key}>
          <img src={image.dataUrl} alt={image.filename} />
          <div className="cn-pending-meta">
            <span title={image.filename}>{image.filename}</span>
            <small>{(image.size / 1024 / 1024).toFixed(2)} MB</small>
          </div>
          <div className="cn-pending-actions">
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              disabled={disabled || recognizing !== null}
              onClick={() => onRecognize(image)}
            >
              {recognizing === image.key ? '识图中…' : 'AI 识图'}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost danger-text"
              disabled={disabled}
              onClick={() => onRemove(image.key)}
            >
              移除
            </button>
          </div>
        </div>
      ))}
    </div>
  )
}

export default function PracticeNoteModal({
  courseId,
  practiceId,
  question,
  note,
  onClose,
  onSaved,
}: {
  courseId: number
  practiceId: number
  question: string
  note: PracticeNoteData | null
  onClose: () => void
  onSaved: (note: PracticeNoteData | null) => void
}) {
  const [content, setContent] = useState(note?.content || '')
  const [removedIds, setRemovedIds] = useState<string[]>([])
  const [added, setAdded] = useState<PendingImage[]>([])
  const [busy, setBusy] = useState(false)
  const [recognizing, setRecognizing] = useState<string | null>(null)
  const [message, setMessage] = useState('')

  const keptImages = (note?.images ?? []).filter((image) => !removedIds.includes(image.id))
  const totalImages = keptImages.length + added.length
  const empty = !content.trim() && totalImages === 0

  async function pickFiles(event: React.ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (!selected.length) return
    setMessage('')
    const { images, errors } = await readPendingFiles(selected, MAX_IMAGES - totalImages)
    if (images.length) setAdded((previous) => [...previous, ...images].slice(0, MAX_IMAGES))
    if (errors.length) setMessage(errors.join('；'))
  }

  async function recognize(image: PendingImage) {
    if (recognizing || busy) return
    setRecognizing(image.key)
    setMessage('')
    try {
      const result = await revisionRequest(`/courses/${courseId}/notes/recognize`, 'POST', { image: image.dataUrl })
      const draft = String(result?.draft || '').trim()
      if (!draft) throw new Error('没有识别到文字，请手动填写笔记')
      setContent((previous) => (previous.trim() ? previous.replace(/\s+$/, '') + '\n\n' + draft : draft))
      toast('AI 识图草稿已填入笔记，请核对后补充自己的错因和感悟')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'AI 识图失败，可手动填写笔记')
    } finally {
      setRecognizing(null)
    }
  }

  async function save() {
    if (busy || empty) return
    setBusy(true)
    setMessage('')
    try {
      const response = await revisionRequest(`/courses/${courseId}/practice/${practiceId}/note`, 'PUT', {
        content: content.trim(),
        remove_image_ids: removedIds,
        add_images: added.map((image) => ({ filename: image.filename, data: image.dataUrl })),
      })
      onSaved((response?.note as PracticeNoteData | null) ?? null)
      toast(note ? '做题笔记已更新' : '做题笔记已保存')
      onClose()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '保存失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  async function removeNote() {
    if (busy || !note) return
    if (!window.confirm('删除这道题的做题笔记？删除后无法恢复。')) return
    setBusy(true)
    setMessage('')
    try {
      await revisionRequest(`/courses/${courseId}/practice/${practiceId}/note`, 'DELETE')
      onSaved(null)
      toast('做题笔记已删除')
      onClose()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '删除失败，请稍后重试')
      setBusy(false)
    }
  }

  return (
    <Modal
      title={note ? '编辑做题笔记' : '写做题笔记'}
      subtitle="记录错因、思路和感悟，也可以上传手写草稿或截图；做题和错题记录都会保留"
      onClose={onClose}
      footer={
        <div className="cn-edit-foot">
          {note && (
            <button type="button" className="btn btn-ghost danger-text" disabled={busy} onClick={() => void removeNote()}>
              删除笔记
            </button>
          )}
          <span style={{ flex: 1 }} />
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={onClose}>取消</button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || recognizing !== null || empty}
            onClick={() => void save()}
          >
            <Icon name="check" />
            {busy ? '正在保存…' : note ? '保存修改' : '保存做题笔记'}
          </button>
        </div>
      }
    >
      <div className="pn-edit-grid">
        <div className="pn-question">
          <b>题目摘录</b>
          <p>{question}</p>
        </div>
        <label className="cn-field">
          我的笔记 / 错因与感悟
          <textarea
            className="cn-textarea"
            rows={6}
            maxLength={8000}
            placeholder="例如：错因是漏看了……；正确思路是……；下次遇到这类题我先……"
            value={content}
            onChange={(event) => setContent(event.target.value)}
          />
        </label>
        {keptImages.length > 0 && (
          <div>
            <span className="cn-field-label">已有图片（可移除）</span>
            <div className="cn-edit-images">
              {keptImages.map((image) => (
                <div className="cn-edit-image" key={image.id}>
                  <PracticeNoteThumb courseId={courseId} noteId={note!.id} image={image} />
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost danger-text"
                    disabled={busy}
                    onClick={() => setRemovedIds((previous) => [...previous, image.id])}
                  >
                    移除这张
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
        <div className="cn-upload-row">
          <label className={`cn-upload-btn${busy || totalImages >= MAX_IMAGES ? ' disabled' : ''}`}>
            <Icon name="upload" />
            <span>上传我的图片</span>
            <input
              type="file"
              accept="image/png,image/jpeg"
              multiple
              disabled={busy || totalImages >= MAX_IMAGES}
              onChange={(event) => void pickFiles(event)}
            />
          </label>
          <span className="cn-hint">支持 PNG / JPEG，单张 ≤5 MB；当前 {totalImages}/{MAX_IMAGES} 张</span>
        </div>
        <PendingGallery
          pending={added}
          recognizing={recognizing}
          disabled={busy}
          onRecognize={(image) => void recognize(image)}
          onRemove={(key) => setAdded((previous) => previous.filter((item) => item.key !== key))}
        />
        {message && <p className="cn-status" role="status">{message}</p>}
      </div>
    </Modal>
  )
}
