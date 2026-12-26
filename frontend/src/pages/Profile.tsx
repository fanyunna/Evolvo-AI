import { PreferencesPanel } from './RevisionPanels'
import { useEffect, useState } from 'react'
import type { PageProps } from '../App'
import Icon from '../components/Icon'
import { Modal, Skeleton, fmtDate, toast } from '../components/ui'
import { api } from '../lib/api'
import { fileToBase64, formatFileSize, MAX_UPLOAD_BYTES } from '../lib/files'
import type { Profile, ProfileDocument } from '../lib/types'
import './profile-docs.css'

const ALLOWED_EXTENSIONS = ['.pdf', '.docx', '.pptx', '.txt', '.md', '.markdown', '.csv']
const ALLOWED_ACCEPT = ALLOWED_EXTENSIONS.join(',')
const CATEGORY_LABEL: Record<'resume_note' | 'project', string> = {
  resume_note: '简历/笔记',
  project: '项目资料',
}

const extensionOf = (name: string) => {
  const index = name.lastIndexOf('.')
  return index >= 0 ? name.slice(index).toLowerCase() : ''
}

const engineLabel = (engine: string) =>
  engine === 'deepseek' ? 'DeepSeek 大模型' : engine === 'rule-based' ? '本地规则' : engine

export default function ProfilePage({ me, reload }: PageProps) {
  const [chat, setChat] = useState<{ me: boolean; text: string }[]>([])
  const [input, setInput] = useState('')
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [docs, setDocs] = useState<ProfileDocument[]>([])
  const [docsLoading, setDocsLoading] = useState(true)
  const [docsError, setDocsError] = useState('')
  const [uploading, setUploading] = useState('')
  const [reanalyzingId, setReanalyzingId] = useState<number | null>(null)
  const [reanalyzingAll, setReanalyzingAll] = useState(false)
  const [removingId, setRemovingId] = useState<number | null>(null)
  const [expanded, setExpanded] = useState<Record<number, boolean>>({})
  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null)
  const p = me.profile
  const confirmed = p.facts.filter((f) => f.confirmed).length
  const pct = Math.round((confirmed / Math.max(1, p.facts.length)) * 100)
  const anyBusy =
    docsLoading || uploading !== '' || reanalyzingAll || reanalyzingId !== null || removingId !== null

  const loadDocs = async () => {
    try {
      const list = await api.profileDocuments()
      setDocs(list)
      setDocsError('')
    } catch (error) {
      setDocsError(error instanceof Error ? error.message : '资料列表加载失败')
    } finally {
      setDocsLoading(false)
    }
  }

  useEffect(() => {
    void loadDocs()
    // 只用于首屏展示「当前是否接入大模型」的诚实提示；失败时仍按未确认状态文案展示
    let active = true
    api
      .aiStatus()
      .then((status) => {
        if (active) setAiConfigured(!!status.configured)
      })
      .catch(() => {
        if (active) setAiConfigured(null)
      })
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const refreshAfterChange = async () => {
    await Promise.allSettled([reload(), loadDocs()])
  }

  const toggleExpanded = (id: number) => setExpanded((prev) => ({ ...prev, [id]: !prev[id] }))

  const uploadFiles = async (category: 'resume_note' | 'project', picked: File[]) => {
    if (anyBusy || picked.length === 0) return
    const categoryLabel = CATEGORY_LABEL[category]
    const accepted: File[] = []
    const invalid: { name: string; reason: string }[] = []
    for (const file of picked) {
      const extension = extensionOf(file.name)
      if (!ALLOWED_EXTENSIONS.includes(extension)) {
        invalid.push({ name: file.name, reason: `不支持的格式（${extension || '无扩展名'}）` })
      } else if (file.size === 0) {
        invalid.push({ name: file.name, reason: '文件为空' })
      } else if (file.size > MAX_UPLOAD_BYTES) {
        invalid.push({ name: file.name, reason: `超过 20 MB（${formatFileSize(file.size)}）` })
      } else {
        accepted.push(file)
      }
    }
    if (invalid.length) {
      setChat((prev) => [
        ...prev,
        ...invalid.map((item) => ({
          me: false,
          text: `「${item.name}」无法上传：${item.reason}。仅支持 PDF / DOCX / PPTX / TXT / MD / CSV，单个文件不超过 20 MB。`,
        })),
      ])
      toast(`有 ${invalid.length} 个文件未通过校验，请查看对话区说明`)
    }
    if (accepted.length === 0) return

    let ok = 0
    let failed = 0
    for (let index = 0; index < accepted.length; index += 1) {
      const file = accepted[index]
      setUploading(`正在读取并分析 ${index + 1}/${accepted.length}…`)
      setChat((prev) => [...prev, { me: true, text: `上传了文件：${file.name}（${categoryLabel}）` }])
      try {
        const data = await fileToBase64(file)
        const doc = await api.uploadProfileDocument(file.name, data, category)
        ok += 1
        const degraded = doc.engine !== 'deepseek' && /降级/.test(doc.note)
        let reply = `已读取「${doc.filename}」共 ${doc.text_chars} 字，提取出 ${doc.facts.length} 条待确认事实（${engineLabel(doc.engine)}）。`
        if (doc.engine === 'deepseek') {
          reply += '事实已标为待确认，确认后才会参与计划生成；请核对模型归纳是否与原文一致。'
        } else if (degraded) {
          reply += '大模型调用失败，已自动降级为本地规则从原文提取；当前事实未经语义分析，稍后点「重新分析」可重试。'
        } else {
          reply += '未配置大模型时只按原文抽取明确写出的字段；配置 DEEPSEEK_API_KEY 后，点「重新分析」即可用大模型重新分析。'
        }
        if (doc.facts.length === 0) {
          reply += '这条资料暂未提取到可确认的画像事实，原文已保存，可在右侧查看正文预览。'
        }
        setChat((prev) => [...prev, { me: false, text: reply }])
        setDocs((prev) => [doc, ...prev.filter((item) => item.id !== doc.id)])
        setAiConfigured(doc.engine === 'deepseek' ? true : aiConfigured)
        await refreshAfterChange()
      } catch (error) {
        failed += 1
        const reason = error instanceof Error ? error.message : '上传失败，请稍后重试'
        setChat((prev) => [...prev, { me: false, text: `「${file.name}」上传失败：${reason}` }])
      }
    }
    setUploading('')
    if (ok > 0 && failed > 0) toast(`已导入 ${ok} 份资料，${failed} 份失败，失败原因见对话区`)
    else if (ok > 0) toast(`已导入 ${ok} 份资料，事实待确认`)
    else if (failed > 0) toast('上传失败，请查看对话区中的原因')
  }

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

  const confirmFact = async (id: number) => {
    try {
      await api.patchFact(id, { confirmed: true })
      await refreshAfterChange()
      toast('已确认')
    } catch {
      toast('确认失败，请重试')
    }
  }

  const removeFact = async (id: number) => {
    try {
      await api.deleteFact(id)
      await refreshAfterChange()
      toast('已删除该条画像')
    } catch {
      toast('删除失败，请重试')
    }
  }

  const reanalyzeDoc = async (doc: ProfileDocument) => {
    if (anyBusy) return
    setReanalyzingId(doc.id)
    try {
      const updated = await api.reanalyzeProfileDocument(doc.id)
      setDocs((prev) => prev.map((item) => (item.id === updated.id ? updated : item)))
      await refreshAfterChange()
      if (updated.engine === 'deepseek') {
        toast(`已用 DeepSeek 大模型重新分析「${updated.filename}」，生成 ${updated.facts.length} 条待确认事实`)
      } else if (/降级/.test(updated.note)) {
        toast(`大模型分析失败，已降级为本地规则重新分析「${updated.filename}」，稍后可重试`)
      } else {
        toast(`已用本地规则重新分析「${updated.filename}」（未接入大模型，配置 DEEPSEEK_API_KEY 后再试）`)
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : '重新分析失败，请稍后重试')
    } finally {
      setReanalyzingId(null)
    }
  }

  const removeDoc = async (doc: ProfileDocument) => {
    if (anyBusy) return
    const factInfo = doc.facts.length
      ? `将同时移除该资料提取的 ${doc.facts.length} 条画像事实（包括已确认的），移除后不可恢复。`
      : '该资料目前没有关联的画像事实。'
    if (!window.confirm(`确定删除「${doc.filename}」？\n${factInfo}`)) return
    setRemovingId(doc.id)
    try {
      const result = await api.deleteProfileDocument(doc.id)
      setDocs((prev) => prev.filter((item) => item.id !== doc.id))
      await refreshAfterChange()
      toast(
        result.removed_facts
          ? `已删除「${doc.filename}」，同时移除 ${result.removed_facts} 条画像事实`
          : `已删除「${doc.filename}」`,
      )
    } catch (error) {
      toast(error instanceof Error ? error.message : '删除失败，请稍后重试')
    } finally {
      setRemovingId(null)
    }
  }

  const reextract = async () => {
    if (anyBusy) return
    if (docs.length === 0) {
      toast('还没有已导入的资料，请先点下方「上传简历 / 笔记」或「上传项目资料」选择本地文件')
      return
    }
    setReanalyzingAll(true)
    try {
      const result = await api.reanalyzeProfileDocuments()
      setDocs(result.documents)
      await refreshAfterChange()
      const llmCount = result.documents.filter((doc) => doc.engine === 'deepseek').length
      const ruleCount = result.documents.length - llmCount
      const degradedCount = result.documents.filter(
        (doc) => doc.engine !== 'deepseek' && /降级/.test(doc.note),
      ).length
      if (result.analyzed === 0) {
        toast('还没有可重新分析的资料，请先上传本地文件')
      } else if (ruleCount === 0) {
        toast(`已用 DeepSeek 大模型重新分析 ${result.analyzed} 份资料，生成待确认事实`)
      } else if (llmCount === 0) {
        toast(
          degradedCount > 0
            ? `大模型分析失败，已降级为本地规则重新分析 ${result.analyzed} 份资料，稍后可重试`
            : `已用本地规则重新分析 ${result.analyzed} 份资料（未接入大模型，配置 DEEPSEEK_API_KEY 后再试）`,
        )
      } else {
        toast(
          `已重新分析 ${result.analyzed} 份资料：${llmCount} 份大模型，${ruleCount} 份本地规则${
            degradedCount > 0 ? `（含 ${degradedCount} 份降级）` : ''
          }`,
        )
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : '重新分析失败，请稍后重试')
    } finally {
      setReanalyzingAll(false)
    }
  }

  return (
    <div className="wrap">
      <div className="page-head">
        <div>
          <h1>资料与画像</h1>
          <div className="sub">
            导入简历、笔记和项目资料，提取可追溯的画像事实 · {confirmed}/{p.facts.length} 条已确认
          </div>
        </div>
        <button className="btn btn-ghost" onClick={reextract} disabled={anyBusy} aria-busy={reanalyzingAll}>
          <Icon name="refresh" />
          {reanalyzingAll ? '正在重新分析…' : 'AI 重新提取'}
        </button>
      </div>

      <details className="preference-fold">
        <summary>学习偏好设置（可选）</summary>
        <PreferencesPanel />
      </details>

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
        <span className="mirror-mark" aria-hidden="true">AI</span>
        <div style={{ flex: 1, minWidth: 220 }}>
          <div style={{ fontSize: 13.5, fontWeight: 700, letterSpacing: '-.01em' }}>
            这是我目前对你的理解，你可以逐条纠正
          </div>
          <div className="muted" style={{ fontSize: 11.5, marginTop: 3, lineHeight: 1.6 }}>
            每条画像都记录了来源（对话采集、本地资料解析或 AI 推断）。未经你确认的，不会参与计划生成。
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
            <span className="hint">多轮对话 · 可上传本地资料</span>
          </div>

          <div className="chat-area pdocs-chat">
            {chat.length === 0 ? (
              <div className="bubble-row">
                <div className="av">AI</div>
                <div className="b">
                  在帮你做规划前，我需要先了解几件事：你的专业基础、平时能投入多少时间、想达成什么。
                  <br />
                  你可以直接回答，也可以点下面的按钮从本地选择简历或笔记导入。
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

          <div className="pdocs-upload-row">
            <label
              className={`btn btn-sm btn-ghost pdocs-upload${anyBusy ? ' disabled' : ''}`}
              aria-disabled={anyBusy}
              title="从本地选择简历或笔记（可多选）"
            >
              <Icon name="upload" />
              上传简历 / 笔记
              <input
                className="pdocs-file-input"
                type="file"
                multiple
                accept={ALLOWED_ACCEPT}
                disabled={anyBusy}
                onChange={async (e) => {
                  const files = Array.from(e.target.files ?? [])
                  e.target.value = ''
                  await uploadFiles('resume_note', files)
                }}
              />
            </label>
            <label
              className={`btn btn-sm btn-ghost pdocs-upload${anyBusy ? ' disabled' : ''}`}
              aria-disabled={anyBusy}
              title="从本地选择项目资料（可多选）"
            >
              <Icon name="file" />
              上传项目资料
              <input
                className="pdocs-file-input"
                type="file"
                multiple
                accept={ALLOWED_ACCEPT}
                disabled={anyBusy}
                onChange={async (e) => {
                  const files = Array.from(e.target.files ?? [])
                  e.target.value = ''
                  await uploadFiles('project', files)
                }}
              />
            </label>
            {uploading !== '' && (
              <span className="pdocs-progress" role="status">
                {uploading}
              </span>
            )}
          </div>
          <p className="pdocs-help">
            支持从本地导入 PDF / DOCX / PPTX / TXT / MD / CSV，单个文件不超过 20 MB，正文上限约 30 万字；扫描版 PDF
            无法读取文字，请先做文字识别。
            {aiConfigured === true
              ? '当前已配置 DeepSeek 大模型：上传或重新分析时会自动调用大模型，失败时自动降级为本地规则。'
              : aiConfigured === false
                ? '当前未配置大模型（DEEPSEEK_API_KEY）：上传时用本地规则从原文提取；配置 Key 后点「重新分析」即可用 DeepSeek 分析。'
                : '配置 DEEPSEEK_API_KEY 后会自动使用 DeepSeek 大模型分析；未配置时使用本地规则从原文提取。'}
            提取出的画像事实均为待确认，确认后才参与计划生成。
          </p>
        </div>

        <div className="stack">
          <div className="card card-pad pdocs-card">
            <div className="card-head">
              <h3>已导入资料</h3>
              <span className="hint">
                {docs.length > 0 ? `${docs.length} 份 · 正文与事实已保存` : '本地文件 · 真实解析'}
              </span>
            </div>

            {docsLoading ? (
              <div className="pdocs-skeletons" role="status" aria-label="正在加载已导入资料">
                <Skeleton lines={4} />
                <Skeleton lines={3} />
              </div>
            ) : docsError ? (
              <div className="pdocs-error" role="alert">
                <span>资料列表加载失败：{docsError}</span>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => void loadDocs()}>
                  重试
                </button>
              </div>
            ) : docs.length === 0 ? (
              <div className="pdocs-empty">
                <div className="pdocs-empty-icon">
                  <Icon name="file" />
                </div>
                <div className="pdocs-empty-title">还没有导入资料</div>
                <p className="muted">
                  点击「上传简历 / 笔记」或「上传项目资料」，从本地选择文件（单个 ≤20 MB）。导入后会真实读取正文并提取待确认的画像事实。
                </p>
              </div>
            ) : (
              <div className="pdocs-list">
                {docs.map((doc) => {
                  const pending = doc.facts.filter((fact) => !fact.confirmed).length
                  const confirmedInDoc = doc.facts.length - pending
                  const isExpanded = !!expanded[doc.id]
                  const statusTag =
                    doc.facts.length === 0
                      ? { className: 'plain', text: '未提取到事实' }
                      : pending === 0
                        ? { className: 'ok', text: '已全部确认' }
                        : confirmedInDoc > 0
                          ? { className: 'warn', text: `${confirmedInDoc} 已确认 · ${pending} 待确认` }
                          : { className: 'warn', text: `${pending} 条待确认` }
                  return (
                    <article className={`pdocs-item${isExpanded ? ' open' : ''}`} key={doc.id}>
                      <div className="pdocs-file-name">
                        <Icon name="file" />
                        <span title={doc.filename}>{doc.filename}</span>
                      </div>
                      <div className="pdocs-meta">
                        <span className={`tag ${doc.category === 'project' ? 'primary' : 'plain'}`}>
                          {doc.category_label}
                        </span>
                        <span className={`tag ${doc.engine === 'deepseek' ? 'primary' : 'plain'}`}>
                          {engineLabel(doc.engine)}
                        </span>
                        <span className="pdocs-dim">
                          {formatFileSize(doc.size)} · {doc.text_chars} 字
                        </span>
                      </div>
                      {doc.summary && <p className="pdocs-summary">{doc.summary}</p>}
                      <div className="pdocs-stats">
                        <span className="pdocs-facts-count">
                          提取事实 <b>{doc.facts.length}</b> 条
                        </span>
                        <span className={`tag ${statusTag.className}`}>{statusTag.text}</span>
                        <span className="pdocs-dim">导入于 {fmtDate(doc.created_at ? doc.created_at.slice(0, 10) : null)}</span>
                      </div>
                      {doc.note && <div className="pdocs-note">{doc.note}</div>}
                      <div className="pdocs-preview-wrap">
                        <button
                          type="button"
                          className="pdocs-toggle"
                          onClick={() => toggleExpanded(doc.id)}
                          aria-expanded={isExpanded}
                        >
                          {isExpanded ? '收起正文预览' : '展开正文预览'}
                        </button>
                        {isExpanded && (
                          <pre className="pdocs-preview">{doc.text_preview}{doc.text_chars > doc.text_preview.length ? '\n…' : ''}</pre>
                        )}
                      </div>
                      <div className="pdocs-actions">
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          disabled={anyBusy}
                          onClick={() => reanalyzeDoc(doc)}
                        >
                          <Icon name="refresh" />
                          {reanalyzingId === doc.id ? '分析中…' : '重新分析'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost pdocs-danger"
                          disabled={anyBusy}
                          onClick={() => removeDoc(doc)}
                        >
                          <Icon name="trash" />
                          {removingId === doc.id ? '删除中…' : '删除'}
                        </button>
                      </div>
                    </article>
                  )
                })}
              </div>
            )}
          </div>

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
              {p.facts.length === 0 && (
                <p className="muted">还没有采集到画像信息，可以先在上面对话，或从本地导入简历 / 笔记后确认提取出的事实。</p>
              )}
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
                        <span className={`fact-dot${f.confirmed ? ' ok' : ' pending'}`} aria-hidden="true" />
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
            try {
              await reload()
              toast('画像已更新')
            } catch {
              toast('画像已保存，读取最新内容失败，请刷新页面')
            }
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
  const [saving, setSaving] = useState(false)
  const [initial] = useState(profile)

  const split = (v: string) => v.split(/[、,，\n]+/).map(item => item.trim()).filter(Boolean)

  const save = async () => {
    if (saving) return
    const w = Number(hours)
    if (!Number.isInteger(w) || w < 1 || w > 60) {
      setError('每周投入需为 1–60 之间的整数')
      return
    }
    setSaving(true)
    try {
      const changes = {
        ...(school !== initial.school && { school }),
        ...(major !== initial.major && { major }),
        ...(grade !== initial.grade && { grade }),
        ...(skills !== initial.skills.join('、') && { skills: split(skills) }),
        ...(interests !== initial.interests.join('、') && { interests: split(interests) }),
        ...(w !== initial.weekly_hours && { weekly_hours: w }),
      }
      if (Object.keys(changes).length) await api.updateProfile(changes)
      onSaved()
    } catch {
      setSaving(false)
      setError('保存失败，请重试')
    }
  }

  return (
    <Modal
      title="编辑个人画像"
      subtitle="改动会立即影响后续计划生成"
      onClose={() => { if (!saving) onClose() }}
      footer={
        <>
          <button className="btn btn-ghost" disabled={saving} onClick={onClose}>
            取消
          </button>
          <button className="btn btn-primary" disabled={saving} onClick={save}>
            保存
          </button>
        </>
      }
    >
      {error && <div className="auth-error">{error}</div>}
      <div className="form-row">
        <div className="field">
          <label>学校</label>
          <input disabled={saving} className="input" value={school} onChange={(e) => setSchool(e.target.value)} />
        </div>
        <div className="field">
          <label>专业</label>
          <input disabled={saving} className="input" value={major} onChange={(e) => setMajor(e.target.value)} />
        </div>
      </div>
      <div className="form-row">
        <div className="field">
          <label>年级</label>
          <input disabled={saving} className="input" value={grade} onChange={(e) => setGrade(e.target.value)} />
        </div>
        <div className="field">
          <label>每周可投入（小时）</label>
          <input disabled={saving} className="input" type="number" value={hours} onChange={(e) => setHours(e.target.value)} />
        </div>
      </div>
      <div className="field">
        <label>
          已掌握技能 <span className="tip">用顿号分隔</span>
        </label>
        <input disabled={saving} className="input" value={skills} onChange={(e) => setSkills(e.target.value)} />
      </div>
      <div className="field">
        <label>
          兴趣方向 <span className="tip">用顿号分隔</span>
        </label>
        <input disabled={saving} className="input" value={interests} onChange={(e) => setInterests(e.target.value)} />
      </div>
    </Modal>
  )
}
