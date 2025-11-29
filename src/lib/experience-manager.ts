import { getPrismaClient } from "./database.js";

export interface CreateExperienceParams {
  techStackId: string;
  solutionId?: string;
  title: string;
  category: string;
  problemDescription: string;
  solutionDescription: string;
  codeSnippet?: string;
  keywords: string[];
  relevanceScore?: number;
}

export interface SearchExperiencesParams {
  query: string;
  techStackId?: string;
  category?: string;
  limit?: number;
}

export interface ExperienceSummary {
  id: string;
  title: string;
  category: string;
  problemDescription: string;
  solutionDescription: string;
  codeSnippet?: string;
  keywords: string[];
  relevanceScore: number;
  usageCount: number;
  helpfulCount: number;
  techStack: {
    framework: string;
    language: string;
    version?: string;
  };
  createdAt: Date;
}

/**
 * 创建经验总结
 * @param params 创建参数
 * @returns 经验ID
 */
export async function createExperience(params: CreateExperienceParams): Promise<string> {
  const prisma = getPrismaClient();

  const experience = await prisma.experience.create({
    data: {
      techStackId: params.techStackId,
      solutionId: params.solutionId,
      title: params.title,
      category: params.category,
      problemDescription: params.problemDescription,
      solutionDescription: params.solutionDescription,
      codeSnippet: params.codeSnippet,
      keywords: JSON.stringify(params.keywords),
      relevanceScore: params.relevanceScore || 1.0,
    },
  });

  // 如果提供了关键词,创建标签
  if (params.keywords && params.keywords.length > 0) {
    await createOrLinkTags(experience.id, params.keywords);
  }

  return experience.id;
}

/**
 * 搜索经验
 * @param params 搜索参数
 * @returns 经验列表
 */
export async function searchExperiences(params: SearchExperiencesParams): Promise<ExperienceSummary[]> {
  const prisma = getPrismaClient();
  const { query, techStackId, category, limit = 10 } = params;

  // 构建查询条件
  const where: Record<string, unknown> = {};

  if (techStackId) {
    where.techStackId = techStackId;
  }

  if (category) {
    where.category = category;
  }

  // 全文搜索(SQLite 的简单实现)
  if (query) {
    where.OR = [
      { title: { contains: query } },
      { problemDescription: { contains: query } },
      { solutionDescription: { contains: query } },
      { keywords: { contains: query } },
    ];
  }

  // 查询经验
  const experiences = await prisma.experience.findMany({
    where,
    include: {
      techStack: true,
    },
    orderBy: [{ relevanceScore: "desc" }, { usageCount: "desc" }, { createdAt: "desc" }],
    take: limit,
  });

  // 转换为摘要格式
  const experienceSummaries: ExperienceSummary[] = experiences.map((exp) => ({
    id: exp.id,
    title: exp.title,
    category: exp.category,
    problemDescription: exp.problemDescription,
    solutionDescription: exp.solutionDescription,
    codeSnippet: exp.codeSnippet ?? undefined,
    keywords: JSON.parse(exp.keywords),
    relevanceScore: exp.relevanceScore,
    usageCount: exp.usageCount,
    helpfulCount: exp.helpfulCount,
    techStack: {
      framework: exp.techStack.framework,
      language: exp.techStack.language,
      version: exp.techStack.version ?? undefined,
    },
    createdAt: exp.createdAt,
  }));

  return experienceSummaries;
}

/**
 * 获取经验详情
 * @param experienceId 经验ID
 * @returns 经验详情
 */
export async function getExperienceDetails(experienceId: string) {
  const prisma = getPrismaClient();

  const experience = await prisma.experience.findUnique({
    where: { id: experienceId },
    include: {
      techStack: true,
      solution: {
        include: {
          error: true,
          conversation: {
            include: {
              project: true,
            },
          },
        },
      },
      experienceTags: {
        include: {
          tag: true,
        },
      },
    },
  });

  return experience;
}

/**
 * 增加经验使用计数
 * @param experienceId 经验ID
 */
export async function incrementExperienceUsage(experienceId: string): Promise<void> {
  const prisma = getPrismaClient();

  await prisma.experience.update({
    where: { id: experienceId },
    data: {
      usageCount: {
        increment: 1,
      },
    },
  });
}

/**
 * 标记经验为有帮助
 * @param experienceId 经验ID
 */
export async function markExperienceHelpful(experienceId: string): Promise<void> {
  const prisma = getPrismaClient();

  await prisma.experience.update({
    where: { id: experienceId },
    data: {
      helpfulCount: {
        increment: 1,
      },
    },
  });
}

/**
 * 根据技术栈获取推荐经验
 * @param techStackId 技术栈ID
 * @param limit 数量限制
 * @returns 经验列表
 */
export async function getRecommendedExperiences(techStackId: string, limit = 5): Promise<ExperienceSummary[]> {
  const prisma = getPrismaClient();

  const experiences = await prisma.experience.findMany({
    where: {
      techStackId,
    },
    include: {
      techStack: true,
    },
    orderBy: [{ relevanceScore: "desc" }, { helpfulCount: "desc" }, { usageCount: "desc" }],
    take: limit,
  });

  const experienceSummaries: ExperienceSummary[] = experiences.map((exp) => ({
    id: exp.id,
    title: exp.title,
    category: exp.category,
    problemDescription: exp.problemDescription,
    solutionDescription: exp.solutionDescription,
    codeSnippet: exp.codeSnippet ?? undefined,
    keywords: JSON.parse(exp.keywords),
    relevanceScore: exp.relevanceScore,
    usageCount: exp.usageCount,
    helpfulCount: exp.helpfulCount,
    techStack: {
      framework: exp.techStack.framework,
      language: exp.techStack.language,
      version: exp.techStack.version ?? undefined,
    },
    createdAt: exp.createdAt,
  }));

  return experienceSummaries;
}

/**
 * 创建或关联标签
 * @param experienceId 经验ID
 * @param keywords 关键词列表
 */
async function createOrLinkTags(experienceId: string, keywords: string[]): Promise<void> {
  const prisma = getPrismaClient();

  for (const keyword of keywords) {
    // 查找或创建标签
    let tag = await prisma.tag.findUnique({
      where: { name: keyword },
    });

    if (!tag) {
      tag = await prisma.tag.create({
        data: {
          name: keyword,
          category: "auto-generated",
        },
      });
    }

    // 创建关联
    await prisma.experienceTag.create({
      data: {
        experienceId,
        tagId: tag.id,
      },
    });
  }
}

/**
 * 从对话自动生成经验
 * @param conversationId 对话ID
 * @returns 生成的经验ID
 */
export async function autoGenerateExperienceFromConversation(conversationId: string): Promise<string | null> {
  const prisma = getPrismaClient();

  // 获取对话详情
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    include: {
      messages: {
        orderBy: { turnNumber: "asc" },
      },
      errors: {
        include: {
          solutions: {
            where: { success: true },
            orderBy: { createdAt: "desc" },
            take: 1,
          },
        },
        where: { isResolved: true },
      },
      project: {
        include: {
          techStack: true,
        },
      },
    },
  });

  // 检查是否满足生成条件
  if (
    !conversation ||
    conversation.status !== "completed" ||
    !conversation.hasError ||
    !conversation.errorResolved ||
    conversation.errors.length === 0
  ) {
    return null;
  }

  // 获取第一个已解决的错误和其成功的解决方案
  const error = conversation.errors[0];
  const solution = error.solutions[0];

  if (!solution) {
    return null;
  }

  // 提取问题描述(从用户的消息中)
  const userMessages = conversation.messages.filter((m) => m.role === "user");
  const problemDescription = userMessages.map((m) => m.content).join("\n\n");

  // 提取解决方案描述(从助手的消息中)
  const assistantMessages = conversation.messages.filter((m) => m.role === "assistant");
  const solutionDescription = solution.solutionSummary || assistantMessages.slice(-3).map((m) => m.content).join("\n\n");

  // 提取代码片段(从解决方案的代码变更中)
  const codeSnippet = solution.codeChanges ? extractCodeSnippet(solution.codeChanges) : undefined;

  // 生成标题
  const title = error.errorMessage.substring(0, 100);

  // 提取关键词
  const keywords = extractKeywords(error.errorMessage, problemDescription);

  // 确定分类
  const category = determineCategory(error.errorType, problemDescription);

  // 创建经验
  const experienceId = await createExperience({
    techStackId: conversation.project?.techStackId || "",
    solutionId: solution.id,
    title,
    category,
    problemDescription: problemDescription.substring(0, 1000),
    solutionDescription: solutionDescription.substring(0, 2000),
    codeSnippet,
    keywords,
    relevanceScore: calculateRelevanceScore(solution.attemptsCount, solution.timeToSolveMinutes),
  });

  return experienceId;
}

/**
 * 从代码变更中提取代码片段
 */
function extractCodeSnippet(codeChanges: string): string | undefined {
  try {
    const changes = JSON.parse(codeChanges);
    if (Array.isArray(changes) && changes.length > 0) {
      return changes[0].after || changes[0].code;
    }
  } catch (error) {
    console.error("Error extracting code snippet:", error);
  }
  return undefined;
}

/**
 * 提取关键词
 */
function extractKeywords(errorMessage: string, problemDescription: string): string[] {
  const text = `${errorMessage} ${problemDescription}`.toLowerCase();
  const keywords: string[] = [];

  // 常见的技术关键词
  const techKeywords = [
    "react",
    "vue",
    "angular",
    "typescript",
    "javascript",
    "node",
    "express",
    "api",
    "database",
    "error",
    "bug",
    "crash",
    "performance",
    "async",
    "promise",
    "callback",
    "component",
    "hook",
    "state",
    "props",
    "render",
    "build",
    "webpack",
    "vite",
    "eslint",
    "test",
  ];

  for (const keyword of techKeywords) {
    if (text.includes(keyword)) {
      keywords.push(keyword);
    }
  }

  return keywords.slice(0, 10);
}

/**
 * 确定经验分类
 */
function determineCategory(errorType: string, problemDescription: string): string {
  if (problemDescription.includes("setup") || problemDescription.includes("install")) {
    return "setup";
  }

  if (problemDescription.includes("optimize") || problemDescription.includes("performance")) {
    return "optimization";
  }

  if (problemDescription.includes("pattern") || problemDescription.includes("best practice")) {
    return "pattern";
  }

  if (errorType === "syntax" || errorType === "type") {
    return "debug";
  }

  return "debug";
}

/**
 * 计算相关性评分
 */
function calculateRelevanceScore(attemptsCount: number, timeToSolveMinutes: number | null): number {
  // 基础分数
  let score = 1.0;

  // 尝试次数越少,评分越高
  if (attemptsCount === 1) {
    score += 0.5;
  } else if (attemptsCount <= 3) {
    score += 0.3;
  } else if (attemptsCount <= 5) {
    score += 0.1;
  }

  // 解决时间越短,评分越高
  if (timeToSolveMinutes) {
    if (timeToSolveMinutes <= 5) {
      score += 0.3;
    } else if (timeToSolveMinutes <= 15) {
      score += 0.2;
    } else if (timeToSolveMinutes <= 30) {
      score += 0.1;
    }
  }

  return Math.min(score, 2.0);
}
