import { useEffect, useState } from 'react'
import { getToken } from '../lib/api'
import { readCourseResponse } from '../lib/courseResponse'
import CourseFiles from './CourseFiles'
import CourseNotes from './CourseNotes'
import CramPage from './Cram'
import CourseStudy from './CourseStudy'
import CourseTutor from './CourseTutor'
import LearningDesk from './LearningDesk'
import { Skeleton } from '../components/ui'
import Icon from '../components/Icon'

interface Course {
  id: number
  name: string
}

type WorkspaceTab = 'files' | 'notes' | 'cram' | 'study' | 'records'

const TABS: { id: WorkspaceTab; step: string; label: string; desc: string }[] = [
  { id: 'files', step: '01', label: '资料库', desc: '导入课件、文档与图片' },
  { id: 'notes', step: '02', label: '笔记感悟', desc: '知识点配图 · 笔记与 AI 识图' },
  { id: 'cram', step: '03', label: '突击复习', desc: '划重点 · 汇总重点文档' },
  { id: 'study', step: '04', label: '期末复习', desc: '资料问答 · 批量出题 · 错题变式' },
  { id: 'records', step: '05', label: '学习记录', desc: '证据 · 错题 · 七天排程' },
]

export default function CoursesPage() {
  const [courses, setCourses] = useState<Course[]>([])
  const [selected, setSelected] = useState<number | null>(null)
  const [name, setName] = useState('')
  const [tab, setTab] = useState<WorkspaceTab>('files')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [destination] = useState(() => ({
    id: Number(sessionStorage.getItem('evolve-open-course') || 0),
    tab: sessionStorage.getItem('evolve-course-tab'),
  }))

  async function load(selectId?: number, requestedTab?: string | null) {
    const response = await fetch('/api/courses', {
      headers: { Authorization: 'Bearer ' + getToken() },
    })
    if (!response.ok) throw new Error('读取课程失败，请检查登录和网络')
    const loaded: Course[] = await readCourseResponse(response)
    setCourses(loaded)
    const requested = loaded.find((item) => item.id === selectId)
    if (requestedTab && !requested) {
      sessionStorage.removeItem('evolve-learning-question')
      setMessage('该课程已不存在，请重新选择课程')
    } else if (requestedTab === 'study' || requestedTab === 'records') {
      setTab(requestedTab)
    }
    const next = requested ?? loaded.find((item) => item.id === selected) ?? loaded[0]
    if (next) {
      setSelected(next.id)
      setName(next.name)
    }
  }

  useEffect(() => {
    sessionStorage.removeItem('evolve-open-course')
    sessionStorage.removeItem('evolve-course-tab')
    load(destination.id, destination.tab).catch((error) => setMessage(error.message)).finally(() => setLoading(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function save(event: React.FormEvent) {
    event.preventDefault()
    if (!name.trim()) {
      setMessage('请先填写课程名称')
      return
    }
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch(selected === null ? '/api/courses' : '/api/courses/' + selected, {
        method: selected === null ? 'POST' : 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + getToken() },
        body: JSON.stringify({ name: name.trim() }),
      })
      if (!response.ok) throw new Error('保存失败，请检查输入或稍后重试')
      const course: Course = await readCourseResponse(response)
      setSelected(course.id)
      setName(course.name)
      await load(course.id)
      setMessage(selected === null ? '课程已创建，接下来导入第一份资料吧' : '课程名称已保存')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  async function removeCourse() {
    if (selected === null) return
    if (!window.confirm('删除当前课程及其资料、辅导和学习记录？删除后无法恢复。')) return
    setBusy(true)
    try {
      const response = await fetch('/api/courses/' + selected, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer ' + getToken() },
      })
      if (!response.ok) throw new Error('删除失败，请稍后重试')
      setSelected(null)
      setName('')
      setTab('files')
      await load()
      setMessage('课程及关联记录已删除')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '删除失败')
    } finally {
      setBusy(false)
    }
  }

  const selectCourse = (course: Course) => {
    setSelected(course.id)
    setName(course.name)
    setMessage('')
  }

  return (
    <div className="courses-page">
      <header className="courses-header course-hero">
        <div className="course-hero-copy">
          <span className="courses-eyebrow">COURSE WORKSPACE · 核心学习闭环</span>
          <h1>我的课程</h1>
          <p>上传课程资料、记录图文笔记与感悟，生成有原文依据的期末复习题；答错自动加入同考点变式题和复习安排。</p>
          <div className="course-hero-flow" aria-label="课程学习流程">
            <span><b>01</b> 导入资料</span><i>→</i>
            <span><b>02</b> 图文笔记</span><i>→</i>
            <span><b>03</b> 生成复习题</span><i>→</i>
            <span><b>04</b> 错题变式与复习</span>
          </div>
        </div>
        <div className="courses-count">
          <strong>{courses.length}</strong>
          <span>门课程</span>
          <small>本地学习空间</small>
        </div>
      </header>

      {message && <p className="course-status" role="status">{message}</p>}

      {loading ? (
        <div className="course-loading-grid">
          <Skeleton lines={3} />
          <Skeleton lines={3} />
        </div>
      ) : (
        <>
          <div className="course-switcher-row">
            <nav className="course-tabs" aria-label="选择课程">
              {courses.map((course) => (
                <button
                  key={course.id}
                  disabled={busy}
                  aria-pressed={selected === course.id}
                  onClick={() => selectCourse(course)}
                >
                  <span>{course.name}</span>
                </button>
              ))}
              <button
                className="course-new-btn"
                disabled={busy}
                aria-pressed={selected === null}
                onClick={() => {
                  setSelected(null)
                  setName('')
                  setMessage('')
                }}
              >
                ＋ 新建课程
              </button>
            </nav>
            {courses.length > 0 && (
              <span className="course-switcher-hint">选择一门课，进入它的学习工作台</span>
            )}
          </div>

          {selected === null ? (
            <section className="course-editor course-create-card">
              <div className="course-editor-heading">
                <span className="course-symbol" aria-hidden="true"><Icon name="book" /></span>
                <div>
                  <h2>{courses.length === 0 ? '创建第一门课程' : '开启一门新课程'}</h2>
                  <p>先给课程起个名字，保存后即可批量导入资料并开启有据问答。</p>
                </div>
              </div>
              <form onSubmit={save} className="course-create-form">
                <label>
                  课程名称
                  <input
                    required
                    maxLength={100}
                    placeholder="例如：数据结构、软件工程、大学英语"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                  />
                </label>
                <button className="btn btn-primary" disabled={busy || !name.trim()}>
                  {busy ? '正在创建…' : '创建课程并开始'}
                </button>
              </form>
              <div className="course-create-perks">
                <div><b>有据问答</b><span>回答可定位到原文文件与页码</span></div>
                <div><b>图文笔记</b><span>上传自己的图片，写笔记感悟并可 AI 识图</span></div>
                <div><b>复习排程</b><span>错题与低信心作答自动安排重练</span></div>
              </div>
            </section>
          ) : (
            <>
              <section className="course-workbench-head">
                <div className="course-workbench-title">
                  <span className="course-symbol" aria-hidden="true"><Icon name="book" /></span>
                  <div>
                    <span className="course-active-tag">当前课程</span>
                    <h2>{name || '未命名课程'}</h2>
                    <p>五步工作台：导入资料 → 记录图文笔记 → 突击划重点 → 生成期末复习题 → 复盘学习记录。</p>
                  </div>
                </div>
                <div className="course-workbench-actions">
                  <button className="btn btn-ghost" onClick={() => setTab('files')}>导入资料</button>
                  <button className="btn btn-primary" onClick={() => setTab('study')}>期末复习</button>
                </div>
              </section>

              <details className="course-settings">
                <summary>课程设置（重命名 / 删除课程）</summary>
                <div className="course-settings-body">
                  <form onSubmit={save} className="course-details-form">
                    <label>
                      课程名称
                      <input
                        required
                        maxLength={100}
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                      />
                    </label>
                    <button className="btn btn-primary" disabled={busy || !name.trim()}>
                      {busy ? '正在保存…' : '保存修改'}
                    </button>
                  </form>
                  <button className="course-delete btn btn-ghost" disabled={busy} onClick={removeCourse}>
                    删除当前课程及全部记录
                  </button>
                </div>
              </details>

              <div className="course-steps" role="tablist" aria-label="课程工作台">
                {TABS.map((item) => (
                  <button
                    key={item.id}
                    role="tab"
                    aria-selected={tab === item.id}
                    className={`course-step${tab === item.id ? ' active' : ''}`}
                    onClick={() => setTab(item.id)}
                  >
                    <span className="course-step-copy">
                      <b><i>{item.step}</i> {item.label}</b>
                      <small>{item.desc}</small>
                    </span>
                  </button>
                ))}
              </div>

              <section className="course-workspace-panel" role="tabpanel">
                {tab === 'files' && <CourseFiles key={'files-' + selected} courseId={selected} />}
                {tab === 'notes' && <CourseNotes key={'notes-' + selected} courseId={selected} />}
                {tab === 'cram' && <CramPage key={'cram-' + selected} courseId={selected} />}
                {tab === 'study' && <CourseStudy key={'study-' + selected} courseId={selected} />}
                {tab === 'records' && <LearningDesk key={'records-' + selected} courseId={selected} />}
              </section>

              <details className="course-extra-tool">
                <summary>更多工具：图片题目与分步辅导</summary>
                <div className="course-tutor-wrap">
                  <div className="panel-intro">
                    <span className="tag primary">补充辅导</span>
                    <h2>图片题目与分步提示</h2>
                    <p>上传题目截图或手写草稿，模型先转录、由你核对，再按“提示 / 分步 / 完整解析 / 理解检查”进行辅导。</p>
                  </div>
                  <CourseTutor key={'tutor-' + selected} courseId={selected} />
                </div>
              </details>
            </>
          )}
        </>
      )}
    </div>
  )
}
