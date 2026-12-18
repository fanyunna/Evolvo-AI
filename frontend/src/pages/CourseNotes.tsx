import { useEffect, useState } from 'react'
import { getToken } from '../lib/api'
import { readCourseResponse } from '../lib/courseResponse'
import { Modal, Skeleton, toast } from '../components/ui'
import Icon from '../components/Icon'
import './course-notes.css'

interface NoteImageMeta {
  id: string
  filename: string
  mime: string
  size: number
}

interface CourseNote {
  id: number
  course_id: number
  title: string
  content: string
  images: NoteImageMeta[]
  created_at: string | null
  updated_at: string | null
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

async function courseRequest(courseId: number, path: string, init: RequestInit = {}) {
  const headers: Record<string, string> = { Authorization: 'Bearer ' + getToken() }
  if (init.body) headers['Content-Type'] = 'application/json'
  const response = await fetch('/api/courses/' + courseId + path, {
    ...init,
    headers: { ...headers, ...((init.headers as Record<string, string> | undefined) ?? {}) },
  })
  const data = await readCourseResponse(response)
  if (!response.ok) throw new Error(typeof data?.detail === 'string' ? data.detail : '操作失败，请稍后重试')
  return data
}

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

function formatTime(iso: string | null) {
  if (!iso) return ''
  return iso.slice(0, 16).replace('T', ' ')
}

function NoteImage({ courseId, noteId, image }: { courseId: number; noteId: number; image: NoteImageMeta }) {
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
    <figure className="note-image">
      <button type="button" onClick={() => window.open(url, '_blank', 'noopener')} title="点击查看大图">
        <img src={url} alt={image.filename} />
      </button>
      <figcaption>{image.filename}</figcaption>
    </figure>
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

export default function CourseNotes({ courseId }: { courseId: number }) {
  const [notes, setNotes] = useState<CourseNote[]>([])
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState('')
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [pending, setPending] = useState<PendingImage[]>([])
  const [saving, setSaving] = useState(false)
  const [recognizing, setRecognizing] = useState<string | null>(null)
  const [editing, setEditing] = useState<CourseNote | null>(null)

  async function load() {
    setLoading(true)
    try {
      const data = await courseRequest(courseId, '/notes')
      setNotes(Array.isArray(data) ? data : [])
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '读取笔记失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courseId])

  async function pickFiles(event: React.ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (!selected.length) return
    setMessage('')
    const slots = MAX_IMAGES - pending.length
    const { images, errors } = await readPendingFiles(selected, slots)
    if (images.length) setPending((previous) => [...previous, ...images].slice(0, MAX_IMAGES))
    if (errors.length) setMessage(errors.join('；'))
  }

  async function recognize(image: PendingImage) {
    if (recognizing || saving) return
    setRecognizing(image.key)
    setMessage('')
    try {
      const result = await courseRequest(courseId, '/notes/recognize', {
        method: 'POST',
        body: JSON.stringify({ image: image.dataUrl }),
      })
      const draft = String(result?.draft || '').trim()
      if (!draft) throw new Error('没有识别到文字，请手动填写笔记')
      setContent((previous) => (previous.trim() ? previous.replace(/\s+$/, '') + '\n\n' + draft : draft))
      toast('AI 识图草稿已填入笔记，请核对后补充自己的感悟')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'AI 识图失败，可手动填写笔记')
    } finally {
      setRecognizing(null)
    }
  }

  async function save() {
    if (saving) return
    if (!content.trim() && !pending.length) {
      setMessage('请写点笔记或感悟，或至少上传一张图片')
      return
    }
    setSaving(true)
    setMessage('')
    try {
      const created = (await courseRequest(courseId, '/notes', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          content: content.trim(),
          images: pending.map((image) => ({ filename: image.filename, data: image.dataUrl })),
        }),
      })) as CourseNote
      setNotes((previous) => [created, ...previous])
      setTitle('')
      setContent('')
      setPending([])
      toast('图文笔记已保存')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '保存失败，请稍后重试')
    } finally {
      setSaving(false)
    }
  }

  async function remove(note: CourseNote) {
    if (!window.confirm(`删除笔记「${note.title}」？删除后无法恢复。`)) return
    try {
      await courseRequest(courseId, '/notes/' + note.id, { method: 'DELETE' })
      setNotes((previous) => previous.filter((item) => item.id !== note.id))
      toast('笔记已删除')
    } catch (error) {
      toast(error instanceof Error ? error.message : '删除失败')
    }
  }

  const imageCount = notes.reduce((sum, note) => sum + (note.images?.length ?? 0), 0)

  if (loading) {
    return (
      <div className="course-notes">
        <Skeleton lines={3} />
        <Skeleton lines={4} />
      </div>
    )
  }

  return (
    <div className="course-notes">
      <div className="cn-head">
        <div>
          <span className="study-kicker">STEP 02 · 多模态复习笔记</span>
          <h2>知识点笔记与感悟</h2>
          <p>复习知识点时上传自己的手写草稿、课件截图或错题照片，配上自己的笔记与感悟；也可以点「AI 识图」把图片整理成可编辑的文字草稿。</p>
        </div>
        <div className="cn-stat">
          <b>{notes.length}</b>
          <span>篇笔记 · {imageCount} 张图片</span>
        </div>
      </div>

      <section className="cn-composer">
        <div className="cn-composer-head">
          <b>记一条新笔记</b>
          <span className="cn-hint">图片仅保存在当前课程；单张 ≤5 MB，每篇最多 {MAX_IMAGES} 张</span>
        </div>
        <label className="cn-field">
          知识点 / 标题
          <input
            className="cn-input"
            maxLength={160}
            placeholder="例如：交换机远程登录的配置条件"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <label className="cn-field">
          我的笔记与感悟
          <textarea
            className="cn-textarea"
            rows={4}
            maxLength={8000}
            placeholder="写下这个知识点的理解、易错点、自己的感悟…也可以先上传图片，再用「AI 识图」生成草稿后修改。"
            value={content}
            onChange={(event) => setContent(event.target.value)}
          />
        </label>
        <div className="cn-upload-row">
          <label className={`cn-upload-btn${saving ? ' disabled' : ''}`}>
            <Icon name="upload" />
            <span>上传我的图片</span>
            <input
              type="file"
              accept="image/png,image/jpeg"
              multiple
              disabled={saving || pending.length >= MAX_IMAGES}
              onChange={(event) => void pickFiles(event)}
            />
          </label>
          <span className="cn-hint">支持 PNG / JPEG；可多选，最多 {MAX_IMAGES} 张</span>
        </div>
        <PendingGallery
          pending={pending}
          recognizing={recognizing}
          disabled={saving}
          onRecognize={(image) => void recognize(image)}
          onRemove={(key) => setPending((previous) => previous.filter((item) => item.key !== key))}
        />
        <div className="cn-composer-actions">
          <span className="cn-hint">AI 识图结果会追加到「我的笔记与感悟」，请核对后补充自己的理解再保存。</span>
          <button type="button" className="btn btn-primary" disabled={saving || recognizing !== null} onClick={() => void save()}>
            <Icon name="check" />
            {saving ? '正在保存…' : '保存图文笔记'}
          </button>
        </div>
        {message && <p className="cn-status" role="status">{message}</p>}
      </section>

      {notes.length === 0 ? (
        <div className="cn-empty">
          <span className="cn-empty-icon" aria-hidden="true"><Icon name="layers" /></span>
          <div>
            <b>还没有知识点笔记</b>
            <p>复习时可以上传自己的手写笔记或截图，写下感悟；AI 识图会把图片里的文字、公式和知识点整理成草稿。</p>
          </div>
        </div>
      ) : (
        <div className="cn-list">
          {notes.map((note) => (
            <article className="cn-card" key={note.id}>
              <div className="cn-card-head">
                <div>
                  <h3>{note.title || '未命名知识点'}</h3>
                  <span className="cn-meta">
                    {formatTime(note.updated_at || note.created_at)}
                    {note.images?.length ? ` · ${note.images.length} 张图片` : ''}
                  </span>
                </div>
                <div className="cn-card-actions">
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing(note)}>编辑</button>
                  <button type="button" className="btn btn-sm btn-ghost danger-text" onClick={() => void remove(note)}>删除</button>
                </div>
              </div>
              {note.content && <p className="cn-content">{note.content}</p>}
              {note.images?.length > 0 && (
                <div className="cn-images">
                  {note.images.map((image) => (
                    <NoteImage key={image.id} courseId={courseId} noteId={note.id} image={image} />
                  ))}
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      {editing && (
        <EditNoteModal
          key={editing.id}
          courseId={courseId}
          note={editing}
          onClose={() => setEditing(null)}
          onUpdated={(updated) => {
            setNotes((previous) => previous.map((item) => (item.id === updated.id ? updated : item)))
          }}
          onDeleted={(id) => {
            setNotes((previous) => previous.filter((item) => item.id !== id))
          }}
        />
      )}
    </div>
  )
}

function EditNoteModal({
  courseId,
  note,
  onClose,
  onUpdated,
  onDeleted,
}: {
  courseId: number
  note: CourseNote
  onClose: () => void
  onUpdated: (note: CourseNote) => void
  onDeleted: (id: number) => void
}) {
  const [title, setTitle] = useState(note.title || '')
  const [content, setContent] = useState(note.content || '')
  const [removedIds, setRemovedIds] = useState<string[]>([])
  const [added, setAdded] = useState<PendingImage[]>([])
  const [busy, setBusy] = useState(false)
  const [recognizing, setRecognizing] = useState<string | null>(null)
  const [message, setMessage] = useState('')

  const keptImages = (note.images ?? []).filter((image) => !removedIds.includes(image.id))
  const totalImages = keptImages.length + added.length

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
      const result = await courseRequest(courseId, '/notes/recognize', {
        method: 'POST',
        body: JSON.stringify({ image: image.dataUrl }),
      })
      const draft = String(result?.draft || '').trim()
      if (!draft) throw new Error('没有识别到文字，请手动填写笔记')
      setContent((previous) => (previous.trim() ? previous.replace(/\s+$/, '') + '\n\n' + draft : draft))
      toast('AI 识图草稿已填入笔记，请核对后保存')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'AI 识图失败，可手动填写笔记')
    } finally {
      setRecognizing(null)
    }
  }

  async function save() {
    if (busy) return
    if (!content.trim() && totalImages === 0) {
      setMessage('请填写笔记内容或保留至少一张图片')
      return
    }
    setBusy(true)
    setMessage('')
    try {
      const updated = (await courseRequest(courseId, '/notes/' + note.id, {
        method: 'PUT',
        body: JSON.stringify({
          title: title.trim(),
          content: content.trim(),
          remove_image_ids: removedIds,
          add_images: added.map((image) => ({ filename: image.filename, data: image.dataUrl })),
        }),
      })) as CourseNote
      onUpdated(updated)
      toast('笔记已更新')
      onClose()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '保存失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  async function removeNote() {
    if (busy) return
    if (!window.confirm(`删除笔记「${note.title}」？删除后无法恢复。`)) return
    setBusy(true)
    try {
      await courseRequest(courseId, '/notes/' + note.id, { method: 'DELETE' })
      onDeleted(note.id)
      toast('笔记已删除')
      onClose()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '删除失败')
      setBusy(false)
    }
  }

  return (
    <Modal
      title="编辑知识点笔记"
      subtitle="可修改文字、移除旧图片，或继续补充新的图片和感悟"
      onClose={onClose}
      footer={
        <div className="cn-edit-foot">
          <button type="button" className="btn btn-ghost danger-text" disabled={busy} onClick={() => void removeNote()}>
            删除笔记
          </button>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={onClose}>取消</button>
          <button type="button" className="btn btn-primary" disabled={busy || recognizing !== null} onClick={() => void save()}>
            {busy ? '正在保存…' : '保存修改'}
          </button>
        </div>
      }
    >
      <div className="cn-edit-grid">
        <label className="cn-field">
          知识点 / 标题
          <input className="cn-input" maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} />
        </label>
        <label className="cn-field">
          我的笔记与感悟
          <textarea className="cn-textarea" rows={6} maxLength={8000} value={content} onChange={(event) => setContent(event.target.value)} />
        </label>
        {keptImages.length > 0 && (
          <div>
            <span className="cn-field-label">已有图片（可移除）</span>
            <div className="cn-edit-images">
              {keptImages.map((image) => (
                <div className="cn-edit-image" key={image.id}>
                  <NoteImage courseId={courseId} noteId={note.id} image={image} />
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
            <span>添加图片</span>
            <input
              type="file"
              accept="image/png,image/jpeg"
              multiple
              disabled={busy || totalImages >= MAX_IMAGES}
              onChange={(event) => void pickFiles(event)}
            />
          </label>
          <span className="cn-hint">当前 {totalImages}/{MAX_IMAGES} 张，单张 ≤5 MB</span>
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
