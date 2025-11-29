import { PrismaClient } from "@prisma/client";
import { homedir } from "os";
import { join } from "path";
import { existsSync, mkdirSync } from "fs";

// 数据库路径
const getDefaultDatabasePath = (): string => {
  const context7Dir = join(homedir(), ".context7");

  // 确保目录存在
  if (!existsSync(context7Dir)) {
    mkdirSync(context7Dir, { recursive: true });
  }

  return join(context7Dir, "context7.db");
};

// 从环境变量获取数据库URL，如果没有则使用默认路径
const getDatabaseUrl = (): string => {
  const envUrl = process.env.DATABASE_URL;
  if (envUrl) {
    return envUrl;
  }

  const dbPath = getDefaultDatabasePath();
  return `file:${dbPath}`;
};

// 确保 DATABASE_URL 环境变量被设置
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = getDatabaseUrl();
}

// 全局 Prisma 客户端实例
let prisma: PrismaClient | null = null;

/**
 * 获取 Prisma 客户端实例
 * 使用单例模式确保只有一个数据库连接
 */
export function getPrismaClient(): PrismaClient {
  if (!prisma) {
    prisma = new PrismaClient({
      log: process.env.NODE_ENV === "development" ? ["query", "error", "warn"] : ["error"],
    });
  }
  return prisma;
}

/**
 * 初始化数据库
 * 确保数据库文件存在并且 schema 已应用
 */
export async function initializeDatabase(): Promise<void> {
  try {
    const client = getPrismaClient();
    // 测试连接
    await client.$connect();
    console.error("Database initialized successfully");
  } catch (error) {
    console.error("Failed to initialize database:", error);
    throw error;
  }
}

/**
 * 关闭数据库连接
 */
export async function closeDatabase(): Promise<void> {
  if (prisma) {
    await prisma.$disconnect();
    prisma = null;
  }
}

/**
 * 数据库健康检查
 */
export async function checkDatabaseHealth(): Promise<boolean> {
  try {
    const client = getPrismaClient();
    await client.$queryRaw`SELECT 1`;
    return true;
  } catch (error) {
    console.error("Database health check failed:", error);
    return false;
  }
}

// 进程退出时清理
process.on("beforeExit", () => {
  closeDatabase().catch(console.error);
});

export { prisma };
