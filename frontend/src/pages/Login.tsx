import { useEffect, useState } from 'react'
import { api, ApiError, setToken } from '../lib/api'

const SLIDES = [
  {
    tag: '01 / 资料',
    mark: '资料',
    title: '先读你的课程资料，再回答',
    desc: 'PDF、DOCX、PPTX、TXT 统一解析。每个回答都能翻开原文片段核对。',
    preview: ['按问题检索资料片段', '生成回答并校验引用编号'],
  },
  {
    tag: '02 / 练习',
    mark: '练习',
    title: '把“看懂了”变成“真的会做”',
    desc: '围绕资料生成诊断题，再独立核对原文依据。答错自动排进次日复习。',
    preview: ['出题 → 原文审核 → 作答诊断', '独立答对后逐级延长复习间隔'],
  },
  {
    tag: '03 / 反馈',
    mark: '反馈',
    title: '学习证据汇成看得见的进步',
    desc: '学习记录进入今日安排，错题与练习回流成长分析，每周自动形成复盘。',
    preview: ['记录 → 今日任务 → 周期复盘', '规则兜底，DeepSeek 负责语义增强'],
  },
]

export default function Login({ onDone }: { onDone: () => void | Promise<void> }) {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [slide, setSlide] = useState(0)

  useEffect(() => {
    const timer = window.setInterval(() => setSlide((value) => (value + 1) % SLIDES.length), 5200)
    return () => window.clearInterval(timer)
  }, [])

  const submit = async () => {
    if (busy) return
    setError('')
    if (!email.trim() || !password) {
      setError('邮箱和密码都要填')
      return
    }
    if (mode === 'register' && !name.trim()) {
      setError('填一个昵称，界面上会用')
      return
    }
    setBusy(true)
    try {
      const res =
        mode === 'login'
          ? await api.login(email.trim(), password)
          : await api.register(email.trim(), password, name.trim())
      setToken(res.token)
      await onDone()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '网络异常，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  const quickDemo = async () => {
    setMode('login')
    setEmail('demo@evolve.ai')
    setPassword('123456')
    setBusy(true)
    setError('')
    try {
      const res = await api.login('demo@evolve.ai', '123456')
      setToken(res.token)
      await onDone()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '演示账号登录失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth-wrap">
      <div className="auth-split">
        <div className="auth-side">
          <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
            <div className="brand-mark" style={{ width: 44, height: 44, fontSize: 20, borderRadius: 14 }}>
              知
            </div>
            <div className="brand-text">
              <strong style={{ fontSize: 16 }}>知了计划</strong>
              <span>Evolve AI · 全科目学伴</span>
            </div>
          </div>

          <div>
            <h1 style={{ fontSize: 25, lineHeight: 1.35, letterSpacing: '-.035em' }}>
              把课程资料，
              <br />
              变成真正学会的闭环。
            </h1>
            <p className="lead" style={{ marginTop: 10 }}>
              先把资料读明白，再把练习和复习排明白。每一步都有依据，也能看见进步。
            </p>
          </div>

          <div className="auth-carousel" aria-roledescription="carousel" aria-label="核心学习闭环">
            {SLIDES.map((item, index) => (
              <article className={`auth-slide${index === slide ? ' active' : ''}`} key={item.tag} aria-hidden={index !== slide}>
                <div className="auth-slide-top">
                  <span className="auth-slide-tag">{item.tag}</span>
                  <span className="auth-slide-mark" aria-hidden="true">{item.mark}</span>
                </div>
                <h3>{item.title}</h3>
                <p>{item.desc}</p>
                <div className="auth-slide-preview">
                  {item.preview.map((line, lineIndex) => (
                    <div key={line}>
                      <span>{lineIndex + 1}</span>
                      <b>{line}</b>
                    </div>
                  ))}
                </div>
              </article>
            ))}
            <div className="auth-carousel-foot">
              <div className="auth-carousel-dots">
                {SLIDES.map((item, index) => (
                  <button
                    key={item.tag}
                    className={index === slide ? 'active' : ''}
                    aria-label={`查看第 ${index + 1} 个亮点`}
                    onClick={() => setSlide(index)}
                  />
                ))}
              </div>
              <button className="auth-carousel-next" onClick={() => setSlide((slide + 1) % SLIDES.length)}>
                下一个 <span aria-hidden="true">→</span>
              </button>
            </div>
          </div>

          <div className="auth-engine-note"><i />本地规则兜底 · DeepSeek 可选</div>
        </div>

        <div className="auth-form">
          <h2 style={{ fontSize: 22, letterSpacing: '-.03em' }}>{mode === 'login' ? '欢迎回来' : '创建账号'}</h2>
          <p className="muted" style={{ margin: '6px 0 20px', fontSize: 12.5 }}>
            {mode === 'login' ? '登录后继续你的成长路线' : '三十秒填完，马上拿到第一版规划'}
          </p>

          <div className="auth-tabs">
            <button className={mode === 'login' ? 'on' : ''} onClick={() => setMode('login')}>
              登录
            </button>
            <button className={mode === 'register' ? 'on' : ''} onClick={() => setMode('register')}>
              注册
            </button>
          </div>

          {error && <div className="auth-error">{error}</div>}

          {mode === 'register' && (
            <div className="field">
              <label>昵称</label>
              <input
                className="input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="你的名字或昵称"
                maxLength={30}
              />
            </div>
          )}

          <div className="field">
            <label>邮箱</label>
            <input
              className="input"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              autoComplete="username"
            />
          </div>

          <div className="field">
            <label>密码</label>
            <input
              className="input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && submit()}
              placeholder={mode === 'register' ? '至少 6 位' : '请输入密码'}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            />
          </div>

          <button
            className="btn btn-primary"
            style={{ width: '100%', justifyContent: 'center', padding: 12 }}
            onClick={submit}
            disabled={busy}
          >
            {busy ? '处理中…' : mode === 'login' ? '登录' : '注册并开始'}
          </button>

          <button
            className="btn btn-ghost"
            style={{ width: '100%', justifyContent: 'center', padding: 11, marginTop: 9 }}
            onClick={quickDemo}
            disabled={busy}
          >
            使用演示账号（小林）
          </button>

          <p className="auth-hint">
            演示账号 <code>demo@evolve.ai</code> / <code>123456</code>
          </p>
        </div>
      </div>
    </div>
  )
}
