const WORD_KEY = 'evolve-wordbank'

export interface WordBank {
  words: string[]
  savedAt: string
}

export function getWordBank(): WordBank | null {
  try {
    const raw = localStorage.getItem(WORD_KEY)
    if (!raw) return null
    const data = JSON.parse(raw) as WordBank
    if (data && Array.isArray(data.words) && data.words.length) return data
  } catch {
    /* ignore */
  }
  return null
}

export function saveWordBank(words: string[]) {
  try {
    localStorage.setItem(WORD_KEY, JSON.stringify({
      words: [...new Set(words.map((w) => w.trim().toLowerCase()).filter(Boolean))],
      savedAt: new Date().toISOString(),
    }))
  } catch {
    /* ignore */
  }
}
