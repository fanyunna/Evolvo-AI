import { useEffect, useRef, useState } from 'react'
import type { PageProps } from '../App'
import { revisionRequest } from './RevisionPanels'

type Mastery = 'new' | 'fuzzy' | 'known'
interface State { mastery: Mastery; due: string; interval: number }
interface Bank { id: number; name: string; words: string[]; translations: Record<string,string>; states: Record<string,State>; version: number; cursor: number }

export default function ReviewPage({ go }: PageProps) {
  const [bank, setBank] = useState<Bank | null>(null)
  const [index, setIndex] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [graded, setGraded] = useState<Record<string, Mastery>>({})
  const lock = useRef(false)
  const pending = useRef<{ book: number; word: string; mastery: Mastery; version: number; request_id: string } | null>(null)

  async function refresh() {
    if (lock.current || pending.current) return
    try {
      const current: Bank | null = await revisionRequest('/word-study/current')
      setIndex(current?.cursor || 0)
      setBank(previous => {
        if (previous?.id !== current?.id) {
          setFlipped(false); setGraded({})
        }
        return current
      })
    } catch (error) { setMessage(error instanceof Error ? error.message : '读取进度失败') }
  }
  useEffect(() => {
    refresh()
    window.addEventListener('wordbook-selected', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      window.removeEventListener('wordbook-selected', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [])
  const word = bank?.words[index % Math.max(1, bank.words.length)]
  async function submit(mastery: Mastery) {
    if (!bank || !word || lock.current) return
    lock.current = true
    setBusy(true); setMessage('')
    const request = pending.current || { book: bank.id, word, mastery, version: bank.version, request_id: crypto.randomUUID() }
    pending.current = request
    try {
      const result = await revisionRequest('/wordbooks/' + request.book + '/grade', 'POST', request)
      setBank(previous => previous ? { ...previous, version: result.version, cursor: result.cursor, states: { ...previous.states, [request.word]: result.state } } : previous)
      setGraded(previous => ({ ...previous, [request.word]: request.mastery }))
      pending.current = null
      setFlipped(false)
      setIndex(result.cursor)
      setMessage('进度已同步' + (result.points_earned ? ' · +' + result.points_earned + ' 积分' : ''))
    } catch (error) {
      setMessage((error instanceof Error ? error.message : '同步失败') + '。可重试本次提交，或重新载入服务端进度。')
    } finally { lock.current = false; setBusy(false) }
  }
  return <div className="wrap" style={{ maxWidth: 860 }}>
    <div className="page-head"><div><h1>单词复习卡片</h1><p className="sub">进度随账号保存，每个单词每天只计一次有效学习量。</p></div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn" onClick={() => go('vocab')}>词书与生词提取</button>
        <button className="btn" disabled={busy} onClick={() => { pending.current = null; refresh() }}>同步进度</button>
      </div></div>
    {!bank || !word ? <div className="card card-pad"><p>在下方词书列表选择“开始学习”，即可载入词书及服务端进度。</p></div> : <>
            {bank.version === 0 && <button className="btn" disabled={busy} onClick={async () => {
        if (!window.confirm('请确认旧版本机记录属于你本人。迁移仅导入当前词书的掌握状态，不增加积分。')) return
        try {
          const saved = JSON.parse(localStorage.getItem('evolve-review-cards') || '{}')
          const states = Object.fromEntries(bank.words.filter(word => ['new', 'fuzzy', 'known'].includes(saved.states?.[word]))
            .map(word => [word, saved.states[word]]))
          if (!Object.keys(states).length) { setMessage('当前浏览器没有可匹配的旧记录'); return }
          await revisionRequest('/wordbooks/' + bank.id + '/legacy-progress', 'PUT', { states })
          await refresh()
          setMessage('旧记录已迁移到当前账号')
        } catch (error) { setMessage(error instanceof Error ? error.message : '迁移失败') }
      }}>迁移本机旧版记录</button>}
      <p>{bank.name} · 第 {index % bank.words.length + 1} / {bank.words.length} 张 · 已认识 {Object.values(bank.states).filter(state => state.mastery === 'known').length} 词</p>
      <div className="rv-card" role="button" tabIndex={0} onClick={() => setFlipped(!flipped)}
        onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setFlipped(!flipped) } }}>
        <div><span className="rv-hint">{flipped ? '回忆得怎么样？' : '先想词义，再翻面'}</span>
          <div className="rv-word">{flipped ? bank.translations[word] || '该词暂无中文释义' : word}</div>
          <p>{bank.states[word] ? '下次复习 ' + bank.states[word].due : '尚未学习'}</p></div>
      </div>
      {flipped && <div className="rv-grade">
        <button className="rv-btn forgot" disabled={busy || !!pending.current} onClick={() => submit('new')}>忘了</button>
        <button className="rv-btn fuzzy" disabled={busy || !!pending.current} onClick={() => submit('fuzzy')}>模糊</button>
        <button className="rv-btn known" disabled={busy || !!pending.current} onClick={() => submit('known')}>认识</button>
      </div>}
      {pending.current && !busy && <button className="btn" onClick={() => submit(pending.current!.mastery)}>重试本次提交</button>}
      <div className="rv-actions"><button className="btn" disabled={busy || !!pending.current} onClick={() => {
        setIndex(previous => (previous + 1) % bank.words.length); setFlipped(false)
      }}>跳过</button></div>
      <p>本轮已提交 {Object.keys(graded).length} 个不同单词。作答成功即保存，关闭页面后可在其他设备继续。</p>
    </>}
    <p role="status">{busy ? '正在保存…' : message}</p>
  </div>
}


