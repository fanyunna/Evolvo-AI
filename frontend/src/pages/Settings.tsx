import { useEffect, useRef, useState } from 'react'
import type { PageProps } from '../App'
import { toast } from '../components/ui'
import { api, setToken } from '../lib/api'
import { getTheme, setTheme, type Theme } from '../lib/theme'
import type { AiStatus, DoctorResult } from '../lib/types'

export default function SettingsPage({ me, reload }: PageProps) {
  const [ai, setAi] = useState<AiStatus | null>(null)
  useEffect(() => {
    api.aiStatus().then(setAi).catch(() => setAi(null))
  }, [])
  // 未编辑的字段直接取最新档案，导入后即使页面未重新挂载也能同步。
  const [draft, setDraft] = useState<Partial<Record<'school' | 'major' | 'grade' | 'hours', string>>>({})
  const school = draft.school ?? me.profile.school
  const major = draft.major ?? me.profile.major
  const grade = draft.grade ?? me.profile.grade
  const hours = draft.hours ?? String(me.profile.weekly_hours)
  const [refreshFailed, setRefreshFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [theme, setThemeState] = useState<Theme>(getTheme())
  const fileRef = useRef<HTMLInputElement>(null)
  const [doctor, setDoctor] = useState<DoctorResult | null>(null)
  const [doctorBusy, setDoctorBusy] = useState(false)

  const runDoctor = async () => {
    setDoctorBusy(true)
    try {
      const res = await api.doctor()
      setDoctor(res)
    } catch {
      toast('自检失败，请确认后端服务正常运行')
    } finally {
      setDoctorBusy(false)
    }
  }

  const changeTheme = (t: Theme) => {
    setTheme(t)
    setThemeState(t)
  }

  const exportData = async () => {
    try {
      const data = await api.backup()
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `evolve-backup-${new Date().toISOString().slice(0, 10)}.json`
      a.click()
      URL.revokeObjectURL(url)
      toast('备份已下载，请妥善保存')
    } catch {
      toast('导出失败，请重试')
    }
  }

  const importData = async (file: File) => {
    if (!window.confirm('导入会合并备份里的数据（重复的自动跳过），确定继续吗？')) return
    setBusy(true)
    try {
      const text = await file.text()
      const parsed = JSON.parse(text)
      const res = await api.restore(parsed)
      const n = res.imported
      setDraft({})
      try {
        await reload()
        setRefreshFailed(false)
      } catch {
        setRefreshFailed(true)
        toast('备份已导入，读取新档案失败。请刷新页面后再编辑')
        return
      }
      const counts = [`目标 ${n.goals}`, `作业 ${n.homeworks}`, `考试 ${n.exams}`, `日志 ${n.logs}`]
      if (n.updated) counts.push(`更新 ${n.updated}`)
      if (n.conflicts) counts.push(`保留本地修改 ${n.conflicts}`)
      toast(`导入完成 · ${counts.join(' · ')}`)
    } catch (e) {
      toast(e instanceof Error ? `导入失败：${e.message}` : '导入失败，请确认文件格式')
    } finally {
      setBusy(false)
    }
  }

  const save = async () => {
    const w = Number(hours)
    if (!Number.isInteger(w) || w < 1 || w > 60) {
      toast('每周投入需在 1–60 小时之间')
      return
    }
    setBusy(true)
    try {
      const changes = {
        ...(school !== me.profile.school && { school }),
        ...(major !== me.profile.major && { major }),
        ...(grade !== me.profile.grade && { grade }),
        ...(w !== me.profile.weekly_hours && { weekly_hours: w }),
      }
      if (Object.keys(changes).length) await api.updateProfile(changes)
      try {
        await reload()
      } catch {
        setRefreshFailed(true)
        toast('读取最新档案失败，请刷新页面后再编辑')
        return
      }
      setDraft({})
      toast('已保存')
    } catch {
      toast('保存失败')
    } finally {
      setBusy(false)
    }
  }

  const logout = () => {
    setToken(null)
    window.location.reload()
  }

  return (
    <div className="wrap" style={{ maxWidth: 720 }}>
      <div className="page-head">
        <div>
          <h1>设置</h1>
          <div className="sub">账号 {me.email}</div>
        </div>
      </div>

      <div className="stack">
        <div className="card card-pad">
          <div className="card-head">
            <h3>个人档案</h3>
            <span className="hint">影响计划生成</span>
          </div>
          <div className="form-row">
            <div className="field">
              <label>学校</label>
              <input className="input" disabled={busy} value={school} onChange={(e) => setDraft({ ...draft, school: e.target.value })} />
            </div>
            <div className="field">
              <label>专业</label>
              <input className="input" disabled={busy} value={major} onChange={(e) => setDraft({ ...draft, major: e.target.value })} />
            </div>
          </div>
          <div className="form-row">
            <div className="field">
              <label>年级</label>
              <input className="input" disabled={busy} value={grade} onChange={(e) => setDraft({ ...draft, grade: e.target.value })} />
            </div>
            <div className="field">
              <label>每周可投入（小时）</label>
              <input className="input" type="number" disabled={busy} value={hours} onChange={(e) => setDraft({ ...draft, hours: e.target.value })} />
            </div>
          </div>
          {refreshFailed && <p role="alert">读取最新档案失败，请刷新页面后再保存档案。</p>}
          <button className="btn btn-primary" onClick={save} disabled={busy || refreshFailed}>
            {busy ? '保存中…' : '保存'}
          </button>
        </div>

        <div className="card card-pad">
          <div className="card-head">
            <h3>接口与数据</h3>
          </div>
          <div style={{ display: 'flex', gap: 9, flexWrap: 'wrap' }}>
            <a className="btn btn-ghost" href="/docs" target="_blank" rel="noreferrer">
              打开接口文档（Swagger）
            </a>
            <button
              className="btn btn-ghost"
              style={{ color: 'var(--coral)', borderColor: '#F6D9D2' }}
              onClick={logout}
            >
              退出登录
            </button>
          </div>
          <p className="muted" style={{ marginTop: 12, lineHeight: 1.8, fontSize: 12 }}>
            数据存在服务端 SQLite 数据库（<code style={{ fontFamily: 'var(--mono)' }}>backend/evolve.db</code>），
            换浏览器登录同一账号仍可看到。想恢复演示数据，重新执行
            <code style={{ fontFamily: 'var(--mono)' }}> python -m backend.app.seed </code>
            即可。
          </p>
        </div>

        <div className="card card-pad">
          <div className="card-head">
            <h3>外观</h3>
            <span className="tag plain">本地保存</span>
          </div>
          <p className="muted" style={{ fontSize: 12, marginBottom: 12 }}>选择你喜欢的界面风格，设置会保存在本机。</p>
          <div className="theme-switch">
            <button className={theme === 'light' ? 'active' : ''} onClick={() => changeTheme('light')}>
              浅色模式
            </button>
            <button className={theme === 'dark' ? 'active' : ''} onClick={() => changeTheme('dark')}>
              深色模式
            </button>
          </div>
        </div>

        <div className="card card-pad">
          <div className="card-head">
            <h3>数据备份与恢复</h3>
            <span className="tag plain">JSON</span>
          </div>
          <p className="muted" style={{ lineHeight: 1.8, fontSize: 12, marginBottom: 12 }}>
            导出当前账号的学习数据（目标、课程文件、作业、考试、练习记录、词书与掌握进度），换机器或重装后导入即可恢复。
            导入时会合并记录，保留已有学习进度。旧版备份可能缺少唯一编号，请核对同名条目。
          </p>
          <div style={{ display: 'flex', gap: 9, flexWrap: 'wrap' }}>
            <button className="btn btn-ghost" onClick={exportData}>导出备份</button>
            <button className="btn btn-ghost" disabled={busy} onClick={() => fileRef.current?.click()}>导入备份</button>
            <input
              ref={fileRef} type="file" accept="application/json,.json" style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) importData(f)
                e.target.value = ''
              }}
            />
          </div>
        </div>

        <div className="card card-pad">
          <div className="card-head">
            <h3>AI 引擎</h3>
            <span className={`tag ${ai?.configured ? 'ok' : 'plain'}`}>
              {ai?.configured ? '实时模式' : '演示模式'}
            </span>
          </div>
          <p className="muted" style={{ lineHeight: 1.85, fontSize: 12 }}>
            当前引擎：
            <b style={{ color: 'var(--text)' }}>{ai?.configured ? 'DeepSeek 大模型' : '本地规则引擎'}</b>
            {ai?.model ? `（${ai.model}）` : ''}。
            {ai?.configured
              ? '目标分析、路线生成、成果评价与 AI 助手均由大模型驱动，调用失败时自动降级到规则引擎。'
              : '当前使用本地规则引擎：目标分析、路线与评价可离线运行；课程资料问答、诊断出题和图片识题需要先配置 API Key。'}
          </p>
          {!ai?.configured && (
            <p className="muted" style={{ lineHeight: 1.85, fontSize: 12, marginTop: 8 }}>
              想接入真实大模型：在 <code style={{ fontFamily: 'var(--mono)' }}>platform.deepseek.com</code> 注册并创建 API Key，
              在 <code style={{ fontFamily: 'var(--mono)' }}>backend/.env</code> 中写入
              <code style={{ fontFamily: 'var(--mono)' }}> DEEPSEEK_API_KEY=你的密钥 </code>，
              模型名推荐 <code style={{ fontFamily: 'var(--mono)' }}>deepseek-flash</code>
              并重启服务即可，无需改代码。密钥只留在服务端，不会下发到浏览器。
            </p>
          )}
        </div>

        <div className="card card-pad">
          <div className="card-head">
            <h3>系统自检</h3>
            {doctor && (
              <span className={`tag ${doctor.summary.healthy ? 'ok' : 'danger'}`}>
                {doctor.summary.healthy ? '环境正常' : `${doctor.summary.failed} 项异常`}
              </span>
            )}
          </div>
          <p className="muted" style={{ lineHeight: 1.85, fontSize: 12, marginBottom: 10 }}>
            换电脑或答辩前点一下，检查数据库、数据表、AI 引擎与文件解析依赖是否正常。密钥不会出现在结果里。
          </p>
          <button className="btn btn-primary btn-sm" onClick={runDoctor} disabled={doctorBusy}>
            {doctorBusy ? '正在检查…' : '开始自检'}
          </button>
          {doctor && (
            <div className="doctor-list">
              {doctor.checks.map((check) => (
                <div className={`doctor-row ${check.status}`} key={check.name}>
                  <span className="doctor-dot" />
                  <b>{check.name}</b>
                  <span className="doctor-detail">{check.detail}</span>
                  <span className="doctor-status">
                    {check.status === 'ok' ? '通过' : check.status === 'warn' ? '提示' : '失败'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card card-pad" style={{ background: 'var(--bg-2)', borderColor: 'transparent' }}>
          <div className="card-head">
            <h3>关于当前版本</h3>
            <span className="tag plain">v2</span>
          </div>
          <p className="muted" style={{ lineHeight: 1.85 }}>
            这是《软件项目管理》课程项目：前端 React + TypeScript + Vite，后端 FastAPI + SQLAlchemy + SQLite，
            前后端通过 REST 接口通信，鉴权使用 JWT。
            <br />
            AI 引擎在 <code style={{ fontFamily: 'var(--mono)' }}>ai_engine.py</code>，
            规则引擎保证确定性输出，配置 Key 后自动切换为 DeepSeek 大模型，两者接口签名一致。
          </p>
        </div>
      </div>
    </div>
  )
}

