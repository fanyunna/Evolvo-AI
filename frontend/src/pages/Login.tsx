import { useState } from 'react'
import { api, ApiError, setToken } from '../lib/api'

const FEATS = [
  {
    emo: '🧠',
    bg: 'var(--violet-soft)',
    t: '先了解你，再给建议',
    s: '对话 + 资料上传采集画像，每条都标来源，AI 猜的你不确认就不算数。',
  },
  {
    emo: '🗺️',
    bg: 'var(--blue-soft)',
    t: '把大目标拆成能验收的小任务',
    s: '四个阶段、每项任务都写清完成标准，不是一个空泛的待办清单。',
  },
  {
    emo: '🏆',
    bg: 'var(--mint-soft)',
    t: '按成果给反馈，按进度微调',
    s: '提交成果逐条比对标准；计划可以重排，但已完成的进度不会消失。',
  },
]

export default function Login({ onDone }: { onDone: () => void | Promise<void> }) {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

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
              E
            </div>
            <div className="brand-text">
              <strong style={{ fontSize: 16 }}>Evolve AI</strong>
              <span>大学生 AI 个人成长助手</span>
            </div>
          </div>

          <div>
            <h1 style={{ fontSize: 25, lineHeight: 1.35, letterSpacing: '-.035em' }}>
              别再做没反馈的
              <br />
              努力 🎈
            </h1>
            <p className="lead" style={{ marginTop: 10 }}>
              你说一个目标，它帮你算可行性、拆阶段、盯进度、评成果——每一步都留下可检查的记录。
            </p>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            {FEATS.map((f) => (
              <div className="feat" key={f.t}>
                <div className="ic" style={{ background: f.bg }}>
                  {f.emo}
                </div>
                <div>
                  <div className="ft-t">{f.t}</div>
                  <div className="ft-s">{f.s}</div>
                </div>
              </div>
            ))}
          </div>

          <div
            style={{
              marginTop: 'auto',
              display: 'inline-flex',
              alignSelf: 'flex-start',
              gap: 7,
              alignItems: 'center',
              fontSize: 11,
              color: '#9A6410',
              background: 'var(--amber-soft)',
              padding: '7px 13px',
              borderRadius: 999,
            }}
          >
            ✨ 课程项目演示版 · AI 由规则引擎模拟
          </div>
        </div>

        <div className="auth-form">
          <h2 style={{ fontSize: 20, letterSpacing: '-.03em' }}>{mode === 'login' ? '欢迎回来 👋' : '创建账号 🚀'}</h2>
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
            🎮 用演示账号进入（小林）
          </button>

          <p className="auth-hint">
            演示账号 <code>demo@evolve.ai</code> / <code>123456</code>
          </p>
        </div>
      </div>
    </div>
  )
}
