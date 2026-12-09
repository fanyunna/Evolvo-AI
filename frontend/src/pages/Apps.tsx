import { useMemo, useState } from 'react'
import type { PageProps } from '../App'
import { toast } from '../components/ui'

interface AppLink {
  name: string
  emoji: string
  url: string
  desc: string
  color: string
}

interface Group {
  key: string
  title: string
  emoji: string
  hint: string
  apps: AppLink[]
}

const GROUPS: Group[] = [
  {
    key: 'course',
    title: '课程学习',
    emoji: '🎓',
    hint: '上网课、看录播、刷公开课',
    apps: [
      { name: '学习通', emoji: '📚', url: 'https://www.chaoxing.com/', desc: '超星学习通 · 课程与作业', color: '#38A3F1' },
      { name: '智慧树', emoji: '🌳', url: 'https://www.zhihuishu.com/', desc: '共享课 · 同步课堂', color: '#1FC08A' },
      { name: '中国大学 MOOC', emoji: '🎓', url: 'https://www.icourse163.org/', desc: '985/211 精品慕课', color: '#6C4CF1' },
      { name: '学堂在线', emoji: '🏫', url: 'https://www.xuetangx.com/', desc: '清华发起的慕课平台', color: '#FF6E9C' },
      { name: '哔哩哔哩', emoji: '📺', url: 'https://www.bilibili.com/', desc: '教程资源与学习区', color: '#FF7A59' },
    ],
  },
  {
    key: 'research',
    title: '文献资料',
    emoji: '📄',
    hint: '查论文、找资料、读教材',
    apps: [
      { name: '中国知网', emoji: '📑', url: 'https://www.cnki.net/', desc: '期刊论文 · 查重引用', color: '#FF6E9C' },
      { name: '超星发现', emoji: '📖', url: 'https://www.chaoxing.com/', desc: '图书与学术资源检索', color: '#38A3F1' },
      { name: '读秀', emoji: '🔎', url: 'https://www.duxiu.com/', desc: '海量图书全文搜索', color: '#6C4CF1' },
      { name: '维普', emoji: '📊', url: 'https://www.cqvip.com/', desc: '中文期刊数据库', color: '#1FC08A' },
    ],
  },
  {
    key: 'language',
    title: '单词语言',
    emoji: '🌍',
    hint: '背单词、查词典、练翻译',
    apps: [
      { name: '不背单词', emoji: '🈶', url: 'https://www.bbdc.cn/', desc: '原声例句 · 自制词书', color: '#FFB020' },
      { name: '墨墨背单词', emoji: '✍️', url: 'https://www.maimemo.com/', desc: '抗遗忘 · 精准规划复习', color: '#6C4CF1' },
      { name: '扇贝单词', emoji: '🐚', url: 'https://www.shanbay.com/', desc: '词书齐全 · 听说读闭环', color: '#38A3F1' },
      { name: '有道词典', emoji: '📕', url: 'https://dict.youdao.com/', desc: '多语种查词与翻译', color: '#FF6E9C' },
      { name: 'DeepL', emoji: '🌐', url: 'https://www.deepl.com/translator', desc: '自然流畅的 AI 翻译', color: '#1FC08A' },
    ],
  },
  {
    key: 'tools',
    title: '效率笔记',
    emoji: '🛠️',
    hint: '做笔记、画脑图、写文档',
    apps: [
      { name: '腾讯文档', emoji: '📝', url: 'https://docs.qq.com/', desc: '在线协作文档与表格', color: '#38A3F1' },
      { name: 'Notion', emoji: '🗂️', url: 'https://www.notion.so/', desc: '笔记 · 数据库 · 知识库', color: '#17161F' },
      { name: '幕布', emoji: '🧩', url: 'https://mubu.com/', desc: '大纲笔记一键转脑图', color: '#FFB020' },
      { name: 'XMind', emoji: '🧠', url: 'https://www.xmind.cn/', desc: '专业思维导图工具', color: '#FF6E9C' },
      { name: 'Grammarly', emoji: '✒️', url: 'https://www.grammarly.com/', desc: '英文写作语法批改', color: '#1FC08A' },
    ],
  },
  {
    key: 'dev',
    title: '技术成长',
    emoji: '💻',
    hint: '写代码、查文档、刷算法',
    apps: [
      { name: 'GitHub', emoji: '🐙', url: 'https://github.com/', desc: '代码托管与开源社区', color: '#17161F' },
      { name: 'CSDN', emoji: '💬', url: 'https://www.csdn.net/', desc: '技术博客与问答', color: '#FF6E9C' },
      { name: 'LeetCode', emoji: '🧮', url: 'https://leetcode.cn/', desc: '算法刷题与面试', color: '#FFB020' },
      { name: 'Stack Overflow', emoji: '📌', url: 'https://stackoverflow.com/', desc: '全球编程问答社区', color: '#FF7A59' },
      { name: '力扣题库', emoji: '✅', url: 'https://leetcode.cn/problemset/', desc: '按专题分类练习', color: '#6C4CF1' },
    ],
  },
]

const STAR_KEY = 'evolve-starred-apps'

export default function AppsPage(_props: PageProps) {
  const [query, setQuery] = useState('')
  const [starred, setStarred] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(STAR_KEY) || '[]')
    } catch {
      return []
    }
  })

  const toggleStar = (name: string) => {
    setStarred((prev) => {
      const next = prev.includes(name) ? prev.filter((n) => n !== name) : [...prev, name]
      localStorage.setItem(STAR_KEY, JSON.stringify(next))
      toast(prev.includes(name) ? '已取消常用' : `已将「${name}」标为常用`)
      return next
    })
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return GROUPS
    return GROUPS.map((g) => ({
      ...g,
      apps: g.apps.filter(
        (a) => a.name.toLowerCase().includes(q) || a.desc.toLowerCase().includes(q),
      ),
    })).filter((g) => g.apps.length > 0)
  }, [query])

  const total = GROUPS.reduce((n, g) => n + g.apps.length, 0)

  return (
    <div className="wrap" style={{ maxWidth: 1080 }}>
      <div className="page-head">
        <div>
          <h1>应用导航 🔗</h1>
          <div className="sub">常用学习工具一站直达，点击卡片在新标签页打开，不影响当前进度。</div>
        </div>
        <span className="tag plain">{total} 个应用 · {GROUPS.length} 类</span>
      </div>

      <div className="card card-pad" style={{ marginBottom: 18 }}>
        <div style={{ position: 'relative' }}>
          <span style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', fontSize: 15, opacity: .55 }}>🔍</span>
          <input
            className="input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索应用名称或用途，如「慕课」「查词」「脑图」…"
            style={{ paddingLeft: 40 }}
          />
        </div>
        {starred.length > 0 && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12, alignItems: 'center' }}>
            <span className="muted" style={{ fontSize: 11 }}>⭐ 我的常用：</span>
            {starred.map((name) => {
              const app = GROUPS.flatMap((g) => g.apps).find((a) => a.name === name)
              if (!app) return null
              return (
                <a
                  key={name}
                  href={app.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="tag ok"
                  style={{ cursor: 'pointer' }}
                >
                  {app.emoji} {app.name}
                </a>
              )
            })}
          </div>
        )}
      </div>

      {filtered.length === 0 && (
        <div className="card card-pad" style={{ textAlign: 'center', padding: 40 }}>
          <div style={{ fontSize: 34 }}>🔍</div>
          <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>没找到「{query}」，换个关键词试试。</p>
        </div>
      )}

      {filtered.map((group) => (
        <div key={group.key} style={{ marginBottom: 20 }}>
          <div className="apps-group-head">
            <span style={{ fontSize: 20 }}>{group.emoji}</span>
            <div>
              <h3 style={{ margin: 0, fontSize: 15 }}>{group.title}</h3>
              <span className="muted" style={{ fontSize: 11 }}>{group.hint}</span>
            </div>
            <span className="tag plain" style={{ marginLeft: 'auto' }}>{group.apps.length}</span>
          </div>
          <div className="apps-grid">
            {group.apps.map((app) => (
              <div key={app.name} className="app-card">
                <a
                  href={app.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="app-card-main"
                  title={`打开 ${app.name}`}
                >
                  <span className="app-icon" style={{ background: `${app.color}18`, color: app.color }}>{app.emoji}</span>
                  <span className="app-card-body">
                    <b>{app.name}</b>
                    <small>{app.desc}</small>
                  </span>
                  <span className="app-arrow">↗</span>
                </a>
                <button
                  className={`app-star${starred.includes(app.name) ? ' on' : ''}`}
                  onClick={() => toggleStar(app.name)}
                  title={starred.includes(app.name) ? '取消常用' : '标为常用'}
                >
                  {starred.includes(app.name) ? '★' : '☆'}
                </button>
              </div>
            ))}
          </div>
        </div>
      ))}

      <p className="muted" style={{ fontSize: 11, lineHeight: 1.8, marginTop: 6 }}>
        说明：这些均为各产品的官方网站链接，仅在新标签页打开，本站不收集你的账号信息，也不代表与这些产品存在合作关系。
        链接指向官网首页，具体课程/词书需在对应网站登录后使用。标为常用会保存在本机浏览器。
      </p>
    </div>
  )
}
