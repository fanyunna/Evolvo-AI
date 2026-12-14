import { useEffect, useState } from 'react'
import { getToken } from '../lib/api'
import { readCourseResponse } from '../lib/courseResponse'

interface Attachment { id: number; filename: string; size: number }

export default function CourseFiles({ courseId }: { courseId: number | null }) {
  const [files, setFiles] = useState<Attachment[]>([])
  const [busy, setBusy] = useState(false)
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
  return <div className="course-files">
    <div className="course-files-heading"><strong>本地资料</strong><span>PDF、文档、课件与图片 · 单个文件最大 20 MB</span></div>
    <label className="course-file-add">
      {busy ? '正在添加…' : '＋ 添加本地文件'}
      <input type="file" disabled={busy || courseId === null} accept=".pdf,.txt,.docx,.pptx,.xlsx,.png,.jpg,.jpeg" onChange={async event => {
        const file = event.target.files?.[0]
        if (!file) return
        event.target.value = ''
        if (file.size > 20 * 1024 * 1024) { setMessage('单个文件请小于 20 MB'); return }
        setBusy(true)
        setMessage('')
        try {
          const data = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(String(reader.result).split(',')[1])
            reader.onerror = () => reject(new Error('文件读取失败'))
            reader.readAsDataURL(file)
          })
          const added = await request('/files', 'POST', { filename: file.name, data })
          setFiles(previous => [...previous, added])
          window.dispatchEvent(new Event('course-files-updated'))
          setMessage('文件已保存，可随时打开查看')
        } catch (error) { setMessage(error instanceof Error ? error.message : '添加失败') }
        finally { setBusy(false) }
      }} />
    </label>
    {courseId === null && <p>先保存课程，即可添加资料文件。</p>}
    {files.map(file => <div key={file.id} className="course-file-row">
      <div><strong>{file.filename}</strong><small>{(file.size / 1024 / 1024).toFixed(2)} MB</small></div>
      <div><button type="button" onClick={() => open(file, false)}>打开</button>
        <button type="button" onClick={() => open(file, true)}>下载</button>
        <button type="button" disabled={busy} onClick={async () => {
          if (!window.confirm('移除这份课程资料？')) return
          setBusy(true)
          try {
            await request('/records/' + file.id, 'DELETE')
            setFiles(previous => previous.filter(item => item.id !== file.id))
            window.dispatchEvent(new Event('course-files-updated'))
          } catch (error) { setMessage(error instanceof Error ? error.message : '移除失败') }
          finally { setBusy(false) }
        }}>移除</button></div>
    </div>)}
    <p role="status">{message}</p>
  </div>
}


