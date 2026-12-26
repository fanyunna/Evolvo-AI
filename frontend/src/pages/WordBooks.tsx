import { useEffect, useState } from 'react'
import { revisionRequest } from './RevisionPanels'
import { saveWordBank } from '../lib/wordbank'

interface Book { id: number; name: string; count: number; source: string }
export default function WordBooks() {
  const [books, setBooks] = useState<Book[]>([])
  const [file, setFile] = useState<{ filename: string; data: string } | null>(null)
  const [columns, setColumns] = useState<{ index: number; sample: string }[]>([])
  const [column, setColumn] = useState(0)
  const [words, setWords] = useState('')
  const [name, setName] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  async function load() { setBooks(await revisionRequest('/wordbooks')) }
  useEffect(() => {
    const refresh = () => load().catch(error => setMessage(error.message))
    refresh()
    window.addEventListener('wordbook-selected', refresh)
    return () => window.removeEventListener('wordbook-selected', refresh)
  }, [])
  async function parse(selected: { filename: string; data: string }, index: number) {
    setBusy(true)
    setMessage('')
    setColumn(index)
    try {
      const result = await revisionRequest('/wordbooks/preview', 'POST', { ...selected, column: index })
      setWords(result.words.map((word: string) => word + (result.translations?.[word] ? String.fromCharCode(9) + result.translations[word] : "")).join(String.fromCharCode(10)))
      setColumns(result.columns)
      setMessage(result.count
        ? '识别到 ' + result.count + ' 个去重单词，请核对词表后保存。'
        : '当前列没有识别到英文单词，请切换“单词所在列”。')
    } catch (error) {
      setWords('')
      setMessage(error instanceof Error ? error.message : '解析失败')
    } finally { setBusy(false) }
  }
  return <section className="card card-pad" style={{ marginBottom: 24 }}>
    <h2>我的词书</h2>
    <p className="muted">导入文件 → 核对单词 → 命名保存 → 卡片学习</p>
    <div className="learning-form">
      <label>添加 PDF、CSV、Excel 或 TXT 文件（最大20MB）
        <input type="file" accept=".pdf,.csv,.xlsx,.xls,.txt" disabled={busy} onChange={async event => {
          const selected = event.target.files?.[0]
          if (!selected) return
          event.target.value = ''
          if (selected.size > 20 * 1024 * 1024) { setMessage('文件请小于20MB'); return }
          setBusy(true)
          setColumns([])
          setWords('')
          try {
            const data = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader()
              reader.onload = () => resolve(String(reader.result).split(',')[1])
              reader.onerror = () => reject(new Error('文件读取失败'))
              reader.readAsDataURL(selected)
            })
            const input = { filename: selected.name, data }
            setFile(input)
            setName(selected.name.replace(/\.[^.]+$/, ''))
            await parse(input, 0)
          } catch (error) { setMessage(error instanceof Error ? error.message : '读取失败') }
          finally { setBusy(false) }
        }} />
      </label>
      {!!columns.length && <label>单词所在列<select disabled={busy} value={column} onChange={event => {
        if (file) parse(file, Number(event.target.value))
      }}>{columns.map(item => <option key={item.index} value={item.index}>第 {item.index + 1} 列 · {item.sample}</option>)}</select></label>}
      <label>词书名称<input maxLength={100} value={name} onChange={event => setName(event.target.value)} /></label>
      <label>中英词表预览（每行“英文 中文释义”，可修改）
        <textarea rows={7} maxLength={1600000} value={words} onChange={event => setWords(event.target.value)} />
      </label>
      <button className="btn btn-primary" disabled={busy || !name.trim() || !words.trim()} onClick={async () => {
        setBusy(true)
        try {
          await revisionRequest('/wordbooks', 'POST', {
            name,
            words: words.split(String.fromCharCode(10)).filter(line => line.trim()).map(line => line.trim().split(/\s+/)[0]),
            translations: Object.fromEntries(words.split(String.fromCharCode(10)).filter(line => line.trim()).map(line => {
              const [word, ...meaning] = line.trim().split(/\s+/)
              return [word.toLowerCase(), meaning.join(' ')]
            })),
            source: file?.filename || '',
          })
          await load()
          setWords('')
          setMessage('词书已保存到当前账号。选择“开始学习”载入卡片。')
        } catch (error) { setMessage(error instanceof Error ? error.message : '保存失败') }
        finally { setBusy(false) }
      }}>{busy ? '正在处理…' : '建立词书'}</button>
    </div>
    {books.map(book => <article className="learning-entry" key={book.id}>
      <strong>{book.name}</strong><p>{book.count} 个单词 · {book.source}</p>
      <button className="btn" disabled={busy} onClick={async () => {
        setBusy(true)
        try {
          const data = await revisionRequest('/wordbooks/' + book.id + '/select', 'PUT')
          saveWordBank(data.words, data.translations)
          window.dispatchEvent(new Event('wordbook-selected'))
          setMessage('已载入“' + book.name + '”，可在上方卡片学习。')
        } catch (error) { setMessage(error instanceof Error ? error.message : '载入失败') }
        finally { setBusy(false) }
      }}>开始学习</button>
      <button className="btn btn-ghost" disabled={busy} onClick={async () => {
        if (!window.confirm('删除词书“' + book.name + '”？')) return
        setBusy(true)
        try {
          await revisionRequest('/wordbooks/' + book.id, 'DELETE')
          await load()
        } catch (error) { setMessage(error instanceof Error ? error.message : '删除失败') }
        finally { setBusy(false) }
      }}>删除</button>
    </article>)}
    <p role="status">{message}</p>
    <p className="muted">表格默认读取第一列，可切换单词列。PDF读取文本层，扫描版请先进行文字识别。</p>
  </section>
}







