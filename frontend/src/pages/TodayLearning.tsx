import { useEffect, useState } from 'react'
import { getToken } from '../lib/api'
import { readCourseResponse } from '../lib/courseResponse'

export default function TodayLearning({ open }: { open: () => void }) {
  const [items, setItems] = useState<{ id: number; course_id: number; course: string; title: string; kind: string }[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    fetch('/api/study/today', { headers: { Authorization: 'Bearer ' + getToken() } })
      .then(async response => {
        const data = await readCourseResponse(response)
        if (!response.ok) throw new Error('课程待办暂时无法读取')
        setItems(data)
      }).catch(error => setError(error.message))
  }, [])
  return <section className="learning-entry">
    <h2>今日课程学习</h2>
    {error && <p role="status">{error}</p>}
    {!error && !items.length && <p>今天暂无到期的课程任务或复习。</p>}
    {items.map(item => <div key={item.kind + "-" + item.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, margin: '12px 0' }}>
      <span>{item.course} · {item.title}</span>
      <button className="btn" onClick={() => {
        sessionStorage.setItem('evolve-open-course', String(item.course_id))
        sessionStorage.setItem('evolve-course-tab', item.kind === 'practice' ? 'study' : 'records')
        sessionStorage.setItem('evolve-learning-question', item.title)
        open()
      }}>{item.kind === 'task' ? '开始学习' : '开始复习'}</button>
    </div>)}
  </section>
}

