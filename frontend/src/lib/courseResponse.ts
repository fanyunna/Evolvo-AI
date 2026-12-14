/** Read API JSON without exposing an HTML fallback page as a syntax error. */
export async function readCourseResponse(response: Response) {
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('课程接口暂不可用，请重启后端服务并刷新页面。')
  }
  return response.json()
}
