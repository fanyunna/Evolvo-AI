import { getToken } from './api'
function wordKey() {
  try {
    const payload = JSON.parse(atob((getToken() || '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
    return 'evolve-wordbank-user-' + payload.sub
  } catch { return 'evolve-wordbank-anonymous' }
}

export interface WordBank {
  translations?: Record<string, string>
  words: string[]
  savedAt: string
}

export function getWordBank(): WordBank | null {
  try {
    const raw = localStorage.getItem(wordKey())
    if (!raw) return null
    const data = JSON.parse(raw) as WordBank
    if (data && Array.isArray(data.words) && data.words.length) return data
  } catch {
    /* ignore */
  }
  return null
}

export function saveWordBank(words: string[], translations: Record<string, string> = {}) {
  try {
    localStorage.setItem(wordKey(), JSON.stringify({
      words: [...new Set(words.map((w) => w.trim().toLowerCase()).filter(Boolean))],
      translations,
    savedAt: new Date().toISOString(),
    }))
  } catch {
    /* ignore */
  }
}


