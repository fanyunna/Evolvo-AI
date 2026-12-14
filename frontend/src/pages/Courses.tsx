import CourseStudy from './CourseStudy'
import CourseFiles from './CourseFiles'
import { readCourseResponse } from '../lib/courseResponse'
import LearningDesk from './LearningDesk'
import CourseTutor from './CourseTutor'
import { useEffect, useState } from 'react'
import { getToken } from '../lib/api'

interface Course {
  id: number
  name: string
  materials: string
  progress: string
  questions: string
}
const empty = { name: '', materials: '', progress: '', questions: '' }

export default function CoursesPage() {
  const [courses, setCourses] = useState<Course[]>([])
  const [selected, setSelected] = useState<number | null>(null)
  const [draft, setDraft] = useState(empty)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  async function load() {
    const response = await fetch('/api/courses', {
      headers: { Authorization: 'Bearer ' + getToken() },
    })
    if (!response.ok) throw new Error('读取课程失败，请检查登录和网络')
    const loaded: Course[] = await readCourseResponse(response)
    setCourses(loaded)
    const requested = sessionStorage.getItem('evolve-open-course')
    if (requested) {
      const course = loaded.find(item => item.id === Number(requested))
      sessionStorage.removeItem('evolve-open-course')
      if (course) {
        setSelected(course.id)
        setDraft({ name: course.name, materials: course.materials, progress: course.progress, questions: course.questions })
      }
    }
  }

  useEffect(() => { load().catch(error => setMessage(error.message)) }, [])

  async function save(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch(selected === null ? '/api/courses' : '/api/courses/' + selected, {
        method: selected === null ? 'POST' : 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + getToken() },
        body: JSON.stringify(draft),
      })
      if (!response.ok) throw new Error('保存失败，请检查输入或稍后重试')
      const course: Course = await readCourseResponse(response)
      setSelected(course.id)
      await load()
      setMessage('课程已保存')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  return <div className="courses-page">
    <header className="courses-header"><div><span className="courses-eyebrow">学习空间</span><h1>我的课程</h1><p>从上次停下的地方，继续学下去。</p></div><div className="courses-count"><strong>{courses.length}</strong><span>门课程</span></div></header>
    <nav className="course-tabs" aria-label="选择课程">
      {courses.map(course => <button key={course.id} disabled={busy}
        aria-pressed={selected === course.id}
        onClick={() => {
          setSelected(course.id)
          setDraft({ name: course.name, materials: course.materials, progress: course.progress, questions: course.questions })
          setMessage('')
        }}>{course.name}</button>)}
      <button disabled={busy} onClick={() => {
        setSelected(null)
        setDraft(empty)
        setMessage('')
      }}>＋ 新建课程</button>
    </nav><section className="course-editor"><div className="course-editor-heading"><span className="course-symbol" aria-hidden="true">✦</span><div><h2>{selected === null ? '开启一门新课程' : draft.name || '课程资料'}</h2><p>整理资料、记录进度，留住每一次思考。</p></div></div><form onSubmit={save} className="course-details-form">
      <label>课程名称<input required maxLength={100} value={draft.name}
        onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
<button disabled={busy || !draft.name.trim()}>{busy ? '正在保存…' : '保存课程'}</button>
    </form><CourseFiles key={selected ?? "new"} courseId={selected} /></section>
<p className={message ? "course-status" : "course-status-empty"} role="status">{message}</p>
    {selected !== null && <button className="course-delete" disabled={busy} onClick={async () => {
      if (!window.confirm('删除当前课程及其资料、辅导和学习记录？')) return
      setBusy(true)
      try {
        const response = await fetch('/api/courses/' + selected, {
          method: 'DELETE', headers: { Authorization: 'Bearer ' + getToken() },
        })
        if (!response.ok) throw new Error('删除失败')
        setSelected(null)
        setDraft(empty)
        await load()
        setMessage('课程及关联记录已删除')
      } catch (error) { setMessage(error instanceof Error ? error.message : '删除失败') }
      finally { setBusy(false) }
    }}>删除当前课程及记录</button>}
    {selected !== null && <><CourseStudy key={"study-" + selected} courseId={selected} /><details className="course-extra-tutor"><summary>补充辅导 · 图片题目与分步提示</summary><CourseTutor key={"tutor-" + selected} courseId={selected} /></details><LearningDesk key={"desk-" + selected} courseId={selected} /></>}
  </div>
}












