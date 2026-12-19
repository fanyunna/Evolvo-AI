/** Read API JSON without exposing an HTML fallback page as a syntax error. */
export async function readCourseResponse(response: Response) {
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('课程接口暂不可用，请重启后端服务并刷新页面。')
  }
  return response.json()
}

/** 把后端错误详情转成可读文案：兼容字符串、FastAPI 422 数组和对象。 */
export function apiErrorDetail(data: unknown, fallback = '操作失败，请稍后重试'): string {
  const detail = (data as { detail?: unknown } | null)?.detail
  if (typeof detail === 'string' && detail.trim()) return detail
  if (Array.isArray(detail)) {
    const parts = detail.map((item) => {
      if (typeof item === 'string') return item
      if (item && typeof item === 'object') {
        const obj = item as { msg?: string; loc?: unknown[] }
        const field = Array.isArray(obj.loc) ? obj.loc.filter((x) => x !== 'body').join('.') : ''
        return `${field ? field + '：' : ''}${obj.msg ?? ''}`.trim()
      }
      return String(item)
    }).filter(Boolean)
    if (parts.length) return parts.join('；')
  }
  if (detail && typeof detail === 'object') {
    try { return JSON.stringify(detail) } catch { /* ignore */ }
  }
  return fallback
}
