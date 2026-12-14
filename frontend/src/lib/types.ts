export interface Fact {
  id: number
  key: string
  value: string
  source: string
  confirmed: boolean
  updated_at: string | null
}

export interface Profile {
  school: string
  major: string
  grade: string
  skills: string[]
  interests: string[]
  weekly_hours: number
  facts: Fact[]
}

export interface Me {
  role?: string
  id: number
  name: string
  email: string
  profile: Profile
}

/** AI 认知中心里从本地上传的资料（简历 / 笔记 / 项目资料）及其分析结果。 */
export interface ProfileDocument {
  id: number
  filename: string
  category: 'resume_note' | 'project' | string
  category_label: string
  size: number
  text_chars: number
  text_preview: string
  summary: string
  engine: string
  note: string
  status: string
  facts: Fact[]
  created_at: string | null
  analyzed_at: string | null
}

export interface GoalAnalysis {
  feasibility: number
  capacity: number
  need: number
  days: number
  gaps: string[]
  suggestions: string[]
  engine: string
  note: string
}

export interface GoalPlanInfo {
  version: number
  milestone_count: number
  task_count: number
  done_count: number
}

export interface Goal {
  id: number
  title: string
  detail: string
  deadline: string
  created_at: string
  status: string
  feasibility: number
  analysis: GoalAnalysis
  plan?: GoalPlanInfo | null
}

export interface Evaluation {
  score: number
  results: { criterion: string; passed: boolean }[]
  advice: string[]
  engine: string
  at: string
}

export interface Task {
  id: number
  milestone_id: number
  title: string
  description: string
  criteria: string[]
  est_hours: number
  due: string
  status: 'todo' | 'doing' | 'done'
  category: string
  submission: { content: string; file_name: string; at: string } | null
  evaluation: Evaluation | null
  note?: string
}

export interface Milestone {
  id: number
  title: string
  description: string
  start: string
  end: string
  tasks: Task[]
  task_count: number
  done_count: number
}

export interface PlanHistory {
  from: number
  to: number
  items: string[]
  at: string
}

export interface Plan {
  id: number
  goal_id: number
  version: number
  created_at: string
  milestones: Milestone[]
  history?: PlanHistory[]
}

export interface Suggestion {
  key: string
  title: string
  detail: string
  milestone_id?: number
}

export interface AnalysisSummary {
  total: number
  done: number
  doing: number
  pct: number
  hours: number
  avg_score: number
  overdue: number
  evaluated: number
  pace: number
}

export interface Badge {
  key: string
  name: string
  emoji: string
  got: boolean
  condition?: string
}

export interface AnalysisData {
  goal: Goal
  summary: AnalysisSummary
  abilities: { k: string; v: number }[]
  distribution: { k: string; v: number }[]
  milestones: { title: string; done: number; total: number }[]
  timeline: { text: string; type: string; at: string }[]
  insight: string
  plan_version: number
  points: number
  streak: number
  heatmap: { date: string; count: number }[]
  badges: Badge[]
  stages_cleared: number
  engine: string
  note: string
}

export interface AiStatus {
  engine: string
  model: string | null
  configured: boolean
}

export interface ChatResult {
  answer: string | null
  engine: string
  fallback: boolean
}

export interface FocusBucket {
  count: number
  minutes: number
}

export interface FocusStats {
  today: FocusBucket
  week: FocusBucket
  total: FocusBucket
  recent: { text: string; at: string }[]
}

export interface Homework {
  id: number
  course: string
  title: string
  detail: string
  due_date: string
  priority: 'low' | 'normal' | 'high'
  status: 'todo' | 'doing' | 'done'
  overdue: boolean
  days_left: number
  created_at: string | null
  done_at: string | null
  points_earned?: number
}

export interface HomeworkCourse {
  course: string
  total: number
  todo: number
  done: number
  overdue: number
}

/** 作业科目选项：来自「我的课程」，并补充仅在作业里出现过的科目。 */
export interface HomeworkSubject {
  name: string
  total: number
  todo: number
  done: number
  overdue: number
  from_course: boolean
  from_homework: boolean
}

export interface HomeworkImportItem {
  course: string
  title: string
  due_date: string
  detail: string
  priority: string
  source_file?: string
}

export interface HomeworkImportPreview {
  items: HomeworkImportItem[]
  errors: { filename: string; row: number | null; message: string }[]
}

export interface HomeworkData {
  items: Homework[]
  courses: HomeworkCourse[]
  subjects: HomeworkSubject[]
  summary: {
    total: number
    todo: number
    doing: number
    done: number
    overdue: number
    this_week: number
  }
}

export interface TodayTask {
  id: number
  title: string
  kind: 'task' | 'homework'
  goal_id?: number
  goal_title?: string
  milestone?: string
  course?: string
  due: string
  priority?: string
  status: string
  overdue: boolean
  due_today: boolean
  est_hours?: number
}

export interface TodayData {
  date: string
  tasks: TodayTask[]
  homeworks: TodayTask[]
  focus: { count: number; minutes: number }
  counts: {
    task_overdue: number
    task_today: number
    hw_overdue: number
    hw_today: number
  }
}

export interface Exam {
  id: number
  subject: string
  title: string
  exam_date: string
  target_score: number
  actual_score: number | null
  note: string
  days_left: number
  passed: boolean
  gap: number | null
  status: 'upcoming' | 'past' | 'scored'
  created_at: string | null
  recorded_at: string | null
  points_earned?: number
}

export interface ExamData {
  items: Exam[]
  summary: {
    total: number
    upcoming: number
    scored: number
    passed: number
    avg_gap: number
    achievement: number
  }
}

export interface WeeklyReport {
  week_start: string
  week_end: string
  generated_at: string
  stats: {
    active_days: number
    task_done: number
    evals: number
    focus_count: number
    focus_minutes: number
    homework_done: number
    exams_scored: number
    points: number
    total_logs: number
  }
  daily: { date: string; count: number }[]
  highlights: string[]
}

