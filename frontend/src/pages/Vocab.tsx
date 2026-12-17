import { revisionRequest } from './RevisionPanels'
import WordBooks from './WordBooks'
import { useState } from 'react'
import type { PageProps } from '../App'
import Icon from '../components/Icon'
import { toast } from '../components/ui'
import { api } from '../lib/api'
import { saveWordBank } from '../lib/wordbank'

const SAMPLE =
  'The ubiquitous algorithm demonstrated remarkable resilience and efficiency. ' +
  'Machine learning models require careful calibration and validation before deployment.'

// 不背单词官网（自制词书需在网页端登录后上传 TXT；App 内从「我的 → 自制词书」查看）
const BUBEI_HOME = 'https://www.bbdc.cn'

export default function VocabPage({ go, setActiveId, reload }: PageProps) {
  const [text, setText] = useState('')
  const [words, setWords] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [makingPlan, setMakingPlan] = useState(false)

  const makeVocab = async () => {
    if (!text.trim()) {
      toast('请先粘贴一段英文文本')
      return
    }
    setBusy(true)
    try {
      const res = await api.buildVocab(text)
      setWords(res.words)
      if (!res.words.length) toast('没提取到生词，试试更长的文本')
      else {
        const book = await revisionRequest('/wordbooks', 'POST', { name: '文本提取词书', words: res.words, source: '英文文本' })
        await revisionRequest('/wordbooks/' + book.id + '/select', 'PUT')
        window.dispatchEvent(new Event('wordbook-selected'))
        toast(`提取到 ${res.count} 个生词，可到「单词卡片」自测`)
      }
    } catch {
      toast('生成失败')
    } finally {
      setBusy(false)
    }
  }

  const copyVocab = async () => {
    try {
      await navigator.clipboard.writeText(words.join('\n'))
      toast('词表已复制，可粘贴到自制词书')
    } catch {
      toast('复制失败，请手动选择下方文本')
    }
  }

  const downloadVocab = () => {
    const blob = new Blob([words.join('\n')], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'evolve-词书.txt'
    a.click()
    URL.revokeObjectURL(url)
    toast('词表已下载，可导入自制词书')
  }

  const makeReviewPlan = async () => {
    if (!words.length) return
    setMakingPlan(true)
    try {
      const res = await api.createReviewPlan(words, '英语词汇复习', 7)
      await reload()
      setActiveId(res.goal_id)
      toast(`${res.message} 已切到该目标`)
      go('board')
    } catch {
      toast('生成复习计划失败，请重试')
    } finally {
      setMakingPlan(false)
    }
  }

  return (
    <div className="wrap" style={{ maxWidth: 1000 }}>
      <div className="page-head">
        <div>
          <h1>单词学习</h1>
          <div className="sub">导入词书或从英文文本整理单词，保存后开始复习。</div>
        </div>
        <div style={{ display: 'flex', gap: 9 }}>
          <button className="btn btn-primary" onClick={() => go('review')}>
            开始复习卡片
          </button>
          <a className="btn btn-soft" href={BUBEI_HOME} target="_blank" rel="noopener noreferrer">
            打开不背单词
          </a>
          <button className="btn btn-ghost" onClick={() => go('settings')}>
            <Icon name="route" />
            设置
          </button>
        </div>
      </div>

      <WordBooks /><div className="vocab-grid">
        {/* 输入区 */}
        <div className="card card-pad">
          <div className="card-head">
            <h3>① 粘贴英文文本</h3>
            <button className="btn btn-ghost btn-sm" onClick={() => setText(SAMPLE)}>
              填入示例
            </button>
          </div>
          <textarea
            className="input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={'在这里粘贴英文文章、笔记或论文摘要…\n文本越长，能提取到的生词越多。'}
            style={{ minHeight: 230, resize: 'vertical', fontFamily: 'var(--mono)', fontSize: 12.5, lineHeight: 1.8 }}
          />
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10 }}>
            <span className="muted" style={{ fontSize: 11 }}>{text.length} 字符</span>
            <button className="btn btn-primary" onClick={makeVocab} disabled={busy}>
              <Icon name="sparkle" />
              {busy ? '提取中…' : '提取生词'}
            </button>
          </div>
          <p className="muted" style={{ fontSize: 11, marginTop: 12, lineHeight: 1.75 }}>
            规则说明：自动过滤 the / and 等常见虚词，按字母去重排序。当前不调用大模型，离线也能用、不消耗额度。
          </p>
        </div>

        {/* 结果区 */}
        <div className="card card-pad">
          <div className="card-head">
            <h3>② 导出词表</h3>
            {words.length > 0 && <span className="tag ok">已提取 {words.length} 词</span>}
          </div>
          {words.length === 0 ? (
            <div className="vocab-empty">
              <div className="empty-monogram">生词</div>
              <p className="muted" style={{ fontSize: 12.5, marginTop: 8, lineHeight: 1.8 }}>
                还没有词表。<br />在左侧粘贴英文文本并点击「提取生词」。
              </p>
            </div>
          ) : (
            <>
              <div className="vocab-words">{words.join('  ·  ')}</div>
              <div style={{ display: 'flex', gap: 9, marginTop: 12, flexWrap: 'wrap' }}>
                <button className="btn btn-primary" onClick={makeReviewPlan} disabled={makingPlan}>
                  <Icon name="sparkle" />
                  {makingPlan ? '生成中…' : '生成 7 天复习计划'}
                </button>
                <button className="btn btn-ghost" onClick={copyVocab}>
                  复制词表
                </button>
                <button className="btn btn-ghost" onClick={downloadVocab}>
                  ⬇ 下载 .txt
                </button>
              </div>
              <p className="muted" style={{ fontSize: 11, marginTop: 10, lineHeight: 1.75 }}>
                <b style={{ color: 'var(--violet)' }}>新功能：</b>点「生成 7 天复习计划」会把这些词按
                1/2/4/7 天间隔排成复习任务，自动加入任务工作台——可用番茄钟专注完成，进度回流到成长分析。
              </p>
              <a
                className="btn btn-soft"
                href={BUBEI_HOME}
                target="_blank"
                rel="noopener noreferrer"
                style={{ marginTop: 12 }}
              >
                打开不背单词官网，上传词表
              </a>
              <p className="muted" style={{ fontSize: 11, marginTop: 10, lineHeight: 1.75 }}>
                导出的 txt 每行一个单词，正是「不背单词 → 自制词书」的导入格式。官网需登录后在右上角「自制词书」上传，约 30 秒同步到 App。
              </p>
            </>
          )}
        </div>
      </div>

      {/* 导入步骤 */}
      <div className="card card-pad" style={{ marginTop: 18, background: 'var(--bg-2)', borderColor: 'transparent' }}>
        <div className="card-head"><h3>如何导入「不背单词」</h3></div>
        <div className="vocab-steps">
          <div className="vocab-step"><span className="mk p">1</span><div><b>生成词表</b><small>上方粘贴英文并提取，复制或下载 .txt</small></div></div>
          <div className="vocab-step">
            <span className="mk p">2</span>
            <div>
              <b>
                <a href={BUBEI_HOME} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--violet)' }}>
                  打开不背单词官网 ↗
                </a>
              </b>
              <small>电脑浏览器登录 → 右上角「自制词书」</small>
            </div>
          </div>
          <div className="vocab-step"><span className="mk p">3</span><div><b>上传并同步</b><small>选刚下载的 txt → 命名 → 保存，App 内「我的 → 自制词书」开背</small></div></div>
        </div>
        <p className="muted" style={{ fontSize: 11, marginTop: 14, lineHeight: 1.8 }}>
          <b style={{ color: 'var(--ink)' }}>关于合规与「链接」的边界：</b>本项目只负责生成词表文件并提供官网跳转，
          不读取不背单词的学习数据，也不调用任何非公开接口。不背单词没有开放 API 或深链，
          因此无法把词表一键推送进 App——链接只能打开官网，导入需在官网登录后手动上传 TXT。
          这是「单向输出 + 官网跳转」的工具联动，而非账号级集成。
        </p>
      </div>
    </div>
  )
}


