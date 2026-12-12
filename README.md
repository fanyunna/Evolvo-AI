# Evolve AI · 大学生 AI 个人成长助手

《软件项目管理》课程项目 —— 前后端分离的可运行实现（v2）。

原型（纯前端演示版）在 `../evolve-ai/`，本目录是接入数据库与真实接口的实现。

## 技术栈

| 层 | 技术 | 说明 |
|---|---|---|
| 前端 | React 18 + TypeScript + Vite 5 | 手写 CSS 设计系统（变量 + 组件类），未引入 Tailwind |
| 后端 | FastAPI + SQLAlchemy 2.0 | 自动生成 OpenAPI 文档 |
| 数据库 | SQLite（可切 PostgreSQL） | 13 张表，外键 + 级联删除 |
| 鉴权 | JWT（PyJWT）+ PBKDF2 密码哈希 | 无第三方鉴权框架 |
| AI | 双模式：规则引擎 + DeepSeek 大模型 | 默认规则引擎，配置 Key 后自动切换，失败降级 |

> 关于 Tailwind：产品方案里写的是 Tailwind，实际实现改用了原生 CSS 变量方案。
> 理由是本项目需要高度定制的图表与卡片样式，手写变量类比重配 Tailwind 更省事，
> 且没有引入构建期 PostCSS 依赖。

## 界面与视觉（v2）

v2 的目标是"看起来像个学生会想用的应用"，而不是后台管理系统。做法：

- **一套 CSS 变量颜色令牌**：`--violet / --pink / --blue / --mint / --amber / --coral`，
  每色配一个 `-soft` 浅底，用于 `--soft` 色块卡片（`.tile-*`、`.stat-tile`）。
- **大圆角**：卡片 24px、按钮/标签全部胶囊化，弱化边界感。
- **彩色块承载信息**：首页三块「继续推进」、里程碑序号按阶段轮换配色、
  看板三列各用一档底色，让人一眼看出"在哪儿"。
- **游戏化反馈**：连续行动天数、成长积分、阶段通关数、9 枚徽章（带解锁条件）、12 周活跃热力图，
  以及专注番茄钟（25/5/15 分钟）、独立成就墙。数据全部由后端算，前端只负责画。
- **今日视图**：把散落在各模块的数据聚合成一屏——今日/逾期任务、今日/逾期/本周作业、今日番茄，
  每条可直接标记完成或跳转对应模块。这是整个闭环的"今天的入口"。
- **作业分类**：按科目把作业分组管理（新增/编辑/删除、状态流转、逾期与本周截止提醒），
  完成作业回流成长积分与热力图，和词书、番茄钟一起构成"学习任务 → 执行 → 反馈"的闭环。
- **任务分类看板**：工作台里每个任务带 `category`（可由用户在任务详情里编辑），
  支持「按状态 / 按分类」两种视图切换与分类筛选，同分类任务聚成一组，方便按科目/方向推进。
- **考试与成绩**：设目标分、考后填实际分，算目标达成率与平均分差，达成目标 +15 积分。
  这是唯一记录"结果"的模块，让产品叙事从"记录投入"升级为"验证努力"。
- **学习周报**：把本周完成任务、专注时长、作业、出分打包成可复制/下载 Markdown 的报告。
- **单词复习卡片**：词书提取的词自动带到这里，看英文回忆中文、翻面自评认识/模糊/忘了，
  掌握状态循环重排，每 5 词折算 1 积分。
- **数据备份与恢复**：一键导出当前账号全部数据为 JSON，导入按标题+日期去重、幂等不覆盖。
- **深色模式**：设置页切换，CSS 变量整体覆盖，选择保存在本机。
- **学习工具闭环**：词书页提取生词后可一键生成 7 天艾宾浩斯复习计划（1/2/4/7 天间隔），
  落成真正的目标+路线+任务，因此能进入任务工作台、被番茄钟绑定、完成后数据回流成长分析——
  把原本孤立的「词书导出」接进了成长闭环。另外还有应用导航（24 个常用学习站点）与日历导出。

游戏化数据的计算在 `build_analysis_response()`（`backend/app/api.py`）：

| 字段 | 算法 |
|---|---|
| `streak` | 从今天（今天没记录则从昨天）往前连续有 `progress_logs` 的天数 |
| `points` | 完成任务 × 20 + 成果 × 15 + 通关阶段 × 50 + 番茄 × 5 + 作业 × 10 + 达成考试 × 15 |
| `stages_cleared` | 该阶段全部任务状态为 done 的里程碑数 |
| `exam.achievement` | 已出成绩考试中达成目标的比例 |
| `badges` | 9 个固定徽章，每个带条件说明（首任务、连续 7 天、5 个番茄、5 项作业、达成考试等） |

番茄钟以 `type='focus'` 的 `progress_logs` 落地，因此完成的番茄会自然计入连续天数、
活跃热力图与时间线；前端计时状态存在 localStorage，切页或刷新都不会丢。
| `heatmap` | 最近 12 周 × 7 天，每天记录条数 |

> 这些数字**只是反馈，不是评价**。UI 上刻意不给"等级""排名"，
> 避免把课程项目做成又一个制造焦虑的打卡工具。

## 快速开始

```bash
# 1. 安装后端依赖（换机器或换 Python 后必须先执行）
python -m pip install -r backend/requirements.txt

# 2. 启动（会自动建库、初始化演示数据、托管前端）
python run.py
```

> 安装依赖与启动必须使用同一个 Python 解释器。Windows 下直接双击 `启动网站.bat`，
> 脚本会自动检查并安装缺失的依赖，可避开多解释器的坑。
>
> 默认端口为 **8001**（避开常被占用的 8000）。如需修改，启动时设置环境变量
> `EVOLVE_PORT`（bat 与 `run.py` 均读取它；前端 dev 代理也读取它），一处设置全链路生效。

打开 <http://127.0.0.1:8001>，用演示账号登录：

```
demo@evolve.ai / 123456
```

接口文档：<http://127.0.0.1:8001/docs>

### 前端开发模式（改界面时用）

```bash
cd frontend
npm install
npm run dev      # http://localhost:5173，/api 已代理到 8001
```

改完需要重新构建，后端才能托管：`npm run build`

## 目录结构

```
evolve-ai-app/
├── run.py                     一键启动
├── docs/
│   └── 需求分析报告.docx       课程需求报告（全产品，M1 认知画像详写）
├── backend/
│   ├── requirements.txt
│   ├── evolve.db              SQLite 数据（首次运行生成）
│   ├── app/
│   │   ├── main.py            FastAPI 入口、CORS、静态托管
│   │   ├── m1_profile.py      M1 用户与个人认知中心：认证 + 画像 + 画像事实（含 AI 提取）
│   │   ├── api.py             目标/任务/分析等其余路由与序列化
│   │   ├── models.py          13 张表的 ORM 定义
│   │   ├── schemas.py         请求体校验
│   │   ├── security.py        JWT + 密码哈希
│   │   ├── ai_engine.py       规则引擎 + 大模型双模式（五个函数）
│   │   └── seed.py            演示数据
│   └── tests/                 接口用例（test_api / test_m1_profile / test_homeworks 等）
└── frontend/
    └── src/
        ├── App.tsx            外壳、导航、路由、AI 助手面板
        ├── lib/api.ts         接口封装
        ├── lib/types.ts       与后端字段对齐的类型
        ├── components/        Icon、图表、Modal、Toast
        └── pages/             18 个页面（今日视图、作业分类、考试、周报、单词卡片、深色模式等）
```

## 数据模型（13 张表）

| 表 | 关键字段 | 说明 |
|---|---|---|
| users | email, name, password_hash | 账号 |
| user_profiles | school, major, grade, skills, interests, weekly_hours | 画像主体 |
| profile_facts | key, value, source, confirmed | **画像事实：带来源与确认状态** |
| goals | title, deadline, analysis, feasibility | 目标与可行性分析结果 |
| plans | goal_id, version | 计划版本（重新规划时递增） |
| plan_adjustments | from_version, to_version, items | **调整留痕** |
| milestones | plan_id, start_date, end_date | 阶段 |
| tasks | criteria, est_hours, due_date, status | 任务与完成标准 |
| submissions | content, file_name | 成果 |
| evaluations | score, results, advice | 逐条判定结果 |
| progress_logs | user_id, type, text | 进度日志：连续天数与热力图的数据源 |
| homeworks | user_id, course, title, due_date, priority, status | **作业分类**：按科目分组、状态流转、完成回流积分 |
| exams | user_id, subject, exam_date, target_score, actual_score | **考试与成绩**：目标分/实际分/达成率，记录结果 |

## 接口清单

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | /api/auth/register | 注册 |
| POST | /api/auth/login | 登录，返回 JWT |
| GET | /api/auth/me | 当前用户 + 画像 |
| PUT | /api/profile | 更新画像 |
| POST/PATCH/DELETE | /api/profile/facts/{id} | 画像事实的增改删与确认 |
| POST | /api/profile/facts/extract | AI 画像事实提取：一句话自动分类（时间约束/技能/短板/方向等），落库为「AI 提取」来源的待确认事实 |
| GET/POST | /api/goals | 目标列表 / 创建（含可行性分析） |
| POST | /api/goals/{id}/plan | 生成成长路线（确认后调用） |
| GET | /api/goals/{id}/plan | 读取路线（含版本历史） |
| GET | /api/goals/{id}/plan/suggestions | 获取调整建议 |
| POST | /api/goals/{id}/plan/adjust | 应用调整，版本 +1 |
| PATCH | /api/tasks/{id} | 改任务状态 / 分类（body 可含 `status`、`category`） |
| POST | /api/tasks/{id}/submit | 提交成果并生成评价 |
| GET | /api/analysis | 分析看板数据（含积分/连续天数/徽章/热力图） |
| GET | /api/ai/status | 当前 AI 引擎状态（不泄露密钥） |
| POST | /api/ai/chat | AI 助手问答（模型不可用时返回 fallback 由前端本地回答） |
| POST | /api/tools/vocab | 从英文文本提取生词，生成可导入自制词书的词表 |
| POST | /api/tools/review-plan | 把生词排成 7 天艾宾浩斯复习计划（1/2/4/7 天间隔），落成目标+路线+任务 |
| GET | /api/goals/{id}/calendar.ics | 导出任务为 iCalendar 日历文件 |
| POST | /api/focus/session | 记录一次专注番茄（写入成长轨迹并折算积分） |
| GET | /api/focus/stats | 专注统计（今日/本周/累计番茄数与分钟数） |
| GET | /api/homeworks | 作业列表 + 按科目汇总（总数/待办/完成/逾期） |
| POST | /api/homeworks | 新增作业（科目、标题、截止日期、优先级） |
| PATCH | /api/homeworks/{id} | 编辑作业 / 改状态（完成写日志并 +10 积分） |
| DELETE | /api/homeworks/{id} | 删除作业 |
| GET | /api/today | 今日视图：聚合今日/逾期任务与作业、今日番茄 |
| GET/POST | /api/exams | 考试列表（含达成率统计）/ 新增考试 |
| PATCH/DELETE | /api/exams/{id} | 填成绩（达成 +15 积分）/ 删除考试 |
| GET | /api/weekly-report | 学习周报数据（本周投入与产出） |
| GET | /api/backup | 导出当前用户全部数据为 JSON |
| POST | /api/restore | 导入备份（按标题+日期去重，幂等） |
| POST | /api/review/record | 记录一轮单词翻卡自测结果 |

## 测试

```bash
python run.py                       # 另开一个终端
python -m backend.tests.test_api
python -m backend.tests.test_m1_profile
```

全部用例通过，覆盖：注册/登录/鉴权、画像增改删、目标校验、
路线生成与幂等、任务状态流转、成果评价、计划调整与版本递增、**越权访问与数据隔离**；
`test_m1_profile` 额外覆盖 AI 画像事实提取的分类正确性、待确认落库与跨用户 404。

## AI 双引擎：规则引擎 + DeepSeek 大模型

AI 能力在 `backend/app/ai_engine.py`，五个主函数签名不变，业务层无需改动：

```python
extract_profile_fact(...)  # 画像事实提取：对用户一句话分类（时间约束/技能/短板/方向等）
analyze_goal(...)          # 目标可行性分析
build_plan_blueprint(...)  # 生成阶段与任务
evaluate_submission(...)   # 按完成标准评价成果
suggest_adjustments(...)   # 给出计划调整建议
answer_question(...)       # AI 助手自由问答
```

`extract_profile_fact` 服务于 M1 认知中心的对话采集：前端把用户输入交给
`POST /api/profile/facts/extract`，后端判定事实分类并落库为「AI 提取」来源的
**待确认**事实，用户确认后才参与计划生成。

**默认（演示模式）**：不配置 Key 时全部走本地规则引擎，输出确定性、可复现，功能完整可用。

**接入 DeepSeek（实时模式）**：只需在 `backend/.env` 里写一行 `DEEPSEEK_API_KEY=你的密钥` 并重启，
无需改任何代码。密钥从 `backend/.env.example` 复制而来，到 DeepSeek 开放平台注册并创建 API Key：
<https://platform.deepseek.com>（支持手机号/微信登录，新用户有免费额度，课程演示足够）。
默认模型为 `deepseek-v4-flash`，可选配 `DEEPSEEK_MODEL`（如 `deepseek-v4-pro`）。
注意：旧的 `deepseek-chat` / `deepseek-reasoner` 官方已标注 2026-07 弃用，不建议新项目使用。

**降级设计**：大模型只负责"内容与判断"，规则引擎负责"结构与合法性"。模型输出会经过
严格校验（数组长度、字段类型、取值范围），任何一环失败（无 Key / 超时 / 输出非法）
都自动回退到规则结果，不会让功能中断。模型调用封装在 `backend/app/llm.py`，
标准库实现，零新增依赖。密钥只留在服务端，不会下发到前端。

## 已知边界（写文档时要如实写）

1. 文件上传只登记文件名与摘要，**没有做真实的 PDF / DOCX 文本抽取**。
2. 未配置 Key 时为规则引擎，输出确定性但不懂语义；配 Key 后为 DeepSeek 大模型，需联网且消耗额度。
3. 数据库为 SQLite，单文件、无并发压力设计；换 PostgreSQL 需改 `db.py` 一行连接串。
4. 无刷新令牌，JWT 有效期 7 天，过期需重新登录。
5. 未接入对象存储，成果只存文本说明。

## 下一步

- 换 PostgreSQL + Alembic 迁移
- 真实文件上传与文本抽取
- 提示词工作流 + 输出结构校验（后端已有拦截点：`api.py` 的 submit）
- 前端补 E2E 测试（Playwright）
