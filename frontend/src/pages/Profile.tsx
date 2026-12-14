import { PreferencesPanel } from './RevisionPanels'
import { useState } from 'react'
import type { PageProps } from '../App'
import Icon from '../components/Icon'
import { Modal, fmtDate, toast } from '../components/ui'
import { api } from '../lib/api'
import type { Profile } from '../lib/types'

const SAMPLE_FILES = ['简历_小林.pdf', '学习笔记_第3周.md', '项目资料.zip']

export default function ProfilePage({ me, reload }: PageProps) {
  const [chat, setChat] = useState<{ me: boolean; text: string }[]>([])
  const [input, setInput] = useState('')
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const p = me.profile
  const confirmed = p.facts.filter((f) => f.confirmed).length
  const pct = Math.round((confirmed / Math.max(1, p.facts.length)) * 100)

  const send = async () => {
    const v = input.trim()
    if (!v || busy) return
    setInput('')
    setChat((prev) => [...prev, { me: true, text: v }])
    setBusy(true)
    try {
      let key = '补充说明'
      if (/小时|时间|周/.test(v)) key = '时间约束'
      else if (/技能|会|掌握|学过/.test(v)) key = '补充技能'
      else if (/目标|想做|希望/.test(v)) key = '成长方向'
      await api.addFact(key, v, '对话采集', false)
      await reload()
      setChat((prev) => [
        ...prev,
        { me: false, text: `记下了，我已经把它存成一条「${key}」，并标记为待确认。确认后才会参与计划生成。` },
      ])
    } catch {
      toast('保存失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  const upload = async () => {
    const name = SAMPLE_FILES[Math.floor(Math.random() * SAMPLE_FILES.length)]
    setChat((prev) => [...prev, { me: true, text: `上传了文件：${name}` }])
    try {
      await api.addFact('项目经历', `已解析 ${name}：做过课程项目，熟悉基础前后端`, `文件解析：${name}`, false)
      await reload()
      setChat((prev) => [
        ...prev,
        {
          me: false,
          text: `已登记来自 ${name} 的信息，并标为待确认。演示版只记录文件名与摘要，不做真实的 PDF / DOCX 文本抽取。`,
        },
      ])
    } catch {
      toast('保存失败')
    }
  }

  const confirmFact = async (id: number) => {
    await api.patchFact(id, { confirmed: true })
    await reload()
    toast('已确认')
  }

  const removeFact = async (id: number) => {
    await api.deleteFact(id)
    await reload()
    toast('已删除该条画像')
  }

  const reextract = async () => {
    await api.addFact('时间安排特征', '习惯在晚间推进任务，周末投入更集中', 'AI 推断', false)
    await reload()
    toast('已新增 1 条 AI 推断，请确认')
  }

  return (
    <div className="wrap"><PreferencesPanel />
      <div className="page-head">
        <div>
          <h1>AI 认知中心 🧠</h1>
          <div className="sub">
            AI 对你的了解程度 {confirmed}/{p.facts.length} 条已确认 · 画像越准确，计划越贴合
          </div>
        </div>
        <button className="btn btn-ghost" onClick={reextract}>
          <Icon name="refresh" />
          AI 重新提取
        </button>
      </div>

      <div
        style={{
          background: 'var(--violet-soft)',
          borderRadius: 24,
          padding: '18px 22px',
          marginBottom: 18,
          display: 'flex',
          gap: 18,
          alignItems: 'center',
          flexWrap: 'wrap',
        }}
      >
        <span style={{ fontSize: 30 }}>🪞</span>
        <div style={{ flex: 1, minWidth: 220 }}>
          <div style={{ fontSize: 13.5, fontWeight: 700, letterSpacing: '-.01em' }}>
            这是我目前对你的理解，你可以逐条纠正
          </div>
          <div className="muted" style={{ fontSize: 11.5, marginTop: 3, lineHeight: 1.6 }}>
            每条画像都记录了来源。标着「AI 推断」且未经你确认的，不会参与计划生成。
          </div>
        </div>
        <div style={{ minWidth: 180 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--violet)', marginBottom: 6 }}>
            <span>画像完整度</span>
            <b>{pct}%</b>
          </div>
          <div style={{ height: 8, borderRadius: 999, background: 'rgba(255,255,255,.75)', overflow: 'hidden' }}>
            <div style={{ width: `${pct}%`, height: '100%', background: 'var(--violet)', borderRadius: 999 }} />
          </div>
        </div>
      </div>

      <div className="grid g2" style={{ alignItems: 'start' }}>
        <div className="card card-pad">
          <div className="card-head">
            <h3>对话式背景采集</h3>
            <span className="hint">多轮对话 · 可上传资料</span>
          </div>

          <div className="chat-area">
            {chat.length === 0 ? (
              <div className="bubble-row">
                <div className="av">AI</div>
                <div className="b">
                  在帮你做规划前，我需要先了解几件事：你的专业基础、平时能投入多少时间、想达成什么。
                  <br />
                  你可以直接回答，也可以点下面的按钮上传简历或笔记。
                  <br />
                  <br />
                  <span className="muted">先说说：你目前最拿得出手的技能是什么？</span>
                </div>
              </div>
            ) : (
              chat.map((m, i) => (
                <div className={`bubble-row${m.me ? ' me' : ''}`} key={i}>
                  <div className="av">{m.me ? me.name.slice(0, 1) : 'AI'}</div>
                  <div className="b">{m.text}</div>
                </div>
              ))
            )}
          </div>

          <div className="divider" />

          <div className="ask">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  send()
                }
              }}
              placeholder="补充你的情况…"
            />
            <button onClick={send} disabled={busy} aria-label="发送">
              <Icon name="send" />
            </button>
          </div>

          <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
            <button className="btn btn-sm btn-ghost" onClick={upload}>
              <Icon name="upload" />
              上传简历 / 笔记
            </button>
            <button className="btn btn-sm btn-ghost" onClick={upload}>
              <Icon name="file" />
              上传项目资料
            </button>
          </div>
          <p className="muted" style={{ fontSize: 11, marginTop: 10 }}>
            演示版文件上传只登记文件名与摘要，不做真实文本解析。
          </p>
        </div>

        <div className="stack">
          <div className="card card-pad">
            <div className="card-head">
              <h3>个人画像</h3>
              <button className="btn btn-sm btn-ghost" onClick={() => setEditing(true)}>
                <Icon name="edit" />
                编辑
              </button>
            </div>
            <div className="pcard">
              <div className="pfield">
                <div className="pk">姓名</div>
                <div className="pv">{me.name}</div>
              </div>
              <div className="pfield">
                <div className="pk">学校专业</div>
                <div className="pv">
                  {p.school || '—'} · {p.major || '—'} · {p.grade || '—'}
                </div>
              </div>
              <div className="pfield">
                <div className="pk">已掌握</div>
                <div className="pv">
                  <div className="chips">
                    {p.skills.length ? (
                      p.skills.map((s) => (
                        <span className="chip" key={s}>
                          {s}
                        </span>
                      ))
                    ) : (
                      <span className="muted">暂无</span>
                    )}
                  </div>
                </div>
              </div>
              <div className="pfield">
                <div className="pk">兴趣方向</div>
                <div className="pv">
                  <div className="chips">
                    {p.interests.length ? (
                      p.interests.map((s) => (
                        <span className="chip soft" key={s}>
                          {s}
                        </span>
                      ))
                    ) : (
                      <span className="muted">暂无</span>
                    )}
                  </div>
                </div>
              </div>
              <div className="pfield">
                <div className="pk">时间约束</div>
                <div className="pv">
                  每周可投入约 <b>{p.weekly_hours}</b> 小时
                </div>
              </div>
            </div>
          </div>

          <div className="card card-pad">
            <div className="card-head">
              <h3>画像事实与来源</h3>
              <span className="hint">可追溯 · 可纠正</span>
            </div>
            <div className="stack" style={{ gap: 8 }}>
              {p.facts.length === 0 && <p className="muted">还没有采集到画像信息，先在上面对话里聊聊。</p>}
              {p.facts.map((f) => (
                <div
                  className="fact"
                  style={{
                    flexDirection: 'column',
                    gap: 6,
                    background: f.confirmed ? 'var(--mint-soft)' : 'var(--amber-soft)',
                  }}
                  key={f.id}
                >
                  <div style={{ display: 'flex', gap: 10, width: '100%', alignItems: 'flex-start' }}>
                    <div className="ft">
                      <b style={{ fontSize: 11, color: 'var(--ink-3)', fontWeight: 700, letterSpacing: '.02em' }}>
                        {f.confirmed ? '✅ ' : '⏳ '}
                        {f.key}
                      </b>
                      <div style={{ color: 'var(--ink)', marginTop: 2, lineHeight: 1.6 }}>{f.value}</div>
                    </div>
                    <div className="factions">
                      {f.confirmed ? (
                        <span className="tag ok">已确认</span>
                      ) : (
                        <button className="btn btn-sm btn-primary" onClick={() => confirmFact(f.id)}>
                          确认
                        </button>
                      )}
                      <button className="icon-btn" onClick={() => removeFact(f.id)} aria-label="删除">
                        <Icon name="trash" />
                      </button>
                    </div>
                  </div>
                  <div className="fsrc">
                    来源：{f.source} · 更新于 {fmtDate(f.updated_at)}
                    {!f.confirmed && <> · 未经你确认，暂不参与计划生成</>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {editing && (
        <EditProfile
          profile={p}
          onClose={() => setEditing(false)}
          onSaved={async () => {
            setEditing(false)
            await reload()
            toast('画像已更新')
          }}
        />
      )}
    </div>
  )
}

function EditProfile({
  profile,
  onClose,
  onSaved,
}: {
  profile: Profile
  onClose: () => void
  onSaved: () => void
}) {
  const [school, setSchool] = useState(profile.school)
  const [major, setMajor] = useState(profile.major)
  const [grade, setGrade] = useState(profile.grade)
  const [skills, setSkills] = useState(profile.skills.join('、'))
  const [interests, setInterests] = useState(profile.interests.join('、'))
  const [hours, setHours] = useState(String(profile.weekly_hours))
  const [error, setError] = useState('')

  const split = (v: string) => v.split(/[、,，\s]+/).filter(Boolean)

  const save = async () => {
    const w = parseInt(hours, 10)
    if (!Number.isFinite(w) || w < 1 || w > 60) {
      setError('每周投入需在 1–60 小时之间')
      return
    }
    try {
      await api.updateProfile({
        school,
        major,
        grade,
        skills: split(skills),
        interests: split(interests),
        weekly_hours: w,
      })
      onSaved()
    } catch {
      setError('保存失败，请重试')
    }
  }

  return (
    <Modal
      title="编辑个人画像"
      subtitle="改动会立即影响后续计划生成"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>
            取消
          </button>
          <button className="btn btn-primary" onClick={save}>
            保存
          </button>
        </>
      }
    >
      {error && <div className="auth-error">{error}</div>}
      <div className="form-row">
        <div className="field">
          <label>学校</label>
          <input className="input" value={school} onChange={(e) => setSchool(e.target.value)} />
        </div>
        <div className="field">
          <label>专业</label>
          <input className="input" value={major} onChange={(e) => setMajor(e.target.value)} />
        </div>
      </div>
      <div className="form-row">
        <div className="field">
          <label>年级</label>
          <input className="input" value={grade} onChange={(e) => setGrade(e.target.value)} />
        </div>
        <div className="field">
          <label>每周可投入（小时）</label>
          <input className="input" type="number" value={hours} onChange={(e) => setHours(e.target.value)} />
        </div>
      </div>
      <div className="field">
        <label>
          已掌握技能 <span className="tip">用顿号分隔</span>
        </label>
        <input className="input" value={skills} onChange={(e) => setSkills(e.target.value)} />
      </div>
      <div className="field">
        <label>
          兴趣方向 <span className="tip">用顿号分隔</span>
        </label>
        <input className="input" value={interests} onChange={(e) => setInterests(e.target.value)} />
      </div>
    </Modal>
  )
}

