import { getPrismaClient } from "./database.js";
import { detectTechStack, findOrCreateTechStack } from "./tech-stack-detector.js";

export interface RecordConversationParams {
  sessionId: string;
  role: "user" | "assistant" | "system";
  content: string;
  projectPath?: string;
  metadata?: Record<string, unknown>;
}

export interface ConversationSummary {
  id: string;
  sessionId: string;
  title: string;
  status: string;
  startedAt: Date;
  endedAt?: Date;
  totalTurns: number;
  hasError: boolean;
  errorResolved: boolean;
  projectName?: string;
}

/**
 * 记录对话消息
 * @param params 记录参数
 * @returns 消息ID
 */
export async function recordConversation(params: RecordConversationParams): Promise<string> {
  const prisma = getPrismaClient();
  const { sessionId, role, content, projectPath, metadata } = params;

  // 查找或创建对话会话
  let conversation = await prisma.conversation.findUnique({
    where: { sessionId },
    include: { messages: { orderBy: { turnNumber: "desc" }, take: 1 } },
  });

  let projectId: string | undefined;

  // 如果是新会话,创建对话记录
  if (!conversation) {
    // 如果提供了项目路径,检测或创建项目
    if (projectPath) {
      projectId = await findOrCreateProject(projectPath);
    }

    // 生成会话标题(从第一条用户消息生成)
    const title = role === "user" ? generateTitle(content) : "New Conversation";

    conversation = await prisma.conversation.create({
      data: {
        sessionId,
        projectId,
        title,
        status: "in_progress",
        totalTurns: 0,
      },
      include: { messages: true },
    });
  }

  // 计算当前轮次
  const turnNumber = conversation.messages.length > 0 ? conversation.messages[0].turnNumber + 1 : 1;

  // 创建消息记录
  const message = await prisma.message.create({
    data: {
      conversationId: conversation.id,
      role,
      content,
      turnNumber,
      metadata: metadata ? JSON.stringify(metadata) : null,
    },
  });

  // 更新对话的轮次计数
  await prisma.conversation.update({
    where: { id: conversation.id },
    data: {
      totalTurns: turnNumber,
      updatedAt: new Date(),
    },
  });

  // 如果消息内容包含错误信息,自动创建错误记录
  if (content && detectErrorInContent(content)) {
    await createErrorRecordFromContent(conversation.id, message.id, content);
  }

  return message.id;
}

/**
 * 批量记录对话消息并去重
 */
export async function batchRecordMessages(
  sessionId: string,
  messages: Array<{ role: string; content: string; timestamp?: Date }>,
  projectPath?: string
): Promise<number> {
  const prisma = getPrismaClient();
  let addedCount = 0;

  // Ensure conversation exists
  let conversation = await prisma.conversation.findUnique({
    where: { sessionId },
    include: { messages: true },
  });

  if (!conversation) {
    // Create new conversation if not exists
    let projectId: string | undefined;
    if (projectPath) {
      projectId = await findOrCreateProject(projectPath);
    }
    const firstMsg = messages.find((m) => m.role === "user");
    const title = firstMsg ? generateTitle(firstMsg.content) : "Batch Imported Conversation";

    conversation = await prisma.conversation.create({
      data: {
        sessionId,
        projectId,
        title,
        status: "in_progress",
      },
      include: { messages: true },
    });
  }

  // Get existing contents to dedup
  const existingContents = new Set(conversation.messages.map((m) => m.content));
  let turnNumber = conversation.messages.length > 0 
    ? Math.max(...conversation.messages.map(m => m.turnNumber)) 
    : 0;

  for (const msg of messages) {
    if (!existingContents.has(msg.content)) {
      turnNumber++;
      const message = await prisma.message.create({
        data: {
          conversationId: conversation.id,
          role: msg.role,
          content: msg.content,
          turnNumber,
          timestamp: msg.timestamp || new Date(),
        },
      });
      
      if (msg.content && detectErrorInContent(msg.content)) {
        await createErrorRecordFromContent(conversation.id, message.id, msg.content);
      }
      
      addedCount++;
    }
  }

  if (addedCount > 0) {
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: {
        totalTurns: turnNumber,
        updatedAt: new Date(),
      },
    });
  }

  return addedCount;
}

/**
 * 更新对话分析结果
 */
export async function updateConversationAnalysis(
  sessionId: string,
  analysis: any
): Promise<void> {
  const prisma = getPrismaClient();
  await prisma.conversation.update({
    where: { sessionId },
    data: {
      analysis: JSON.stringify(analysis),
    },
  });
}

/**
 * 完成对话会话
 * @param sessionId 会话ID
 * @param status 最终状态
 */
export async function completeConversation(sessionId: string, status: "completed" | "failed"): Promise<void> {
  const prisma = getPrismaClient();

  await prisma.conversation.update({
    where: { sessionId },
    data: {
      status,
      endedAt: new Date(),
    },
  });
}

/**
 * 标记错误已解决
 * @param conversationId 对话ID
 */
export async function markErrorResolved(conversationId: string): Promise<void> {
  const prisma = getPrismaClient();

  await prisma.conversation.update({
    where: { id: conversationId },
    data: {
      errorResolved: true,
    },
  });
}

/**
 * 获取对话历史
 * @param options 查询选项
 * @returns 对话列表
 */
export async function getConversationHistory(options: {
  projectPath?: string;
  hasError?: boolean;
  errorResolved?: boolean;
  startDate?: Date;
  endDate?: Date;
  page?: number;
  limit?: number;
}): Promise<{ conversations: ConversationSummary[]; total: number }> {
  const prisma = getPrismaClient();
  const { projectPath, hasError, errorResolved, startDate, endDate, page = 1, limit = 20 } = options;

  // 构建查询条件
  const where: Record<string, unknown> = {};

  if (projectPath) {
    const project = await prisma.project.findUnique({
      where: { path: projectPath },
    });
    if (project) {
      where.projectId = project.id;
    }
  }

  if (hasError !== undefined) {
    where.hasError = hasError;
  }

  if (errorResolved !== undefined) {
    where.errorResolved = errorResolved;
  }

  if (startDate || endDate) {
    where.startedAt = {};
    if (startDate) {
      (where.startedAt as Record<string, unknown>).gte = startDate;
    }
    if (endDate) {
      (where.startedAt as Record<string, unknown>).lte = endDate;
    }
  }

  // 查询总数
  const total = await prisma.conversation.count({ where });

  // 分页查询
  const skip = (page - 1) * limit;
  const conversations = await prisma.conversation.findMany({
    where,
    include: {
      project: true,
    },
    orderBy: { startedAt: "desc" },
    skip,
    take: limit,
  });

  const conversationSummaries: ConversationSummary[] = conversations.map((conv) => ({
    id: conv.id,
    sessionId: conv.sessionId,
    title: conv.title,
    status: conv.status,
    startedAt: conv.startedAt,
    endedAt: conv.endedAt ?? undefined,
    totalTurns: conv.totalTurns,
    hasError: conv.hasError,
    errorResolved: conv.errorResolved,
    projectName: conv.project?.name,
  }));

  return { conversations: conversationSummaries, total };
}

/**
 * 获取对话详情
 * @param sessionId 会话ID
 * @returns 对话详情
 */
export async function getConversationDetails(sessionId: string) {
  const prisma = getPrismaClient();

  const conversation = await prisma.conversation.findUnique({
    where: { sessionId },
    include: {
      messages: {
        orderBy: { turnNumber: "asc" },
      },
      errors: {
        include: {
          solutions: true,
        },
      },
      project: {
        include: {
          techStack: true,
        },
      },
    },
  });

  return conversation;
}

/**
 * 查找或创建项目
 * @param projectPath 项目路径
 * @returns 项目ID
 */
async function findOrCreateProject(projectPath: string): Promise<string> {
  const prisma = getPrismaClient();

  // 查找已存在的项目
  const existing = await prisma.project.findUnique({
    where: { path: projectPath },
  });

  if (existing) {
    return existing.id;
  }

  // 检测技术栈
  const techStackInfo = await detectTechStack(projectPath);
  const techStackId = await findOrCreateTechStack(techStackInfo);

  // 生成项目名称(从路径中提取)
  const pathParts = projectPath.split(/[/\\]/);
  const name = pathParts[pathParts.length - 1] || "Unknown Project";

  // 创建新项目
  const newProject = await prisma.project.create({
    data: {
      name,
      path: projectPath,
      techStackId,
    },
  });

  return newProject.id;
}

/**
 * 生成对话标题
 * @param content 第一条消息内容
 * @returns 标题
 */
function generateTitle(content: string): string {
  // 提取前50个字符作为标题
  const maxLength = 50;
  const cleanContent = content.replace(/\n/g, " ").trim();

  if (cleanContent.length <= maxLength) {
    return cleanContent;
  }

  return cleanContent.substring(0, maxLength) + "...";
}

/**
 * 检测内容中是否包含错误信息
 * @param content 消息内容
 * @returns 是否包含错误
 */
function detectErrorInContent(content: string): boolean {
  const errorPatterns = [
    /error:/i,
    /exception:/i,
    /failed to/i,
    /cannot find/i,
    /undefined is not/i,
    /unexpected token/i,
    /syntax error/i,
    /type error/i,
    /reference error/i,
    /uncaught/i,
    /stack trace/i,
    /at .+:\d+:\d+/,
  ];

  return errorPatterns.some((pattern) => pattern.test(content));
}

/**
 * 从内容中创建错误记录
 * @param conversationId 对话ID
 * @param messageId 消息ID
 * @param content 消息内容
 */
async function createErrorRecordFromContent(
  conversationId: string,
  messageId: string,
  content: string
): Promise<void> {
  const prisma = getPrismaClient();

  // 提取错误类型
  let errorType = "unknown";
  if (/syntax error/i.test(content)) errorType = "syntax";
  else if (/type error/i.test(content)) errorType = "type";
  else if (/reference error/i.test(content)) errorType = "reference";
  else if (/runtime/i.test(content)) errorType = "runtime";
  else if (/build/i.test(content) || /compile/i.test(content)) errorType = "build";

  // 提取错误信息(提取第一行)
  const lines = content.split("\n");
  const errorMessage = lines.find((line) => /error:/i.test(line)) || lines[0];

  // 提取堆栈信息
  const stackTrace = extractStackTrace(content);

  // 提取文件路径和行号
  const { filePath, lineNumber } = extractFileLocation(content);

  // 判断严重程度
  const severity = determineSeverity(content);

  // 创建错误记录
  await prisma.error.create({
    data: {
      conversationId,
      messageId,
      errorType,
      errorMessage,
      stackTrace,
      filePath,
      lineNumber,
      severity,
    },
  });

  // 更新对话的错误标记
  await prisma.conversation.update({
    where: { id: conversationId },
    data: { hasError: true },
  });
}

/**
 * 提取堆栈信息
 */
function extractStackTrace(content: string): string | null {
  const stackLines: string[] = [];
  const lines = content.split("\n");

  let inStack = false;
  for (const line of lines) {
    if (/at .+:\d+:\d+/.test(line) || /^\s+at /.test(line)) {
      inStack = true;
      stackLines.push(line);
    } else if (inStack && line.trim() === "") {
      break;
    }
  }

  return stackLines.length > 0 ? stackLines.join("\n") : null;
}

/**
 * 提取文件路径和行号
 */
function extractFileLocation(content: string): { filePath: string | null; lineNumber: number | null } {
  // 匹配常见的文件路径和行号格式
  const patterns = [
    /at (.+):(\d+):(\d+)/,
    /in (.+):(\d+)/,
    /file:\/\/(.+):(\d+)/,
    /([a-zA-Z]:[\\\/].+):(\d+)/,
    /(\/[^:]+):(\d+)/,
  ];

  for (const pattern of patterns) {
    const match = content.match(pattern);
    if (match) {
      return {
        filePath: match[1],
        lineNumber: parseInt(match[2], 10),
      };
    }
  }

  return { filePath: null, lineNumber: null };
}

/**
 * 判断错误严重程度
 */
function determineSeverity(content: string): string {
  if (/critical|fatal|severe/i.test(content)) return "critical";
  if (/error|exception|failed/i.test(content)) return "high";
  if (/warning|warn/i.test(content)) return "medium";
  return "low";
}
