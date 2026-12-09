import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PageProps } from '../App'
import Icon from '../components/Icon'
import { toast } from '../components/ui'
import { api, ApiError } from '../lib/api'
import { getWordBank } from '../lib/wordbank'

type Mastery = 'new' | 'fuzzy' | 'known'
interface Card { word: string; mastery: Mastery }

const STORE_KEY = 'evolve-review-cards'
const MASTERY_LABEL: Record<Mastery, string> = { new: '生词', fuzzy: '模糊', known: '认识' }

function loadCards(words: string[]): Card[] {
  try {
    const raw = localStorage.getItem(STORE_KEY)
    if (raw) {
      const saved = JSON.parse(raw) as { words: string[]; states: Record<string, Mastery> }
      if (saved && Array.isArray(saved.words)) {
        // 只保留当前词库里仍存在的词，状态沿用
        return words.filter((w) => saved.words.includes(w)).map((w) => ({
          word: w, mastery: saved.states?.[w] ?? 'new',
        }))
      }
    }
  } catch {
    /* ignore */
  }
  return words.map((word) => ({ word, mastery: 'new' }))
}

export default function ReviewPage({ go }: PageProps) {
  const bank = useMemo(() => getWordBank(), [])
  const [cards, setCards] = useState<Card[]>(() => loadCards(bank?.words ?? []))
  const [manual, setManual] = useState('')
  const [idx, setIdx] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const [session, setSession] = useState<{ known: number; fuzzy: number; forgot: number }>({ known: 0, fuzzy: 0, forgot: 0 })
  const [sessionDone, setSessionDone] = useState(false)
  const savingRef = useRef(false)

  useEffect(() => {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        words: cards.map((c) => c.word),
        states: Object.fromEntries(cards.map((c) => [c.word, c.mastery])),
      }))
    } catch { /* ignore */ }
  }, [cards])

  const current = cards[idx]
  const total = cards.length

  const next = useCallback(() => {
    setFlipped(false)
    setIdx((i) => (i + 1) % Math.max(1, total))
  }, [total])

  const grade = async (mastery: Mastery) => {
    if (!current) return
    setCards((prev) => prev.map((c) => c.word === current.word ? { ...c, mastery } : c))
    setSession((s) => ({
      known: s.known + (mastery === 'known' ? 1 : 0),
      fuzzy: s.fuzzy + (mastery === 'fuzzy' ? 1 : 0),
      forgot: s.forgot + (mastery === 'new' ? 1 : 0),
    }))
    next()
  }

  const finish = async () => {
    if (savingRef.current) return
    savingRef.current = true
    try {
      const res = await api.recordReview({ total, ...session })
      toast(`本轮复习完成 +${res.points_earned} 积分，已记入成长轨迹`)
      setSession({ known: 0, fuzzy: 0, forgot: 0 })
      setSessionDone(true)
    } catch (e) {
      toast(e instanceof ApiError && e.status === 401 ? '登录已过期，请重新登录' : '记录失败，请检查网络')
    } finally {
      savingRef.current = false
    }
  }

  const loadManual = () => {
    const words = manual.split(/[\s,，、]+/).map((w) => w.trim().toLowerCase()).filter((w) => /^[a-z]+$/.test(w))
    if (!words.length) return toast('没有识别到有效英文单词')
    setCards(words.map((word) => ({ word, mastery: 'new' })))
    setIdx(0)
    setFlipped(false)
    setSessionDone(false)
    setManual('')
    toast(`已载入 ${words.length} 个单词`)
  }

  const knownCount = cards.filter((c) => c.mastery === 'known').length

  return (
    <div className="wrap" style={{ maxWidth: 860 }}>
      <div className="page-head">
        <div>
          <h1>单词复习卡片 🃏</h1>
          <div className="sub">遮住中文，先看英文回忆词义，再自评掌握程度。认识的词会沉底，生词会反复出现。</div>
        </div>
        <button className="btn btn-ghost" onClick={() => go('vocab')}><Icon name="layers" /> 去提取词书</button>
      </div>

      {total === 0 ? (
        <div className="card card-pad" style={{ textAlign: 'center', padding: '48px 20px' }}>
          <div style={{ fontSize: 40 }}>🃏</div>
          <h3 style={{ marginTop: 10 }}>还没有词库</h3>
          <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>
            去「词书生成」粘贴一段英文提取生词，会自动带到这里；也可以直接在下面输入单词。
          </p>
          <div className="rv-manual">
            <input className="input" value={manual} onChange={(e) => setManual(e.target.value)}
              placeholder="输入单词，用空格或逗号分隔，如：resilience calibrate ubiquitous" />
            <button className="btn btn-primary" onClick={loadManual}>载入</button>
          </div>
        </div>
      ) : (
        <>
          <div className="rv-bar">
            <div className="rv-prog">
              <span>第 {idx + 1} / {total} 张</span>
              <div className="rv-track"><i style={{ width: `${(idx + 1) / total * 100}%` }} /></div>
            </div>
            <div className="rv-tags">
              <span className="rv-tag known">认识 {knownCount}</span>
              <span className="rv-tag fuzzy">模糊 {cards.filter((c) => c.mastery === 'fuzzy').length}</span>
              <span className="rv-tag new">生词 {cards.filter((c) => c.mastery === 'new').length}</span>
            </div>
          </div>

          {sessionDone ? (
            <div className="rv-card rv-done">
              <div style={{ fontSize: 44 }}>🎉</div>
              <h3>本轮复习完成</h3>
              <p className="muted" style={{ fontSize: 12.5, lineHeight: 1.8 }}>
                认识 {session.known} · 模糊 {session.fuzzy} · 忘了 {session.forgot}<br />
                结果已记入成长轨迹和热力图。
              </p>
              <button className="btn btn-primary" onClick={() => { setSessionDone(false); setIdx(0) }}>再来一轮</button>
            </div>
          ) : (
            <>
              <div className={`rv-card${flipped ? ' flipped' : ''}`} onClick={() => setFlipped((f) => !f)}>
                <div className="rv-card-face">
                  <span className="rv-hint">{flipped ? '回忆得怎么样？' : '先想词义，再点翻面'}</span>
                  <div className="rv-word">{current.word}</div>
                  <span className="rv-mastery">{MASTERY_LABEL[current.mastery]}</span>
                </div>
                <div className="rv-flip-tip"><Icon name="refresh" /> {flipped ? '点击翻回' : '点击卡片翻面'}</div>
              </div>

              {flipped ? (
                <div className="rv-grade">
                  <button className="rv-btn forgot" onClick={() => grade('new')}>
                    <b>忘了</b><span>明天再看</span>
                  </button>
                  <button className="rv-btn fuzzy" onClick={() => grade('fuzzy')}>
                    <b>模糊</b><span>重点复习</span>
                  </button>
                  <button className="rv-btn known" onClick={() => grade('known')}>
                    <b>认识</b><span>沉底</span>
                  </button>
                </div>
              ) : (
                <div className="rv-actions">
                  <button className="btn btn-ghost" onClick={next}><Icon name="arrow" /> 跳过</button>
                </div>
              )}

              <div className="rv-session">
                <span>本轮：认识 {session.known} · 模糊 {session.fuzzy} · 忘了 {session.forgot}</span>
                <button className="btn btn-sm btn-soft" onClick={finish}>结束并记入成长</button>
              </div>
            </>
          )}

          <div className="card card-pad" style={{ marginTop: 18, background: 'var(--bg-2)', borderColor: 'transparent' }}>
            <p className="muted" style={{ fontSize: 11.5, lineHeight: 1.8 }}>
              <b style={{ color: 'var(--ink)' }}>怎么用：</b>看英文单词，先在脑中回忆中文意思，点卡片翻面后自评。
              标「认识」的词会沉到队尾，标「忘了」和「模糊」的会继续循环出现。
              每 5 个词折算 1 积分，一轮结束点「结束并记入成长」。掌握状态保存在本机。
            </p>
          </div>
        </>
      )}
    </div>
  )
}
