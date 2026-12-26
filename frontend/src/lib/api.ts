import type {
  AiStatus,
  AnalysisData,
  ChatResult,
  ChatMessage,
  DoctorResult,
  AssessmentQuestion,
  AssessmentScore,
  AssessmentStart,
  Exam,
  ExamData,
  Fact,
  FocusStats,
  Goal,
  Homework,
  HomeworkData,
  HomeworkImportItem,
  HomeworkImportPreview,
  Me,
  Plan,
  PlanPreview,
  PlanSuggestionsResult,
  Profile,
  ProfileDocument,
  Task,
  TodayData,
  WeeklyReport,
} from './types'

const TOKEN_KEY = 'evolve_token'

export const getToken = () => localStorage.getItem(TOKEN_KEY)
export const setToken = (t: string | null) => {
  if (t) localStorage.setItem(TOKEN_KEY, t)
  else localStorage.removeItem(TOKEN_KEY)
}

export class ApiError extends Error {
  detail: string
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.detail = message
    this.status = status
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  const token = getToken()
  if (token) headers.Authorization = `Bearer ${token}`

  const res = await fetch(`/api${path}`, { ...init, headers })
  const text = await res.text()
  const data = text ? JSON.parse(text) : null

  if (!res.ok) {
    const detail = (data && (data.detail || data.message)) || '请求失败'
    if (res.status === 401 && token) setToken(null)
    throw new ApiError(res.status, typeof detail === 'string' ? detail : '请求校验未通过')
  }
  return data as T
}

const body = (v: unknown) => JSON.stringify(v)

export const api = {
  register: (email: string, password: string, name: string) =>
    request<{ token: string }>('/auth/register', { method: 'POST', body: body({ email, password, name }) }),

  login: (email: string, password: string) =>
    request<{ token: string }>('/auth/login', { method: 'POST', body: body({ email, password }) }),

  me: () => request<Me>('/auth/me'),

  updateProfile: (p: Partial<Omit<Profile, 'facts'>>) =>
    request<Profile>('/profile', { method: 'PATCH', body: body(p) }),

  addFact: (key: string, value: string, source = '对话采集', confirmed = false) =>
    request<Fact>('/profile/facts', { method: 'POST', body: body({ key, value, source, confirmed }) }),

  patchFact: (id: number, patch: { value?: string; confirmed?: boolean }) =>
    request<Fact>(`/profile/facts/${id}`, { method: 'PATCH', body: body(patch) }),

  deleteFact: (id: number) => request<{ ok: boolean }>(`/profile/facts/${id}`, { method: 'DELETE' }),

  // AI 认知中心：本地资料上传、解析与重新分析（接入大模型后自动走语义分析）
  profileDocuments: () => request<ProfileDocument[]>('/profile/documents'),

  uploadProfileDocument: (filename: string, data: string, category: 'resume_note' | 'project') =>
    request<ProfileDocument>('/profile/documents', {
      method: 'POST', body: body({ filename, data, category }),
    }),

  reanalyzeProfileDocument: (id: number) =>
    request<ProfileDocument>(`/profile/documents/${id}/reanalyze`, { method: 'POST' }),

  reanalyzeProfileDocuments: () =>
    request<{ analyzed: number; engine: string; documents: ProfileDocument[] }>(
      '/profile/reanalyze', { method: 'POST' },
    ),

  deleteProfileDocument: (id: number) =>
    request<{ ok: boolean; removed_facts: number }>(`/profile/documents/${id}`, { method: 'DELETE' }),

  goals: () => request<Goal[]>('/goals'),

  createGoal: (input: {
    title: string
    detail?: string
    deadline: string
    baseline?: string
    motivation?: string
    success_criteria?: string
    constraints?: string
    weekly_hours?: number
  }) => request<Goal>('/goals', { method: 'POST', body: body(input) }),

  generatePlan: (goalId: number) =>
    request<Plan>(`/goals/${goalId}/plan`, { method: 'POST' }),

  plan: (goalId: number) => request<Plan>(`/goals/${goalId}/plan`),

  suggestions: (goalId: number) =>
    request<PlanSuggestionsResult>(`/goals/${goalId}/plan/suggestions`),

  previewAdjust: (goalId: number, keys: string[], expectedVersion?: number) =>
    request<PlanPreview>(`/goals/${goalId}/plan/preview`, {
      method: 'POST', body: body({ keys, expected_version: expectedVersion }),
    }),

  adjust: (goalId: number, preview: PlanPreview) =>
    request<Plan>(`/goals/${goalId}/plan/adjust`, {
      method: 'POST', body: body({
        keys: preview.selected_keys,
        expected_version: preview.current_version,
        preview_token: preview.preview_token,
      }),
    }),

  patchTask: (taskId: number, patch: { goal_id?: number; status?: Task['status']; category?: string; locked?: boolean }) =>
    request<Task>(`/tasks/${taskId}`, { method: 'PATCH', body: body(patch) }),

  submit: (taskId: number, goalId: number, content: string, fileName: string) =>
    request<Task>(`/tasks/${taskId}/submit`, { method: 'POST', body: body({ goal_id: goalId, content, file_name: fileName }) }),

  analysis: (goalId?: number) =>
    request<AnalysisData>(`/analysis${goalId ? `?goal_id=${goalId}` : ''}`),

  aiStatus: () => request<AiStatus>('/ai/status'),
  doctor: () => request<DoctorResult>('/system/doctor'),
  assessmentStart: (title: string, detail: string) =>
    request<AssessmentStart>('/assessment/start', { method: 'POST', body: body({ title, detail }) }),
  assessmentScore: (questions: AssessmentQuestion[], answers: number[]) =>
    request<AssessmentScore>('/assessment/score', { method: 'POST', body: body({ questions, answers }) }),

  chat: (question: string, context: Record<string, unknown>) =>
    request<ChatResult>('/ai/chat', { method: 'POST', body: body({ question, context }) }),

  chatMessages: (limit = 60) => request<ChatMessage[]>(`/ai/messages?limit=${limit}`),

  clearChatMessages: () =>
    request<{ ok: boolean; deleted: number }>('/ai/messages', { method: 'DELETE' }),

  buildVocab: (text: string, minLength = 3) =>
    request<{ words: string[]; count: number; text: string; hint: string }>(
      '/tools/vocab', { method: 'POST', body: body({ text, min_length: minLength }) },
    ),

  createReviewPlan: (words: string[], title: string, days = 7) =>
    request<{
      goal_id: number
      days: number
      word_count: number
      task_count: number
      deadline: string
      message: string
    }>('/tools/review-plan', { method: 'POST', body: body({ words, title, days }) }),

  recordReview: (data: { total: number; known: number; fuzzy: number; forgot: number }) =>
    request<{ ok: boolean; text: string; points_earned: number }>(
      '/review/record', { method: 'POST', body: body(data) },
    ),

  focusStats: () => request<FocusStats>('/focus/stats'),

  recordFocus: (data: { minutes: number; mode: string; task_id?: number; task_title?: string }) =>
    request<{ ok: boolean; text: string; points_earned: number }>(
      '/focus/session', { method: 'POST', body: body(data) },
    ),

  homeworks: () => request<HomeworkData>('/homeworks'),

  createHomework: (data: { course: string; title: string; detail?: string; due_date: string; priority?: string }) =>
    request<Homework>('/homeworks', { method: 'POST', body: body(data) }),

  updateHomework: (id: number, patch: {
    course?: string; title?: string; detail?: string; due_date?: string;
    priority?: string; status?: Homework['status']
  }) => request<Homework>(`/homeworks/${id}`, { method: 'PATCH', body: body(patch) }),

  deleteHomework: (id: number) => request<{ ok: boolean }>(`/homeworks/${id}`, { method: 'DELETE' }),

  // 作业批量导入：先解析预览（支持多个 JSON / CSV / Excel），核对后再确认写入
  previewHomeworkImport: (files: { filename: string; data: string }[], defaultCourse = '') =>
    request<HomeworkImportPreview>('/homeworks/import/preview', {
      method: 'POST', body: body({ files, default_course: defaultCourse }),
    }),

  importHomeworks: (items: HomeworkImportItem[]) =>
    request<{ created: number; skipped: number }>('/homeworks/import', {
      method: 'POST', body: body({ items }),
    }),

  today: () => request<TodayData>('/today'),

  exams: () => request<ExamData>('/exams'),

  createExam: (data: { subject: string; title: string; exam_date: string; target_score: number; actual_score?: number | null; request_id?: string; note?: string }) =>
    request<Exam>('/exams', { method: 'POST', body: body(data) }),

  updateExam: (id: number, patch: {
    subject?: string; title?: string; exam_date?: string;
    target_score?: number; actual_score?: number | null; note?: string
  }) => request<Exam>(`/exams/${id}`, { method: 'PATCH', body: body(patch) }),

  deleteExam: (id: number) => request<{ ok: boolean }>(`/exams/${id}`, { method: 'DELETE' }),

  weeklyReport: () => request<WeeklyReport>('/weekly-report'),

  backup: () => request<Record<string, unknown>>('/backup'),

  restore: (payload: Record<string, unknown>) =>
    request<{ ok: boolean; imported: Record<string, number> }>(
      '/restore', { method: 'POST', body: body({ payload }) },
    ),

  // 下载类请求需带鉴权头，单独处理 blob
  downloadCalendar: async (goalId: number) => {
    const res = await fetch(`/api/goals/${goalId}/calendar.ics`, {
      headers: { Authorization: `Bearer ${getToken() || ''}` },
    })
    if (!res.ok) throw new ApiError(res.status, '导出失败')
    const blob = await res.blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `evolve-calendar-${goalId}.ics`
    a.click()
    URL.revokeObjectURL(url)
  },
}
