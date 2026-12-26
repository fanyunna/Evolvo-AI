# 知了计划（Evolve AI）· 大学生 AI 个人成长助手

《软件项目管理》课程项目 —— 前后端分离的可运行实现（v2）。

原型（纯前端演示版）在 `../evolve-ai/`，本目录是接入数据库与真实接口的实现。

## 2026-12-19 突击复习划重点

- **突击复习 · 划重点**：我的课程新增「突击复习」标签页，勾选多份资料（≤10 份）后一键生成一份结构化重点文档：**核心考点**（带页码/片段出处）、**必背清单**、**易混点**和跨资料的**复习建议**；可填写突击目标、选择速览/标准/详尽三档深度。新增 `POST /api/courses/{course_id}/cram/generate`（复用资料解析与切片缓存，不落库）；有模型时逐份提炼并给出来源出处，无模型或调用失败自动按词频规则降级；生成的文档可导出 **Markdown**、导出 **PDF**（打印页另存），也可一键存入「笔记感悟」（内容过长时自动拆分为多篇笔记）。
- **复习题支持 5 种题型**：期末复习题从单一选择题扩展为 **选择题 / 判断题 / 填空题 / 简答题 / 实验题**，出题时按资料内容自动混合（可在出题面板勾选限定题型）。客观题按选项索引判分，主观题由模型给出**采分关键词**、按命中率自动判分（填空要求全命中，简答/实验 ≥60%），并展示命中采分点；引用溯源、原文审核、错题本、批量作答、变式题、Markdown/PDF 导出全部适配多题型。数据模型新增 `kind/answer_text/keywords` 三列（幂等迁移，老题默认选择题），`POST /review/generate` 增加可选 `kinds` 参数，作答接口兼容 `choice`（客观）与 `answer`（主观）。

## 2026-12-18 答辩反馈修订

- **品牌统一**：产品主名称由“知伴”更新为 **知了计划**（代码层标识仍为 Evolve AI），首页、登录页、侧边栏、文档与构建产物同步更新；
- **我的课程 · 多模态笔记（笔记感悟）**：新增 `course_notes` 表与「笔记感悟」标签页，复习知识点时可上传自己的 PNG/JPEG 图片（每篇最多 4 张、单张 ≤5 MB）、写笔记与感悟，支持编辑/移除图片；可点「AI 识图」调用支持图片输入的模型把图片整理为可编辑草稿（未配置模型或调用失败时给出友好提示，仍可手动记录）。相关接口：`GET/POST /api/courses/{course_id}/notes`、`PUT/DELETE /api/courses/{course_id}/notes/{note_id}`、`GET /api/courses/{course_id}/notes/{note_id}/images/{image_id}`、`POST /api/courses/{course_id}/notes/recognize`；删除课程或备份恢复同步处理笔记；
- **做题笔记与错题记录**：`course_notes` 增加可空 `practice_id`，每道复习题可在做题卡片或结果弹窗写图文做题笔记（错因、思路、感悟、自己的图片，复用 AI 识图），接口 `GET/PUT/DELETE /api/courses/{course_id}/practice/{practice_id}/note`；题目列表返回笔记，错题与作答记录显示每次作答的我的选择、正确答案、信心、是否参考提示与下次复习日；题库 / 错题本导出（Markdown / PDF）一并包含做题笔记与图片；
- **计划只向前调整**：移除“恢复到旧版本”接口与前端入口，不再保存可回退快照；计划调整记录改为只读的「调整记录」，不支持退回上一版本，强调制定计划是为了克服拖延、聚焦执行；锁定任务与已完成任务保护、调整预览、版本冲突校验保持不变。

## 2026-12-16 界面与逻辑更新

- **视觉重做**：主界面改为暖纸色 + 墨绿/陶土色的编辑式学习工作台，去掉主流程中的紫色渐变与表情符号；
- **我的课程工作台**：拆分为「资料库 / 问答与诊断 / 学习记录 / AI 辅导」四个标签页，新增骨架屏、提示气泡、原文出处手风琴与诊断结果弹窗；
- **首页 AI 指挥台**：输入问题后直接调用 `/api/ai/chat`，显示回答与当前引擎；未配置 Key 时明确退回本地规则；
- **登录页**：新增三张核心学习闭环轮播卡片，统一“知了计划（Evolve AI）”品牌；
- **画像与积分口径**：目标分析与路线生成只读取已确认画像事实；成长分析与周报共用 `compute_points()`；
- **默认模型**：更新为 DeepSeek 官方当前推荐的 `deepseek-flash`。

### 学习计划与期末复习升级（同日）

- **目标澄清**：把「新建目标」改为 4 步澄清向导：想解决什么 → 当前基础 → 验收标准与时间 → 确认；回答写入目标分析并成为路线生成依据；
- **计划调整中心**：调整前先生成预览，展示任务日期/时长变化、受保护任务和容量余量；支持锁定任务、已完成任务自动保护、确认后应用，以及只读查看计划调整记录（计划只向前调整，不提供旧版本回退）；
- **期末复习题库**：支持选择多份课程资料一次生成 3–10 道复习题，逐题校验原文引文后入库；答错后可生成同考点变式题；
- **批量作答与错题本**（2026-12-17）：复习题改为「全部选完后一次提交」，新增 `POST /api/courses/{course_id}/practice/answer-batch` 批量作答接口（逐题独立提交、部分成功，某题版本冲突不影响其他题）；生成的题全部进题库，答错的题自动进入「错题本」筛选，题库接口每题返回 `wrong_count` / `attempt_count` / `ever_wrong` 统计；
- **题库 / 错题本导出**（2026-12-17）：复习题库支持按「全部 / 错题本 / 待复习 / 已掌握」范围一键导出。新增 `GET /api/courses/{course_id}/practice/export?scope=` 返回含正确答案、解析、原文出处、掌握度与作答历史的完整数据；前端可导出 **Markdown**（`.md` 文件直接下载）或 **PDF**（排版打印页另存为 PDF，零第三方依赖、中文友好）；
- **进阶 RAG 检索**（2026-12-17）：课程资料问答从关键词检索升级为 Advanced RAG（`backend/app/rag.py`）——**切片缓存**（同一文件进程内只解析一次，删除时自动清理）、**Query 改写**（把问题扩展成多个检索式，缓解「汽车/车辆」同义漏检）、**多路召回**（多检索式合并打分）、**LLM 重排**（对候选片段按语义相关性重排，缓解固定取前 N 块漏检）。全程复用现有 DeepSeek、零新增依赖；任一增强步骤失败静默降级到基础检索；重排只筛选既有片段、不改 id，引用角标溯源硬校验保持不变。出题/复习集链路只用「缓存 + 基础检索」，避免多余 LLM 调用；
- **导航与流程收口**：侧边栏合并为 8 个核心入口，「学习计划」内部统一承载“目标澄清 / 路线与调整”，「我的课程」收成“资料库 / 笔记感悟 / 期末复习 / 学习记录”四步。

### AI 对话历史与移动端（追加）

- **对话历史持久化**：新增 `ai_chat_messages` 表与 `GET/DELETE /api/ai/messages`；AI 对话切换页面或刷新后仍保留，每个账号保留最近 200 条，最近 12 条会作为上下文传给 DeepSeek；规则模式按问题意图回答（逾期、新计划、进度、专注、课程出题等），不再把所有问题都答成同一句提醒，也支持“刚才/上一条/继续”的基础指代；
- **自动定位最新回答**：发送问题、收到回答或打开对话时，AI 学伴面板会自动滚动到底部；
- **StudyZone 风格界面**：主视觉改为蓝白渐变、浅蓝画布、白色卡片和蓝青主按钮，保留清晰的数据层级与目标澄清向导；
- **手机端适配**：≤1180px 时右侧 AI 学伴改为全高抽屉，右下角提供“AI 学伴”悬浮入口；课程、学习计划、计划调整、目标向导和题库均在窄屏下改为单列/双列自适应布局。
- **期末题库离线出题**。未配置 DeepSeek 或模型调用失败时，系统从勾选的题型中生成本地支持的选择、判断和填空题，并标明来源。仅勾选本地不支持的题型时会提示修改选择，不写入其他题型。

## 本次更新（2026-12-14）

根据课程使用反馈做了三处增强，保持原有页面结构与视觉风格：

- **我的课程 · 本地资料**：支持一次选择多个本地文件批量导入（前端按每批 ≤10 个、≤35 MB 分片；单文件 ≤20 MB、单次 ≤20 个 / 60 MB），显示进度并汇总失败原因；原单文件接口保留兼容。新增 `POST /api/courses/{course_id}/files/batch`。
- **AI 认知中心**：移除写死的演示文件（原「简历_小林.pdf」「学习笔记_第3周.md」等），改为真正从本地选择简历 / 笔记 / 项目资料并真实抽取正文；未配置大模型时用本地规则从原文诚实提取，配置 `DEEPSEEK_API_KEY` 后自动调用 DeepSeek 分析，失败自动降级，并可随时「重新分析」。资料通过 `document_id` 关联画像事实，重新分析 / 删除资料会同步维护事实。新增 `GET/POST /api/profile/documents`、`POST /api/profile/documents/{id}/reanalyze`、`POST /api/profile/reanalyze`、`DELETE /api/profile/documents/{id}`。
- **作业分类**：筛选下拉、科目概览、新增 / 编辑作业的科目选项与「我的课程」同步（没有作业的课程也会出现）；「分类导入作业」支持一次选择多个 JSON / CSV / XLSX / XLS 文件，解析预览、逐行错误提示、把非课程科目映射到我的课程后按 100 项 / 批导入。`GET /api/homeworks` 新增 `subjects`，新增 `POST /api/homeworks/import/preview`（原 `POST /api/homeworks/import` 保持兼容）。

## 技术栈

| 层 | 技术 | 说明 |
|---|---|---|
| 前端 | React 18 + TypeScript + Vite 5 | 手写 CSS 设计系统（变量 + 组件类），未引入 Tailwind |
| 后端 | FastAPI + SQLAlchemy 2.0 | 自动生成 OpenAPI 文档 |
| 数据库 | SQLite（可切 PostgreSQL） | 27 张表，外键 + 级联删除 |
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
- **数据备份与恢复**。新版 JSON 备份使用稳定编号合并学习记录。备份包括学习画像、目标与历史路线、成果、排程、课程资料、笔记、练习、词书、作业、考试和专注记录。账号密码、密钥、AI 对话历史与认知中心上传的原始资料不在备份范围内。
- **深色模式**：设置页切换，CSS 变量整体覆盖，选择保存在本机。
- **学习工具闭环**：词书页提取生词后可一键生成 7 天艾宾浩斯复习计划（1/2/4/7 天间隔），
  落成真正的目标+路线+任务，因此能进入任务工作台、被番茄钟绑定、完成后数据回流成长分析——
  把原本孤立的「词书导出」接进了成长闭环。另外还有应用导航（24 个常用学习站点）与日历导出。
- **有据学习与可解释调度**（借鉴开源调研）：课程问答正文里的 `[1][2]` 是可点角标，点击直接跳到
  原文件对应页；今日页每条待办显示「排期理由」，并用近 7 天负荷柱状图给出降载建议；
  设置页有「系统自检」一键检查数据库、数据表、AI 引擎与文件解析依赖；目标澄清第 2 步可做
  **3 题基线小测**自动判断起点（规则题库兜底，无 Key 也能用），完成写 ProgressLog；
  题库掌握度从"待复习/已掌握"二分升级为**未接触/已接触/练习中/已掌握**四态，
  看提示答对不升级、连续作答未独立通过停留在练习中。
- **本地资料与批量导入**：我的课程支持一次选择多个本地文件批量导入课程资料；
  「作业分类」的科目选项与「我的课程」同步，并支持一次选择多个 JSON / CSV / XLSX / XLS 文件预览后批量导入作业。
- **AI 认知中心真实资料解析**：上传本地简历 / 笔记 / 项目资料后真实抽取正文（PDF/DOCX/PPTX/TXT/MD/CSV）；
  未配置大模型时用本地规则提取，配置 Key 后由 DeepSeek 归纳为待确认画像事实，可逐条确认或重新分析。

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

已有数据时，请先停服并复制 `backend/evolve.db` 或 `EVOLVE_DB` 指向的数据库，再启动新版。首次运行会自动迁移旧库。若同一目标存在版本号相同的多条路线，编号最小的一条保留在原目标，其余各自归入名称带“恢复路线”的目标，原有任务、成果和调整记录保留。

从旧版 JSON 导入后请核对同名课程。旧文件缺少稳定编号，历史上曾复用编号的同名课程可能难以区分。导入遇到无效任务日期、缺失的关联或同一目标下重复的路线版本时，会撤销本次导入。

连续导入新版备份时，目标及其路线、作业、考试、课程和笔记会检查备份来源、导出时间和上次导入的内容。同一来源的较新文件可以更新从前次备份导入且本地未改动的条目。本地与来源都改过时优先保留本地版本，设置页会提示保留的数量。路线按整个目标判断，更新后请刷新已打开的工作台。旧文件缺少可验证标识时只保守合并，迁移到空账号建议直接使用最新的完整备份。

学习任务合并结算状态时会保留本地编辑的标题和正文。若练习或词书在两个设备上各自产生不同的作答历史，导入会保留本地进度和对应的作答记录。建议先导出本地备份，再合并其他设备的文件。

调整计划时，已提交过成果的任务即使重新打开也会保留。顺延会将逾期的未完成任务（含进行中）推迟 14 天。预览会提示超出目标截止日的任务数量和最晚日期，确认前请核对。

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
├── backend/
│   ├── requirements.txt
│   ├── evolve.db              SQLite 数据（首次运行生成）
│   ├── app/
│   │   ├── main.py            FastAPI 入口、CORS、静态托管
│   │   ├── api.py             全部路由与序列化
│   │   ├── models.py          27 张表的 ORM 定义
│   │   ├── schemas.py         请求体校验
│   │   ├── security.py        JWT + 密码哈希
│   │   ├── ai_engine.py       规则引擎（四个函数）
│   │   └── seed.py            演示数据
│   └── tests/test_api.py      24 条接口用例
└── frontend/
    └── src/
        ├── App.tsx            外壳、导航、路由、AI 助手面板
        ├── lib/api.ts         接口封装
        ├── lib/types.ts       与后端字段对齐的类型
        ├── components/        Icon、图表、Modal、Toast
        └── pages/             18 个页面（今日视图、作业分类、考试、周报、单词卡片、深色模式等）
```

## 数据模型（27 张表）

| 表 | 关键字段 | 说明 |
|---|---|---|
| users | email, name, password_hash | 账号 |
| user_profiles | school, major, grade, skills, interests, weekly_hours | 画像主体 |
| profile_facts | key, value, source, confirmed | **画像事实：带来源与确认状态** |
| goals | title, deadline, analysis, feasibility | 目标与可行性分析结果 |
| plans | goal_id, version | 计划版本（只向前调整，用于并发校验） |
| plan_adjustments | from_version, to_version, items | **调整记录（只读留痕，不保存回退快照）** |
| milestones | plan_id, start_date, end_date | 阶段 |
| tasks | criteria, est_hours, due_date, status | 任务与完成标准 |
| submissions | content, file_name | 成果 |
| evaluations | score, results, advice | 逐条判定结果 |
| progress_logs | user_id, type, text | 进度日志：连续天数与热力图的数据源 |
| homeworks | user_id, course, title, due_date, priority, status | **作业分类**：按科目分组、状态流转、完成回流积分 |
| exams | user_id, subject, exam_date, target_score, actual_score | **考试与成绩**：目标分/实际分/达成率，记录结果 |
| course_notes | course_id, practice_id, title, content, images | **多模态笔记**：通用知识点感悟或某道题的做题/错题笔记，含自己的复习图片（PNG/JPEG base64） |

## 接口清单

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | /api/auth/register | 注册 |
| POST | /api/auth/login | 登录，返回 JWT |
| GET | /api/auth/me | 当前用户 + 画像 |
| PUT / PATCH | /api/profile | PUT 更新全部画像字段。PATCH 只保存传入的字段，可显式传空字符串或空列表清空相应值 |
| POST/PATCH/DELETE | /api/profile/facts/{id} | 画像事实的增改删与确认 |
| GET/POST | /api/goals | 目标列表 / 创建（含可行性分析） |
| POST | /api/goals/{id}/plan | 生成成长路线（确认后调用） |
| GET | /api/goals/{id}/plan | 读取路线（含版本历史） |
| GET | /api/goals/{id}/plan/suggestions | 获取调整建议 |
| POST | /api/goals/{id}/plan/preview | 传入 `keys` 预览具体变更，返回 `selected_keys`、`current_version`、`preview_token` |
| POST | /api/goals/{id}/plan/adjust | 将预览结果依次作为 `keys`、`expected_version`、`preview_token` 提交。应用成功版本 +1，预览缺失或过期返回 409，需重新预览 |
| PATCH | /api/tasks/{id} | 改任务状态 / 分类（body 可含 `status`、`category`） |
| POST | /api/tasks/{id}/submit | 提交成果并生成评价 |
| GET | /api/analysis | 分析看板数据（含积分/连续天数/徽章/热力图） |
| GET | /api/ai/status | 当前 AI 引擎状态（不泄露密钥） |
| POST | /api/ai/chat | AI 助手问答（模型不可用时返回 fallback 由前端本地回答） |
| POST | /api/tools/vocab | 从英文文本提取生词，生成可导入自制词书的词表 |
| POST | /api/tools/review-plan | 词表与提取原文共享 20000 字符上限。每组最多 50 词，默认生成一份 7 天计划，按新学日期安排期内复习 |
| GET | /api/goals/{id}/calendar.ics | 导出任务为 iCalendar 日历文件 |
| POST | /api/focus/session | 每次完成专注记 5 分，休息不计分，与周报一致 |
| GET | /api/focus/stats | 专注统计（今日/本周/累计番茄数与分钟数） |
| GET | /api/homeworks | 作业列表 + 按科目汇总（总数/待办/完成/逾期） |
| POST | /api/homeworks | 新增作业（科目、标题、截止日期、优先级） |
| PATCH | /api/homeworks/{id} | 编辑作业 / 改状态（完成写日志并 +10 积分） |
| DELETE | /api/homeworks/{id} | 删除作业 |
| GET | /api/today | 今日视图：任务/作业带 `reason` 排期理由，含近 7 天 `load` 负荷与降载提示 |
| GET | /api/system/doctor | 系统自检：数据库/数据表/AI 引擎/文件解析依赖逐项检查（不泄露密钥） |
| POST | /api/assessment/start | 基线评估出题（3 题，模型不可用回退规则题库） |
| POST | /api/assessment/score | 基线评分：按答对数映射四档起点并写 ProgressLog |
| GET/POST | /api/exams | 查询考试或一次创建考试与可选成绩。重试相同请求时复用 request_id |
| PATCH/DELETE | /api/exams/{id} | 成绩为 0–100 的整数，达标计 15 分。传 actual_score 为 null 清空成绩，省略则保留。DELETE 删除考试 |
| GET | /api/weekly-report | 学习周报数据（本周投入与产出） |
| GET | /api/backup | 导出当前用户的学习数据为第 2 版 JSON |
| POST | /api/restore | 合并新旧版学习备份，遇到数据冲突时整次回滚 |
| POST | /api/review/record | 记录一轮单词翻卡自测结果 |

### 本次新增接口（2026-12-14）

| 方法 | 路径 | 说明 |
|---|---|---|
| PUT | /api/courses/{course_id} | 更名时只传 `name`，服务端保留最新学习进度。未传入的字段不变 |
| POST | /api/courses/{course_id}/practice/answer-batch | 每次请求最多 50 道，页面自动分批提交。重试未确认的相同答案时沿用原 `request_id`。客观题传 `choice`，主观题传 `answer` |
| GET | /api/courses/{course_id}/practice/export?scope=all\|wrong\|review\|mastered | 导出题库/错题本完整数据（含答案、解析、原文出处、掌握度、作答历史；含题型与采分关键词），供前端生成 Markdown / PDF |
| POST | /api/courses/{course_id}/files/batch | 批量导入课程本地资料（单文件 ≤20 MB，单次 ≤20 个 / 60 MB；单文件问题计入 `failed`，不阻断其他文件） |
| GET/POST | /api/courses/{course_id}/notes | 读取 / 新建多模态知识点笔记（知识点、感悟、自己的图片） |
| PUT/DELETE | /api/courses/{course_id}/notes/{note_id} | 编辑笔记（追加/移除图片）或删除笔记 |
| GET | /api/courses/{course_id}/notes/{note_id}/images/{image_id} | 读取笔记图片（需登录且只能访问自己的课程） |
| POST | /api/courses/{course_id}/notes/recognize | AI 识图：把上传图片整理为可编辑笔记草稿（失败时友好降级，可手动记录） |
| GET/PUT/DELETE | /api/courses/{course_id}/practice/{practice_id}/note | 读取 / 保存 / 删除某道题的做题（错题）图文笔记 |
| POST | /api/courses/{course_id}/cram/generate | 突击复习划重点：多份资料（≤10）生成结构化重点文档（核心考点/必背/易混点/复习建议，带出处），AI 提炼失败自动按词频降级，不落库 |
| GET | /api/profile/documents | 已导入资料列表（正文预览、摘要、分析引擎与关联画像事实） |
| POST | /api/profile/documents | 从本地资料抽取正文并分析（PDF / DOCX / PPTX / TXT / MD / CSV）；生成待确认事实 |
| POST | /api/profile/documents/{doc_id}/reanalyze | 用当前模型配置重新分析单份资料（无 Key 时本地规则） |
| POST | /api/profile/reanalyze | 重新分析当前用户全部已导入资料 |
| DELETE | /api/profile/documents/{doc_id} | 删除资料并清理其关联画像事实 |
| POST | /api/homeworks/import/preview | 解析 1~20 个 JSON / CSV / XLSX / XLS 作业文件，返回预览项与逐行错误 |
| GET | /api/homeworks | 原有字段不变，新增 `subjects`（我的课程 + 仅作业科目，用于筛选、概览与新增/导入） |

> 完整接口以运行后的 `/docs`（OpenAPI）为准。`POST /api/homeworks/import` 保持兼容并支持可选 `priority`。

## 测试

在项目根目录运行全套回归。后端测试入口会自动创建临时数据库，并为需要 HTTP 的用例启动临时本地服务。前端测试使用 Node.js 和 React 测试渲染器。

```bash
python -m pip install -r backend/requirements-test.txt
python -m backend.tests.run_all
cd frontend
npm ci
npm test
npm run typecheck
npm run build
```

如需单独运行现有接口冒烟测试，可在根目录启动服务，另开终端执行第二条命令。

```bash
python run.py                       # 另开一个终端
python -m backend.tests.test_api
```

接口冒烟 `test_api.py` 覆盖：注册/登录/鉴权、画像增改删、目标校验、路线生成与幂等、
任务状态流转、成果评价、计划调整与版本递增、**越权访问与数据隔离**。

本次新增/相关回归（除标注外使用隔离临时库，直接运行即可）：

```bash
python -m backend.tests.test_course_files_batch   # 课程资料批量导入
python -m backend.tests.test_profile_docs         # AI 认知资料抽取 / 规则与 LLM mock / 重分析 / 删除
python -m backend.tests.test_homework_import      # 科目同步 + 多文件导入预览/写入
python -m backend.tests.test_revision             # 角色、偏好、旧导入接口兼容
python -m backend.tests.test_learning_workflow
python -m backend.tests.test_integrity_fixes
```

> 在受限 Windows 沙箱里，部分既有测试使用的 `tempfile.TemporaryDirectory()` 可能因 0700 目录权限报错
> （与业务代码无关）；普通终端或把 `TEMP/TMP` 指向可写目录即可。需要服务的接口回归
> `test_homeworks.py` / `test_new_features.py` / `test_task_categories.py` 仍按原方式先启动 `run.py`。

## AI 双引擎：规则引擎 + DeepSeek 大模型

AI 能力在 `backend/app/ai_engine.py`，四个主函数签名不变，业务层无需改动：

```python
analyze_goal(...)          # 目标可行性分析
build_plan_blueprint(...)  # 生成阶段与任务
evaluate_submission(...)   # 按完成标准评价成果
suggest_adjustments(...)   # 给出计划调整建议
answer_question(...)       # AI 助手自由问答（新增）
```

**默认（演示模式）**：不配置 Key 时全部走本地规则引擎，输出确定性、可复现，功能完整可用。

**接入 DeepSeek（实时模式）**：只需在 `backend/.env` 里写一行 `DEEPSEEK_API_KEY=你的密钥` 并重启，
无需改任何代码。密钥从 `backend/.env.example` 复制而来，到 DeepSeek 开放平台注册并创建 API Key：
<https://platform.deepseek.com>（支持手机号/微信登录，新用户有免费额度，课程演示足够）。
默认模型为 `deepseek-flash`，可选配 `DEEPSEEK_MODEL`（如 `deepseek-v4-pro`）。
注意：旧的 `deepseek-chat` / `deepseek-reasoner` 官方已标注 2026-07 弃用，不建议新项目使用。

**降级设计**：大模型只负责"内容与判断"，规则引擎负责"结构与合法性"。模型输出会经过
严格校验（数组长度、字段类型、取值范围），任何一环失败（无 Key / 超时 / 输出非法）
都自动回退到规则结果，不会让功能中断。模型调用封装在 `backend/app/llm.py`，
标准库实现，零新增依赖。密钥只留在服务端，不会下发到前端。

## 已知边界（写文档时要如实写）

1. **我的课程 → 本地资料**只保存原文件，不做自动文本抽取；**AI 认知中心**上传的资料会真实抽取正文
   （PDF / DOCX / PPTX / TXT / MD / CSV），扫描版 PDF 需先做 OCR。任务成果提交仍只存文本与文件名。
2. 未配置 Key 时为规则引擎，输出确定性但不懂语义；配 Key 后为 DeepSeek 大模型，需联网且消耗额度。
   AI 认知中心在未配置 Key 时只从原文抽取明确写出的字段，并明确提示「本地规则」；不会编造经历或技能。
3. 数据库为 SQLite，单文件、无并发压力设计；换 PostgreSQL 需改 `db.py` 一行连接串。
4. 无刷新令牌，JWT 有效期 7 天，过期需重新登录。
5. 未接入对象存储，成果只存文本说明；AI 认知中心上传的资料与正文也未纳入 `/api/backup` 备份范围。

## 下一步

- 换 PostgreSQL + Alembic 迁移
- 真实文件上传与文本抽取
- 提示词工作流 + 输出结构校验（后端已有拦截点：`api.py` 的 submit）
- 前端补 E2E 测试（Playwright）
