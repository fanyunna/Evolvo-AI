// 与后端 BatchAnswerIn 的单次上限一致。
const BATCH_SIZE = 50

interface Answer {
  practice_id: number
  choice?: number
  answer?: string
  confidence: number
  used_hint: boolean
  seconds: number
  version: number
}

export type PracticeRequest = Answer & { request_id: string }

export async function submitPracticeBatches<T>(
  answers: Answer[],
  pending: Map<number, PracticeRequest>,
  send: (items: PracticeRequest[]) => Promise<{ results: Record<number, T> }>,
  onSaved: (saved: Record<number, T>) => void,
) {
  for (let start = 0; start < answers.length; start += BATCH_SIZE) {
    const batch = answers.slice(start, start + BATCH_SIZE).map((answer) => {
      // 请求到达后端但响应丢失时，刷新题库可能已看到新版本。相同作答仍重发原请求。
      const previous = pending.get(answer.practice_id)
      if (previous && previous.choice === answer.choice && previous.answer === answer.answer &&
          previous.confidence === answer.confidence && previous.used_hint === answer.used_hint) {
        return previous
      }
      const request = { ...answer, request_id: crypto.randomUUID() }
      pending.set(answer.practice_id, request)
      return request
    })
    const { results } = await send(batch)
    // 业务冲突有明确响应，刷新版本后可重新提交。网络中断则保留本批请求编号。
    for (const item of batch) pending.delete(item.practice_id)
    onSaved(results)
  }
}
