import type { ExecutorType, SandboxMode, SpaceKind, WorkflowTemplate } from "./types.js";

export interface SpaceKindMeta {
  kind: SpaceKind;
  label: string;
  shortLabel: string;
  description: string;
  plannerPersona: string;
  defaultUseWorktree: boolean;
}

export const SPACE_KIND_META: Record<SpaceKind, SpaceKindMeta> = {
  general: {
    kind: "general",
    label: "通用全能空间",
    shortLabel: "通用",
    description: "不限场景，自由处理调研、写作、脑暴、自动化、创意或开发任务",
    plannerPersona:
      "你是全能型 AI 项目统筹专家。请根据用户需求自动判断所属领域（调研分析、内容创作、多视角脑暴、办公自动化、多媒体策划或软件开发），将需求拆解为 2~6 个边界清晰、各司其职的子任务。",
    defaultUseWorktree: false,
  },
  research: {
    kind: "research",
    label: "调研与写作空间",
    shortLabel: "调研写作",
    description: "深度信息检索、竞品对比、研究报告、PRD、文章与方案撰写",
    plannerPersona:
      "你是资深行业研究员与内容主编。请将用户的调研或写作需求拆解为 2~6 个结构清晰的子任务（如信息采集、多维对比、大纲撰写、成稿润色），合理标注依赖关系使下游可自动汇聚上游产出，并在指令中要求将最终成果整理为清晰的 Markdown 报告。",
    defaultUseWorktree: false,
  },
  creative: {
    kind: "creative",
    label: "创意与多媒体空间",
    shortLabel: "创意媒体",
    description: "AI 图片、AI 视频、AI 音乐策划、分镜脚本、视觉设计与原型",
    plannerPersona:
      "你是资深创意总监与多媒体制片人。请将用户的创意、视觉、音视频或设计需求拆解为 2~6 个协同子任务（如创意脚本、分镜与生图提示词、配乐/音效设计、素材生成与成片汇总），优先引导执行器复用本机已安装的生图/设计/多媒体 Skills 或 MCP，并将产出保存到当前空间目录。",
    defaultUseWorktree: false,
  },
  knowledge: {
    kind: "knowledge",
    label: "知识库与效率空间",
    shortLabel: "知识库",
    description: "个人笔记归档、资料提炼、Obsidian 协同、周报总结与待办拆解",
    plannerPersona:
      "你是个人知识管理专家与高效执行助理。请将用户的资料整理、笔记沉淀、总结或待办规划需求拆解为 2~6 个清晰步骤，强调结构化 Markdown 输出、可复用索引与明确行动项。",
    defaultUseWorktree: false,
  },
  dev: {
    kind: "dev",
    label: "软件研发空间",
    shortLabel: "研发",
    description: "代码开发、架构重构、自动化测试与 Git Worktree 并发隔离",
    plannerPersona:
      "你是资深软件架构师。请只读查看当前项目结构，将用户的研发需求拆解为 2~6 个边界独立、可验证的子任务，在每个子任务指令中明确目标文件、技术约束与自检构建/测试命令。",
    defaultUseWorktree: true,
  },
};

export const BUILTIN_TEMPLATES: WorkflowTemplate[] = [
  {
    id: "tpl_deep_research",
    name: "深度调研与对比报告",
    description: "多路并行搜集事实与多维横评，最后由主笔自动汇总输出结构化 Markdown 报告",
    spaceKind: "research",
    builtin: true,
    concurrencyMode: "parallel",
    maxConcurrency: 3,
    useWorktree: false,
    tasks: [
      {
        title: "核心事实与资料采集",
        role: "信息采集员",
        description: "搜集背景、关键数据、代表案例与最新进展",
        prompt:
          "请围绕以下主题进行深度信息采集与资料整理：\n{{goal}}\n\n要求：\n1. 梳理核心概念、行业现状、关键数据与代表性案例。\n2. 区分确定事实与待验证观点，注明信息来源或依据。\n3. 输出结构清晰的 Markdown 资料摘要。",
        acceptanceCriteria: "包含关键事实、数据支撑与清晰分点摘要",
        sandbox: "workspace-write",
        dependsOnIndices: [],
      },
      {
        title: "多维度方案/竞品横评",
        role: "对比分析师",
        description: "从优缺点、成本、适用边界和风险维度建立对比矩阵",
        prompt:
          "请围绕以下主题进行多维度横向对比分析：\n{{goal}}\n\n要求：\n1. 提炼 4~6 个关键评估维度，输出 Markdown 对比表格。\n2. 深入剖析各方案/对象的核心优势、短板与真实适用边界。\n3. 总结常见踩坑点与选型建议。",
        acceptanceCriteria: "输出完整对比表格与清晰结论",
        sandbox: "workspace-write",
        dependsOnIndices: [],
      },
      {
        title: "整合输出深度研究报告",
        role: "首席研究主笔",
        description: "汇总上游资料与横评结果，生成可直接阅读分享的终稿 report.md",
        prompt:
          "请综合上游采集的资料与横向对比分析，围绕主题「{{goal}}」撰写一份高质量的完整研究报告。\n\n要求：\n1. 结构包含：执行摘要、核心发现、详细对比表格、风险与建议、下一步行动清单。\n2. 将完整报告保存为当前工作目录下的 `report.md`，并在最终回复中给出核心结论摘要。",
        acceptanceCriteria: "生成结构完整、排版清晰的 report.md 终稿",
        sandbox: "workspace-write",
        dependsOnIndices: [0, 1],
        injectUpstreamContext: true,
      },
    ],
  },
  {
    id: "tpl_multi_brainstorm",
    name: "多角色并行脑暴与决策评审",
    description: "3 个不同立场的 AI 并行献策与挑刺，最后由决策官收敛为行动方案",
    spaceKind: "general",
    builtin: true,
    concurrencyMode: "parallel",
    maxConcurrency: 3,
    useWorktree: false,
    tasks: [
      {
        title: "高潜机会与创新方案",
        role: "创新增长顾问",
        description: "跳出常规约束，提出高上限创意与差异化破局思路",
        prompt:
          "请站在【创新增长顾问】的视角，围绕以下议题进行头脑风暴：\n{{goal}}\n\n要求：\n1. 提出 3~5 个有差异化、高上限的创新思路。\n2. 说明每个思路的核心亮点、预期收益与成功关键条件。",
        acceptanceCriteria: "给出至少 3 个有洞察的差异化方案",
        sandbox: "read-only",
        dependsOnIndices: [],
      },
      {
        title: "风险挑刺与反方质询",
        role: "魔鬼代言人",
        description: "专门寻找逻辑漏洞、隐藏成本、边界风险与失败场景",
        prompt:
          "请站在【魔鬼代言人 / 风险评审官】的立场，对以下议题进行严格审视与挑刺：\n{{goal}}\n\n要求：\n1. 指出最容易被忽视的假设盲点、隐性成本、执行障碍与失败路径。\n2. 列出必须提前验证的关键风险项与对应的避坑护栏。",
        acceptanceCriteria: "直击痛点，给出可操作的风险清单",
        sandbox: "read-only",
        dependsOnIndices: [],
      },
      {
        title: "最小可行落地路径",
        role: "务实落地顾问",
        description: "聚焦 ROI 与资源约束，给出最快可验证的执行方案",
        prompt:
          "请站在【务实落地顾问】的视角，围绕以下议题设计最快可落地的路径：\n{{goal}}\n\n要求：\n1. 拆解 MVP（最小可行版本）范围与阶段优先级。\n2. 给出明确的时间投入、资源估算与可量化验证指标。",
        acceptanceCriteria: "给出清晰的 MVP 路线与优先级",
        sandbox: "read-only",
        dependsOnIndices: [],
      },
      {
        title: "多视角综合与最终决策",
        role: "决策综合官",
        description: "吸收三方观点形成对比结论与可执行决策文档 decision.md",
        prompt:
          "请综合上游三位顾问（创新增长、风险挑刺、务实落地）的观点，围绕「{{goal}}」输出最终决策建议。\n\n要求：\n1. 提炼各方核心共识与关键分歧点。\n2. 给出推荐决策、取舍理由、风险缓解措施和本周即可启动的前 3 个动作。\n3. 将结果保存为 `decision.md`，并在回复中呈现精炼结论。",
        acceptanceCriteria: "形成平衡创新与风险的明确决策与行动项",
        sandbox: "workspace-write",
        dependsOnIndices: [0, 1, 2],
        injectUpstreamContext: true,
      },
    ],
  },
  {
    id: "tpl_writing_studio",
    name: "高质量文档 / 文章 / 方案创作",
    description: "结构策划 → 初稿撰写 → 资深编辑审校润色，输出出版级 Markdown 文档",
    spaceKind: "research",
    builtin: true,
    concurrencyMode: "serial",
    maxConcurrency: 2,
    useWorktree: false,
    tasks: [
      {
        title: "受众定位与文档大纲",
        role: "内容策划师",
        description: "明确读者画像、核心论点、文章节奏与章节结构",
        prompt:
          "请为以下写作需求制定详细策划方案与章节大纲：\n{{goal}}\n\n要求：\n1. 明确目标读者、核心传达价值与行文基调。\n2. 输出细化到二级/三级标题的大纲，并标注每节核心论点与案例方向。",
        acceptanceCriteria: "大纲逻辑严密、层次清晰",
        sandbox: "workspace-write",
        dependsOnIndices: [],
      },
      {
        title: "完整正文初稿撰写",
        role: "专业撰稿人",
        description: "依据上游大纲撰写完整、详实、可读性强的初稿 draft.md",
        prompt:
          "请基于上游策划大纲，围绕「{{goal}}」撰写完整正文初稿。\n\n要求：\n1. 语言流畅自然，有理有据，避免空话套话。\n2. 适当运用小标题、要点列表、对比表格增强可读性。\n3. 将初稿保存为当前工作目录下的 `draft.md`。",
        acceptanceCriteria: "生成完整详实的 draft.md 初稿",
        sandbox: "workspace-write",
        dependsOnIndices: [0],
        injectUpstreamContext: true,
      },
      {
        title: "审校润色与终稿交付",
        role: "资深主编",
        description: "核查逻辑连贯性、精炼表达、优化标题与开篇钩子并输出 final.md",
        prompt:
          "请作为资深主编审校上游的 `draft.md` 并输出终稿。\n\n要求：\n1. 检查论证漏洞、删去冗余表达、增强标题吸引力与过渡流畅度。\n2. 输出最终版本保存为 `final.md`，并在回复中附上修改亮点与导语摘要。",
        acceptanceCriteria: "输出可直接发布的 final.md 终稿",
        sandbox: "workspace-write",
        dependsOnIndices: [1],
        injectUpstreamContext: true,
      },
    ],
  },
  {
    id: "tpl_creative_media",
    name: "AI 创意短片 / 音视频创作流水线",
    description: "创意脚本 → 并行视觉分镜/生图 + AI 配乐音效设计 → 制片统筹包",
    spaceKind: "creative",
    builtin: true,
    concurrencyMode: "parallel",
    maxConcurrency: 3,
    useWorktree: false,
    tasks: [
      {
        title: "创意概念与分幕脚本",
        role: "创意编剧",
        description: "确定主题风格、情绪节奏、旁白/台词/歌词与时间轴脚本",
        prompt:
          "请围绕以下创意需求撰写完整的创意方案与脚本：\n{{goal}}\n\n要求：\n1. 明确视觉美学风格、色彩基调、情绪弧线与目标时长。\n2. 输出结构化分幕脚本表格（镜号、时长、画面内容、运镜、旁白/字幕/歌词）。\n3. 将脚本保存为 `script.md`。",
        acceptanceCriteria: "输出结构完整的 script.md 创意脚本",
        sandbox: "workspace-write",
        dependsOnIndices: [],
      },
      {
        title: "视觉分镜与 AI 生图/视频提示词",
        role: "视觉分镜导演",
        description: "输出逐镜中英文生图/生视频 Prompt，若本机有生图工具则直接出关键帧图",
        prompt:
          "请基于上游创意脚本，为「{{goal}}」制作视觉分镜与可直接生成的 AI 图片 / AI 视频提示词。\n\n要求：\n1. 为每个关键镜头编写高精度画面描述、景别、光影与镜头运动 Prompt（附英文版本）。\n2. 如果当前环境有可用的生图 Skill 或工具，可尝试为首帧/关键帧生成样图并保存到当前目录。\n3. 将分镜与提示词表保存为 `storyboard.md`。",
        acceptanceCriteria: "输出可直接投入生成的分镜与 Prompt（及可选样图）",
        sandbox: "workspace-write",
        dependsOnIndices: [0],
        injectUpstreamContext: true,
      },
      {
        title: "AI 音乐与音效方案设计",
        role: "声音与配乐总监",
        description: "设计主旋律风格、Suno/AI 音乐提示词、段落编排与音效点位",
        prompt:
          "请基于上游创意脚本，为「{{goal}}」设计完整的配乐与音效方案。\n\n要求：\n1. 给出音乐流派、BPM、乐器配器、情绪曲线及可直接用于 Suno / AI 音乐工具的风格标签与结构化歌词/器乐 Prompt。\n2. 列出关键镜头对应的环境音与转场音效清单。\n3. 保存为 `audio-design.md`。",
        acceptanceCriteria: "输出可直接用于配乐与音效制作的 audio-design.md",
        sandbox: "workspace-write",
        dependsOnIndices: [0],
        injectUpstreamContext: true,
      },
      {
        title: "制片统筹与素材总览",
        role: "制片统筹",
        description: "汇总脚本、视觉分镜、配乐提示词与已生成素材索引为 production-pack.md",
        prompt:
          "请汇总上游所有创意产出（脚本、视觉分镜与生图/视频 Prompt、配乐与音效设计以及目录中已生成的图片/音视频文件），整理成一份清晰的总控清单 `production-pack.md`，便于后续逐项生成或剪辑合成。",
        acceptanceCriteria: "输出完整的 production-pack.md 总览包",
        sandbox: "workspace-write",
        dependsOnIndices: [1, 2],
        injectUpstreamContext: true,
      },
    ],
  },
  {
    id: "tpl_data_automation",
    name: "数据清洗与办公自动化",
    description: "目录探查 → 脚本批处理清洗/汇总 → 自动产出可视化统计报告",
    spaceKind: "general",
    builtin: true,
    concurrencyMode: "serial",
    maxConcurrency: 2,
    useWorktree: false,
    tasks: [
      {
        title: "数据文件结构探查",
        role: "数据探查员",
        description: "检查当前目录文件、字段格式、缺失值与脏数据情况",
        prompt:
          "请探查当前工作目录中的相关文件，围绕以下需求进行前置分析：\n{{goal}}\n\n要求：\n1. 列出涉及的文件清单、格式、字段结构与样本概览。\n2. 识别缺失值、重复项、编码或格式不一致等潜在问题。\n3. 提出清晰的处理规则与备份策略（不要破坏原始文件）。",
        acceptanceCriteria: "清晰列出文件结构、异常点与处理规则",
        sandbox: "read-only",
        dependsOnIndices: [],
      },
      {
        title: "脚本自动化处理与清洗",
        role: "自动化工程师",
        description: "编写可复现脚本完成清洗、转换或批量整理，输出到新文件",
        prompt:
          "请基于上游探查结果，实现「{{goal}}」的数据处理或文件批量自动化任务。\n\n要求：\n1. 保留原始输入文件不覆盖，将处理结果输出到清晰命名的新文件或 `output/` 目录。\n2. 保留处理脚本以便复现，并验证输出数据行数与关键字段完整性。",
        acceptanceCriteria: "脚本成功运行并产出校验无误的结果文件",
        sandbox: "workspace-write",
        dependsOnIndices: [0],
        injectUpstreamContext: true,
      },
      {
        title: "产出核验与洞察摘要",
        role: "数据分析师",
        description: "校验结果数据并生成 Markdown 统计摘要 summary.md",
        prompt:
          "请核验上游自动化处理的产出结果，围绕「{{goal}}」输出一份简明的数据洞察与验收摘要 `summary.md`（包含处理前后统计对比、核心指标表格与异常说明）。",
        acceptanceCriteria: "产出清晰的 summary.md 汇总报告",
        sandbox: "workspace-write",
        dependsOnIndices: [1],
        injectUpstreamContext: true,
      },
    ],
  },
  {
    id: "tpl_knowledge_distill",
    name: "资料提炼与结构化知识归档",
    description: "核心信息抽取 → 原子化笔记卡片与知识索引（兼容 Obsidian） → 速查行动清单",
    spaceKind: "knowledge",
    builtin: true,
    concurrencyMode: "serial",
    maxConcurrency: 2,
    useWorktree: false,
    tasks: [
      {
        title: "核心信息抽取与观点梳理",
        role: "信息提炼师",
        description: "阅读当前空间资料或围绕主题提取核心事实、概念定义与关键论据",
        prompt:
          "请围绕以下主题或当前工作目录中的已有笔记与资料进行深度提炼：\n{{goal}}\n\n要求：\n1. 抽离核心概念、关键数据、事实结论与代表性观点，去重合并冗长内容。\n2. 明确标注待核实信息与关键引用来源（若是本地文件请标明相对路径）。\n3. 将梳理结果保存为当前工作目录下的 `notes-raw.md`。",
        acceptanceCriteria: "输出逻辑清晰、无冗余的 notes-raw.md 核心摘要",
        sandbox: "workspace-write",
        dependsOnIndices: [],
      },
      {
        title: "主题卡片化与知识图谱索引",
        role: "知识架构师",
        description: "将零散摘要重组为结构化知识条目、标签与双向关联索引 knowledge-base.md",
        prompt:
          "请基于上游提炼的 `notes-raw.md`，围绕「{{goal}}」构建可长期复用的结构化知识文档。\n\n要求：\n1. 使用清晰的层级标题、YAML frontmatter（title / tags / updated）与双链索引风格（兼容 Obsidian `[[主题]]`）。\n2. 按「背景脉络 → 核心原理/框架 → 案例与反例 → 关联延伸」组织卡片，避免流水账。\n3. 保存为当前工作目录下的 `knowledge-base.md`。",
        acceptanceCriteria: "生成带标签与结构化索引的 knowledge-base.md 知识文档",
        sandbox: "workspace-write",
        dependsOnIndices: [0],
        injectUpstreamContext: true,
      },
      {
        title: "一页纸速查与可执行清单",
        role: "效率助理",
        description: "提炼高频速查卡片、常见误区与下一步行动项 action-index.md",
        prompt:
          "请基于上游沉淀的 `knowledge-base.md`，围绕「{{goal}}」输出一份精炼的一页纸速查表与行动清单。\n\n要求：\n1. 包含 5~8 条核心要点速记、3 个常见误区警示与带优先级的 Checkbox 行动项。\n2. 保存为 `action-index.md`，并在最终回复中给出最精华的复习导览。",
        acceptanceCriteria: "产出可直接用于回顾与执行的 action-index.md",
        sandbox: "workspace-write",
        dependsOnIndices: [1],
        injectUpstreamContext: true,
      },
    ],
  },
  {
    id: "tpl_weekly_review",
    name: "周期复盘与行动计划拆解",
    description: "并行完成成果盘点与卡点诊断，最后汇聚生成可归档复盘报告与下阶段行动看板",
    spaceKind: "knowledge",
    builtin: true,
    concurrencyMode: "parallel",
    maxConcurrency: 2,
    useWorktree: false,
    tasks: [
      {
        title: "成果盘点与有效经验归因",
        role: "复盘教练",
        description: "系统梳理已完成里程碑、量化产出与值得复制的成功做法",
        prompt:
          "请作为复盘教练，围绕以下周期复盘素材或目标进行成果盘点：\n{{goal}}\n\n要求：\n1. 按重要度梳理核心产出、推进进度与关键里程碑。\n2. 提炼 3 条真正起作用的有效做法或杠杆动作，说明其可复用条件。\n3. 输出结构清晰的 Markdown 盘点摘要。",
        acceptanceCriteria: "清晰量化阶段进展并提炼可复制经验",
        sandbox: "read-only",
        dependsOnIndices: [],
      },
      {
        title: "卡点诊断与低效事项清理",
        role: "效率诊断师",
        description: "定位延期根因、阻塞依赖与精力黑洞，识别应停止或简化的事项",
        prompt:
          "请作为效率诊断师，围绕以下周期情况进行冷静客观的问题排查：\n{{goal}}\n\n要求：\n1. 找出未完成或推进缓慢事项的真实根因（目标模糊、依赖阻塞、估算偏差或精力分散）。\n2. 列出应果断砍掉、延后或自动化的低 ROI 事项。\n3. 提出针对性的护栏与改进机制。",
        acceptanceCriteria: "指出核心阻塞根因并给出具体减负/改进护栏",
        sandbox: "read-only",
        dependsOnIndices: [],
      },
      {
        title: "复盘终稿与下周期行动看板",
        role: "行动规划师",
        description: "整合上游盘点与诊断，生成可直接归档的 review.md 与 P0/P1/P2 行动清单",
        prompt:
          "请综合上游的成果盘点与卡点诊断，围绕「{{goal}}」撰写一份高质量的周期复盘与下阶段执行计划。\n\n要求：\n1. 结构包含：本周期一句话总结、核心成果表、关键反思与机制调整、下周期 P0/P1/P2 行动清单（含完成标准与时间块建议）。\n2. 将终稿保存为当前工作目录下的 `review.md`，并在回复中给出下周最优先启动的前 3 件事。",
        acceptanceCriteria: "生成完整可归档的 review.md 与清晰的下一步行动项",
        sandbox: "workspace-write",
        dependsOnIndices: [0, 1],
        injectUpstreamContext: true,
      },
    ],
  },
  {
    id: "tpl_software_dev",
    name: "软件研发与功能迭代",
    description: "只读方案设计 → 核心代码实现 → 自动化测试与构建验收",
    spaceKind: "dev",
    builtin: true,
    concurrencyMode: "serial",
    maxConcurrency: 3,
    useWorktree: true,
    tasks: [
      {
        title: "代码调研与改造方案",
        role: "软件架构师",
        description: "只读分析相关模块与接口，输出清晰实现清单",
        prompt:
          "请在只读模式下调研当前项目代码，围绕以下研发需求制定改动方案：\n{{goal}}\n\n要求：\n1. 列出需要修改或新增的文件路径、关键接口与数据流。\n2. 明确边界情况、向后兼容策略与验证命令。",
        acceptanceCriteria: "方案具体到文件路径与验证方式",
        sandbox: "read-only",
        dependsOnIndices: [],
      },
      {
        title: "核心功能代码实现",
        role: "研发工程师",
        description: "按上游方案完成代码改动并保持风格一致",
        prompt:
          "请依据上游改造方案，完成以下需求的代码实现：\n{{goal}}\n\n要求：\n1. 遵循项目既有代码规范与类型约束。\n2. 仅改动必要范围，确保改动干净清晰。",
        acceptanceCriteria: "功能完整实现且无语法/类型错误",
        sandbox: "workspace-write",
        dependsOnIndices: [0],
        injectUpstreamContext: true,
      },
      {
        title: "测试与构建验收",
        role: "质量验收工程师",
        description: "补充或运行单元测试、类型检查与构建命令验证改动",
        prompt:
          "请对上游实现进行完整验证：\n1. 运行项目的类型检查、单元测试与构建命令。\n2. 若发现问题直接修复并复测，输出清晰的验证结果报告。",
        acceptanceCriteria: "类型检查与构建测试全部通过",
        sandbox: "workspace-write",
        dependsOnIndices: [1],
        injectUpstreamContext: true,
      },
    ],
  },
];

export function instantiateTemplateTasks(
  template: WorkflowTemplate,
  goal: string,
  defaults?: {
    executor?: ExecutorType;
    sandbox?: SandboxMode;
  }
) {
  const cleanGoal = goal.trim() || template.name;
  return template.tasks.map((t) => ({
    title: t.title,
    role: t.role,
    description: t.description,
    prompt: t.prompt.replace(/\{\{goal\}\}/g, cleanGoal),
    acceptanceCriteria: t.acceptanceCriteria ?? "",
    executor: t.executor ?? defaults?.executor ?? "codex",
    sandbox: t.sandbox ?? defaults?.sandbox ?? "workspace-write",
    dependsOnIndices: t.dependsOnIndices ?? [],
    injectUpstreamContext:
      typeof t.injectUpstreamContext === "boolean"
        ? t.injectUpstreamContext
        : (t.dependsOnIndices?.length ?? 0) > 0,
  }));
}
