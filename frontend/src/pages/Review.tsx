import { useEffect, useRef, useState } from 'react'
import type { PageProps } from '../App'
import { revisionRequest } from './RevisionPanels'

type Mastery = 'new' | 'fuzzy' | 'known'
interface State { mastery: Mastery; due: string; interval: number }
interface Bank { id: number; name: string; words: string[]; translations: Record<string,string>; states: Record<string,State>; version: number; cursor: number }

export default function ReviewPage({ go }: PageProps) {
  const [{ bank, index, flipped, graded }, setCard] = useState({
    bank: null as Bank | null, index: 0, flipped: false, graded: {} as Record<string, Mastery>,
  })
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const readId = useRef(0)
  const lock = useRef(false)
  const pending = useRef<{ book: number; word: string; mastery: Mastery; version: number; request_id: string } | null>(null)

  async function refresh(manual = false) {
    if (lock.current || (pending.current && !manual)) return
    const id = ++readId.current
    try {
      const current: Bank | null = await revisionRequest('/word-study/current')
      if (id !== readId.current) return
      if (manual) pending.current = null
      setCard(previous => {
        const sameBook = previous.bank?.id === current?.id
        // 相同进度的自动刷新保留本轮跳过的位置和翻面状态。
        if (sameBook && current && previous.bank) {
          if (current.version < previous.bank.version) return previous
          if (!manual && current.version === previous.bank.version && current.cursor === previous.bank.cursor)
            return { ...previous, bank: current }
        }
        return { bank: current, index: current?.cursor ?? 0, flipped: false,
          graded: sameBook ? previous.graded : {} }
      })
      if (manual) setMessage('进度已同步')
      return true
    } catch (error) {
      if (id === readId.current) setMessage(error instanceof Error ? error.message : '读取进度失败')
    }
  }
  useEffect(() => {
    const sync = () => { void refresh() }
    sync()
    window.addEventListener('wordbook-selected', sync)
    window.addEventListener('focus', sync)
    return () => {
      ++readId.current
      window.removeEventListener('wordbook-selected', sync)
      window.removeEventListener('focus', sync)
    }
  }, [])
  const word = bank?.words[index % Math.max(1, bank.words.length)]
  const flip = () => setCard(previous => ({ ...previous, flipped: !previous.flipped }))
  async function submit(mastery: Mastery) {
    if (!bank || !word || lock.current) return
    ++readId.current // 保存前发出的查询不能覆盖本次评分。
    lock.current = true
    setBusy(true); setMessage('')
    const request = pending.current || { book: bank.id, word, mastery, version: bank.version, request_id: crypto.randomUUID() }
    pending.current = request
    try {
      const result = await revisionRequest('/wordbooks/' + request.book + '/grade', 'POST', request)
      setCard(previous => previous.bank?.id === request.book ? {
        bank: { ...previous.bank, version: result.version, cursor: result.cursor,
          states: { ...previous.bank.states, [request.word]: result.state } },
        graded: { ...previous.graded, [request.word]: request.mastery },
        index: result.cursor, flipped: false,
      } : previous)
      pending.current = null
      setMessage('进度已同步' + (result.points_earned ? ' · +' + result.points_earned + ' 积分' : ''))
    } catch (error) {
      setMessage((error instanceof Error ? error.message : '同步失败') + '。可重试本次提交，或重新载入服务端进度。')
    } finally { lock.current = false; setBusy(false) }
  }
  return <div className="wrap" style={{ maxWidth: 860 }}>
    <div className="page-head"><div><h1>单词复习卡片</h1><p className="sub">进度随账号保存，每个单词每天只计一次有效学习量。</p></div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn" onClick={() => go('vocab')}>词书与生词提取</button>
        <button className="btn" disabled={busy} onClick={() => refresh(true)}>同步进度</button>
      </div></div>
    {!bank || !word ? <div className="card card-pad"><p>请打开“词书与生词提取”，在词书列表选择“开始学习”。</p></div> : <>
      {bank.version === 0 && <button className="btn" disabled={busy || !!pending.current} onClick={async () => {
        if (lock.current || pending.current) return
        if (!window.confirm('请确认旧版本机记录属于你本人。迁移仅导入当前词书的掌握状态，不增加积分。')) return
        lock.current = true
        ++readId.current
        setBusy(true)
        try {
          const saved = JSON.parse(localStorage.getItem('evolve-review-cards') || '{}')
          const states = Object.fromEntries(bank.words.filter(word => ['new', 'fuzzy', 'known'].includes(saved.states?.[word]))
            .map(word => [word, saved.states[word]]))
          if (!Object.keys(states).length) { setMessage('当前浏览器没有可匹配的旧记录'); return }
          await revisionRequest('/wordbooks/' + bank.id + '/legacy-progress', 'PUT', { states })
          lock.current = false
          if (await refresh(true)) setMessage('旧记录已迁移到当前账号')
        } catch (error) { setMessage(error instanceof Error ? error.message : '迁移失败') }
        finally { lock.current = false; setBusy(false) }
      }}>迁移本机旧版记录</button>}
      <p>{bank.name} · 第 {index % bank.words.length + 1} / {bank.words.length} 张 · 已认识 {Object.values(bank.states).filter(state => state.mastery === 'known').length} 词</p>
      <div className="rv-card" role="button" tabIndex={0} onClick={flip}
        onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); flip() } }}>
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
        setCard(previous => ({ ...previous, index: (previous.index + 1) % bank.words.length, flipped: false }))
      }}>跳过</button></div>
      <p>本轮已提交 {Object.keys(graded).length} 个不同单词。作答成功即保存，关闭页面后可在其他设备继续。</p>
    </>}
    <p role="status">{busy ? '正在保存…' : message}</p>
  </div>
}


