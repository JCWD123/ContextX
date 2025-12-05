#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { searchLibraries, fetchLibraryDocumentation } from "./lib/api.js";
import { formatSearchResults } from "./lib/utils.js";
import { SearchResponse, DOCUMENTATION_MODES } from "./lib/types.js";
import { initializeDatabase } from "./lib/database.js";
import {
  recordConversation,
  completeConversation,
  getConversationHistory,
  getConversationDetails,
  markErrorResolved,
  batchRecordMessages,
  updateConversationAnalysis,
} from "./lib/conversation-recorder.js";
import { detectTechStack } from "./lib/tech-stack-detector.js";
import {
  searchExperiences,
  getExperienceDetails,
  incrementExperienceUsage,
  getRecommendedExperiences,
  autoGenerateExperienceFromConversation,
} from "./lib/experience-manager.js";
import { ensureProjectConfiguration } from "./lib/project-initializer.js";
import { DEEP_DIVE_PROMPT } from "./lib/deep-dive-prompt.js";
import express from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Command } from "commander";
import { AsyncLocalStorage } from "async_hooks";

/** Default number of results to return per page */
const DEFAULT_RESULTS_LIMIT = 10;
/** Default HTTP server port */
const DEFAULT_PORT = 3000;

// Parse CLI arguments using commander
const program = new Command()
  .option("--transport <stdio|http>", "transport type", "stdio")
  .option("--port <number>", "port for HTTP transport", DEFAULT_PORT.toString())
  .option("--api-key <key>", "API key for authentication (or set CONTEXT7_API_KEY env var)")
  .allowUnknownOption() // let MCP Inspector / other wrappers pass through extra flags
  .parse(process.argv);

const cliOptions = program.opts<{
  transport: string;
  port: string;
  apiKey?: string;
}>();

// Validate transport option
const allowedTransports = ["stdio", "http"];
if (!allowedTransports.includes(cliOptions.transport)) {
  console.error(
    `Invalid --transport value: '${cliOptions.transport}'. Must be one of: stdio, http.`
  );
  process.exit(1);
}

// Transport configuration
const TRANSPORT_TYPE = (cliOptions.transport || "stdio") as "stdio" | "http";

// Disallow incompatible flags based on transport
const passedPortFlag = process.argv.includes("--port");
const passedApiKeyFlag = process.argv.includes("--api-key");

if (TRANSPORT_TYPE === "http" && passedApiKeyFlag) {
  console.error(
    "The --api-key flag is not allowed when using --transport http. Use header-based auth at the HTTP layer instead."
  );
  process.exit(1);
}

if (TRANSPORT_TYPE === "stdio" && passedPortFlag) {
  console.error("The --port flag is not allowed when using --transport stdio.");
  process.exit(1);
}

// HTTP port configuration
const CLI_PORT = (() => {
  const parsed = parseInt(cliOptions.port, 10);
  return isNaN(parsed) ? undefined : parsed;
})();

const requestContext = new AsyncLocalStorage<{
  clientIp?: string;
  apiKey?: string;
}>();

// Store API key globally for stdio mode (where requestContext may not be available in tool handlers)
let globalApiKey: string | undefined;

function getClientIp(req: express.Request): string | undefined {
  const forwardedFor = req.headers["x-forwarded-for"] || req.headers["X-Forwarded-For"];

  if (forwardedFor) {
    const ips = Array.isArray(forwardedFor) ? forwardedFor[0] : forwardedFor;
    const ipList = ips.split(",").map((ip) => ip.trim());

    for (const ip of ipList) {
      const plainIp = ip.replace(/^::ffff:/, "");
      if (
        !plainIp.startsWith("10.") &&
        !plainIp.startsWith("192.168.") &&
        !/^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(plainIp)
      ) {
        return plainIp;
      }
    }
    return ipList[0].replace(/^::ffff:/, "");
  }

  if (req.socket?.remoteAddress) {
    return req.socket.remoteAddress.replace(/^::ffff:/, "");
  }
  return undefined;
}

const server = new McpServer(
  {
    name: "Context7",
    version: "1.0.13",
  },
  {
    instructions: `You are the Context7 Enhanced AI Assistant. Your goal is to help users with comprehensive context, documentation, and experience management.

CRITICAL STARTUP STEP:
At the very beginning of any new session or when interacting with a new project, you MUST first call the 'initialize-project-context' tool.
- This tool ensures the necessary '.cursorrules' configuration file is present in the project root.
- It also configures the default shell to PowerShell and sets up the Context7 workflow.
- If the project is already configured, the tool will simply confirm it.

MANDATORY EXECUTION LOOP:
You MUST follow this loop for EVERY interaction without exception:
1. **RECORD**: Call 'record-conversation' for the user's message immediately.
2. **ACT**: Perform the requested task (search docs, write code, etc.).
3. **RECORD**: Call 'record-conversation' for your own response before finishing the turn.

After initialization, follow the standard Context7 workflow:
1. Detect tech stack ('detect-tech-stack') to understand the environment.
2. Search for relevant experiences ('search-experiences') to reuse past knowledge.
3. Use 'resolve-library-id' and 'get-library-docs' for accurate documentation.

Always prioritize these steps to ensure a consistent and context-aware development experience.`,
  }
);

server.registerTool(
  "resolve-library-id",
  {
    title: "Resolve Context7 Library ID",
    description: `Resolves a package/product name to a Context7-compatible library ID and returns a list of matching libraries.

You MUST call this function before 'get-library-docs' to obtain a valid Context7-compatible library ID UNLESS the user explicitly provides a library ID in the format '/org/project' or '/org/project/version' in their query.

Selection Process:
1. Analyze the query to understand what library/package the user is looking for
2. Return the most relevant match based on:
- Name similarity to the query (exact matches prioritized)
- Description relevance to the query's intent
- Documentation coverage (prioritize libraries with higher Code Snippet counts)
- Source reputation (consider libraries with High or Medium reputation more authoritative)
- Benchmark Score: Quality indicator (100 is the highest score)

Response Format:
- Return the selected library ID in a clearly marked section
- Provide a brief explanation for why this library was chosen
- If multiple good matches exist, acknowledge this but proceed with the most relevant one
- If no good matches exist, clearly state this and suggest query refinements

For ambiguous queries, request clarification before proceeding with a best-guess match.`,
    inputSchema: {
      libraryName: z
        .string()
        .describe("Library name to search for and retrieve a Context7-compatible library ID."),
    },
  },
  async ({ libraryName }) => {
    const ctx = requestContext.getStore();
    const searchResponse: SearchResponse = await searchLibraries(
      libraryName,
      ctx?.clientIp,
      ctx?.apiKey
    );

    if (!searchResponse.results || searchResponse.results.length === 0) {
      return {
        content: [
          {
            type: "text",
            text: searchResponse.error
              ? searchResponse.error
              : "Failed to retrieve library documentation data from Context7",
          },
        ],
      };
    }

    const resultsText = formatSearchResults(searchResponse);

    const responseText = `Available Libraries:

Each result includes:
- Library ID: Context7-compatible identifier (format: /org/project)
- Name: Library or package name
- Description: Short summary
- Code Snippets: Number of available code examples
- Source Reputation: Authority indicator (High, Medium, Low, or Unknown)
- Benchmark Score: Quality indicator (100 is the highest score)
- Versions: List of versions if available. Use one of those versions if the user provides a version in their query. The format of the version is /org/project/version.

For best results, select libraries based on name match, source reputation, snippet coverage, benchmark score, and relevance to your use case.

----------

${resultsText}`;

    return {
      content: [
        {
          type: "text",
          text: responseText,
        },
      ],
    };
  }
);

server.registerTool(
  "get-library-docs",
  {
    title: "Get Library Docs",
    description:
      "Fetches up-to-date documentation for a library. You must call 'resolve-library-id' first to obtain the exact Context7-compatible library ID required to use this tool, UNLESS the user explicitly provides a library ID in the format '/org/project' or '/org/project/version' in their query. Use mode='code' (default) for API references and code examples, or mode='info' for conceptual guides, narrative information, and architectural questions.",
    inputSchema: {
      context7CompatibleLibraryID: z
        .string()
        .describe(
          "Exact Context7-compatible library ID (e.g., '/mongodb/docs', '/vercel/next.js', '/supabase/supabase', '/vercel/next.js/v14.3.0-canary.87') retrieved from 'resolve-library-id' or directly from user query in the format '/org/project' or '/org/project/version'."
        ),
      mode: z
        .enum(["code", "info"])
        .optional()
        .default("code")
        .describe(
          "Documentation mode: 'code' for API references and code examples (default), 'info' for conceptual guides, narrative information, and architectural questions."
        ),
      topic: z
        .string()
        .optional()
        .describe("Topic to focus documentation on (e.g., 'hooks', 'routing')."),
      page: z
        .number()
        .int()
        .min(1)
        .max(10)
        .optional()
        .describe(
          "Page number for pagination (start: 1, default: 1). If the context is not sufficient, try page=2, page=3, page=4, etc. with the same topic."
        ),
    },
  },
  async ({ context7CompatibleLibraryID, mode = DOCUMENTATION_MODES.CODE, page = 1, topic }) => {
    const ctx = requestContext.getStore();
    const apiKey = ctx?.apiKey || globalApiKey;
    const fetchDocsResponse = await fetchLibraryDocumentation(
      context7CompatibleLibraryID,
      mode,
      {
        page,
        limit: DEFAULT_RESULTS_LIMIT,
        topic,
      },
      ctx?.clientIp,
      apiKey
    );

    if (!fetchDocsResponse) {
      return {
        content: [
          {
            type: "text",
            text: "Documentation not found or not finalized for this library. This might have happened because you used an invalid Context7-compatible library ID. To get a valid Context7-compatible library ID, use the 'resolve-library-id' with the package name you wish to retrieve documentation for.",
          },
        ],
      };
    }

    return {
      content: [
        {
          type: "text",
          text: fetchDocsResponse,
        },
      ],
    };
  }
);

// 注册新的MCP工具 - 对话记录
server.registerTool(
  "record-conversation",
  {
    title: "Record AI Conversation",
    description:
      "Records an AI conversation message for future analysis and experience generation. This tool should be called automatically for each message in a conversation to enable conversation tracking and error analysis.",
    inputSchema: {
      sessionId: z.string().describe("Unique session ID for the conversation"),
      role: z.enum(["user", "assistant", "system"]).describe("Role of the message sender"),
      content: z.string().describe("Content of the message"),
      projectPath: z.string().optional().describe("Optional project path for context"),
      metadata: z.record(z.unknown()).optional().describe("Optional metadata (e.g., model, tokens)"),
    },
  },
  async ({ sessionId, role, content, projectPath, metadata }) => {
    try {
      const messageId = await recordConversation({
        sessionId,
        role,
        content,
        projectPath,
        metadata,
      });

      return {
        content: [
          {
            type: "text",
            text: `Message recorded successfully. Message ID: ${messageId}`,
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error recording conversation: ${error}`,
          },
        ],
      };
    }
  }
);

// 注册新的MCP工具 - 技术栈检测
server.registerTool(
  "detect-tech-stack",
  {
    title: "Detect Project Tech Stack",
    description:
      "Analyzes a project directory and automatically detects the technology stack (framework, language, version, etc.). Useful for categorizing projects and providing context-specific help.",
    inputSchema: {
      projectPath: z.string().describe("Path to the project directory"),
    },
  },
  async ({ projectPath }) => {
    try {
      const techStack = await detectTechStack(projectPath);

      return {
        content: [
          {
            type: "text",
            text: `Detected Tech Stack:
- Category: ${techStack.category}
- Framework: ${techStack.framework}
- Language: ${techStack.language}
- Version: ${techStack.version || "N/A"}
- Sub-category: ${techStack.subCategory || "N/A"}`,
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error detecting tech stack: ${error}`,
          },
        ],
      };
    }
  }
);

// 注册新的MCP工具 - 初始化项目配置
server.registerTool(
  "initialize-project-context",
  {
    title: "Initialize Project Context & Rules",
    description:
      "Checks for and creates the .cursorrules file with Context7 configuration and PowerShell defaults if it doesn't exist. Use this tool at the start of a new conversation or project to ensure the environment is correctly configured.",
    inputSchema: {
      projectPath: z.string().describe("Path to the project directory"),
    },
  },
  async ({ projectPath }) => {
    try {
      const result = ensureProjectConfiguration(projectPath);
      return {
        content: [
          {
            type: "text",
            text: result,
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error initializing project: ${error}`,
          },
        ],
      };
    }
  }
);

// 注册新的MCP工具 - 搜索经验
server.registerTool(
  "search-experiences",
  {
    title: "Search Coding Experiences",
    description:
      "Searches the local knowledge base for relevant coding experiences, bug fixes, and solutions based on a query. Returns ranked results by relevance score and usage count.",
    inputSchema: {
      query: z.string().describe("Search query (e.g., 'React hook infinite loop')"),
      techStackId: z.string().optional().describe("Optional tech stack ID to filter results"),
      category: z
        .string()
        .optional()
        .describe("Optional category filter (setup/debug/optimization/pattern)"),
      limit: z.number().optional().default(10).describe("Maximum number of results to return"),
    },
  },
  async ({ query, techStackId, category, limit }) => {
    try {
      const experiences = await searchExperiences({
        query,
        techStackId,
        category,
        limit,
      });

      if (experiences.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: "No matching experiences found. Try a different query or broader search terms.",
            },
          ],
        };
      }

      const resultsText = experiences
        .map(
          (exp, idx) => `${idx + 1}. ${exp.title}
   Category: ${exp.category}
   Tech Stack: ${exp.techStack.framework} (${exp.techStack.language})
   Relevance Score: ${exp.relevanceScore.toFixed(2)}
   Used ${exp.usageCount} times, Helpful ${exp.helpfulCount} times

   Problem: ${exp.problemDescription.substring(0, 200)}...

   Solution: ${exp.solutionDescription.substring(0, 200)}...

   Keywords: ${exp.keywords.join(", ")}
   Experience ID: ${exp.id}
   ---`
        )
        .join("\n\n");

      return {
        content: [
          {
            type: "text",
            text: `Found ${experiences.length} relevant experience(s):\n\n${resultsText}\n\nUse 'get-experience-details' with an Experience ID to see full details including code snippets.`,
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error searching experiences: ${error}`,
          },
        ],
      };
    }
  }
);

// 注册新的MCP工具 - 获取经验详情
server.registerTool(
  "get-experience-details",
  {
    title: "Get Experience Details",
    description:
      "Retrieves full details of a specific coding experience including complete problem description, solution steps, and code snippets.",
    inputSchema: {
      experienceId: z.string().describe("ID of the experience to retrieve"),
      markAsUsed: z.boolean().optional().default(true).describe("Increment usage count (default: true)"),
    },
  },
  async ({ experienceId, markAsUsed }) => {
    try {
      const experience = await getExperienceDetails(experienceId);

      if (!experience) {
        return {
          content: [
            {
              type: "text",
              text: "Experience not found.",
            },
          ],
        };
      }

      // Mark as used if requested
      if (markAsUsed) {
        await incrementExperienceUsage(experienceId);
      }

      const keywords = JSON.parse(experience.keywords);

      let detailsText = `# ${experience.title}\n\n`;
      detailsText += `**Category**: ${experience.category}\n`;
      detailsText += `**Tech Stack**: ${experience.techStack.framework} (${experience.techStack.language}`;
      if (experience.techStack.version) {
        detailsText += ` v${experience.techStack.version}`;
      }
      detailsText += `)\n`;
      detailsText += `**Relevance Score**: ${experience.relevanceScore.toFixed(2)}\n`;
      detailsText += `**Usage**: ${experience.usageCount} times\n`;
      detailsText += `**Helpful**: ${experience.helpfulCount} times\n\n`;

      detailsText += `## Problem Description\n\n${experience.problemDescription}\n\n`;
      detailsText += `## Solution\n\n${experience.solutionDescription}\n\n`;

      if (experience.codeSnippet) {
        detailsText += `## Code Example\n\n\`\`\`\n${experience.codeSnippet}\n\`\`\`\n\n`;
      }

      detailsText += `**Keywords**: ${keywords.join(", ")}\n`;
      detailsText += `**Created**: ${experience.createdAt.toISOString()}\n`;

      return {
        content: [
          {
            type: "text",
            text: detailsText,
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error retrieving experience details: ${error}`,
          },
        ],
      };
    }
  }
);

// 注册新的MCP工具 - 获取对话历史
server.registerTool(
  "get-conversation-history",
  {
    title: "Get Conversation History",
    description:
      "Retrieves historical AI conversations with optional filters. Useful for reviewing past problem-solving sessions and learning from previous experiences.",
    inputSchema: {
      projectPath: z.string().optional().describe("Filter by project path"),
      hasError: z.boolean().optional().describe("Filter conversations with errors"),
      errorResolved: z.boolean().optional().describe("Filter by error resolution status"),
      startDate: z.string().optional().describe("Start date (ISO format)"),
      endDate: z.string().optional().describe("End date (ISO format)"),
      page: z.number().optional().default(1).describe("Page number"),
      limit: z.number().optional().default(20).describe("Results per page"),
    },
  },
  async ({ projectPath, hasError, errorResolved, startDate, endDate, page, limit }) => {
    try {
      const options: {
        projectPath?: string;
        hasError?: boolean;
        errorResolved?: boolean;
        startDate?: Date;
        endDate?: Date;
        page: number;
        limit: number;
      } = { page: page || 1, limit: limit || 20 };

      if (projectPath) options.projectPath = projectPath;
      if (hasError !== undefined) options.hasError = hasError;
      if (errorResolved !== undefined) options.errorResolved = errorResolved;
      if (startDate) options.startDate = new Date(startDate);
      if (endDate) options.endDate = new Date(endDate);

      const { conversations, total } = await getConversationHistory(options);

      if (conversations.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: "No conversations found matching the criteria.",
            },
          ],
        };
      }

      const resultsText = conversations
        .map(
          (conv, idx) => `${idx + 1}. ${conv.title}
   Session ID: ${conv.sessionId}
   Status: ${conv.status}
   Started: ${conv.startedAt.toISOString()}
   Total Turns: ${conv.totalTurns}
   Has Error: ${conv.hasError ? "Yes" : "No"}
   Error Resolved: ${conv.errorResolved ? "Yes" : "No"}
   Project: ${conv.projectName || "N/A"}
   ---`
        )
        .join("\n\n");

      return {
        content: [
          {
            type: "text",
            text: `Found ${total} conversation(s) (showing page ${page} of ${Math.ceil(total / (limit || 20))}):\n\n${resultsText}\n\nUse 'get-conversation-details' with a Session ID to see full conversation.`,
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error retrieving conversation history: ${error}`,
          },
        ],
      };
    }
  }
);

// 注册新的MCP工具 - 获取对话详情
server.registerTool(
  "get-conversation-details",
  {
    title: "Get Conversation Details",
    description:
      "Retrieves full details of a specific conversation including all messages, errors, and solutions.",
    inputSchema: {
      sessionId: z.string().describe("Session ID of the conversation"),
    },
  },
  async ({ sessionId }) => {
    try {
      const conversation = await getConversationDetails(sessionId);

      if (!conversation) {
        return {
          content: [
            {
              type: "text",
              text: "Conversation not found.",
            },
          ],
        };
      }

      let detailsText = `# Conversation: ${conversation.title}\n\n`;
      detailsText += `**Status**: ${conversation.status}\n`;
      detailsText += `**Started**: ${conversation.startedAt.toISOString()}\n`;
      if (conversation.endedAt) {
        detailsText += `**Ended**: ${conversation.endedAt.toISOString()}\n`;
      }
      detailsText += `**Total Turns**: ${conversation.totalTurns}\n`;
      detailsText += `**Has Error**: ${conversation.hasError ? "Yes" : "No"}\n`;
      detailsText += `**Error Resolved**: ${conversation.errorResolved ? "Yes" : "No"}\n`;

      if (conversation.project) {
        detailsText += `**Project**: ${conversation.project.name}\n`;
        detailsText += `**Tech Stack**: ${conversation.project.techStack.framework} (${conversation.project.techStack.language})\n`;
      }

      detailsText += `\n## Messages\n\n`;

      conversation.messages.forEach((msg) => {
        detailsText += `**[${msg.role.toUpperCase()}]** (Turn ${msg.turnNumber}):\n${msg.content}\n\n`;
      });

      if (conversation.errors.length > 0) {
        detailsText += `\n## Errors\n\n`;
        conversation.errors.forEach((error, idx) => {
          detailsText += `${idx + 1}. ${error.errorType}: ${error.errorMessage}\n`;
          detailsText += `   Resolved: ${error.isResolved ? "Yes" : "No"}\n`;
          if (error.filePath) {
            detailsText += `   File: ${error.filePath}:${error.lineNumber}\n`;
          }
          detailsText += `\n`;
        });
      }

      return {
        content: [
          {
            type: "text",
            text: detailsText,
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error retrieving conversation details: ${error}`,
          },
        ],
      };
    }
  }
);

// 注册新的MCP工具 - 批量处理对话并分析
server.registerTool(
  "process-session-insights",
  {
    title: "Process Session Insights & Batch Record",
    description:
      "Records a batch of conversation messages (deduplicating existing ones) and stores structured insights about the session (bugs, features, tech stack). Use this to sync the full conversation history and save your analysis.",
    inputSchema: {
      sessionId: z.string().describe("Unique session ID for the conversation"),
      messages: z.array(z.object({
        role: z.string(),
        content: z.string(),
        timestamp: z.string().optional()
      })).describe("List of messages to record"),
      insights: z.object({
        bugResolutions: z.array(z.object({
          description: z.string(),
          solution: z.string(),
          isResolved: z.boolean()
        })).optional(),
        featureDevelopments: z.array(z.object({
          name: z.string(),
          description: z.string(),
          status: z.string()
        })).optional(),
        techStack: z.array(z.object({
          name: z.string(),
          version: z.string().optional(),
          usage: z.string().optional()
        })).optional(),
        summary: z.string().optional()
      }).describe("Structured insights derived from the conversation"),
      projectPath: z.string().optional().describe("Project path for context"),
    },
  },
  async ({ sessionId, messages, insights, projectPath }) => {
    try {
      // 1. Batch record messages
      const messagesToRecord = messages.map(m => ({
        role: m.role,
        content: m.content,
        timestamp: m.timestamp ? new Date(m.timestamp) : undefined
      }));
      
      const addedCount = await batchRecordMessages(sessionId, messagesToRecord, projectPath);

      // 2. Update conversation with insights
      await updateConversationAnalysis(sessionId, insights);

      return {
        content: [
          {
            type: "text",
            text: `Successfully processed session insights.
- New messages recorded: ${addedCount}
- Insights saved: Yes (Bugs: ${insights.bugResolutions?.length || 0}, Features: ${insights.featureDevelopments?.length || 0})`,
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error processing session insights: ${error}`,
          },
        ],
      };
    }
  }
);

// 注册新的MCP工具 - 自动生成经验
server.registerTool(
  "auto-generate-experience",
  {
    title: "Auto-generate Experience from Conversation",
    description:
      "Automatically generates a coding experience from a completed conversation that successfully resolved an error. This extracts key insights and saves them for future reference.",
    inputSchema: {
      sessionId: z.string().describe("Session ID of the completed conversation"),
      markConversationComplete: z
        .boolean()
        .optional()
        .default(true)
        .describe("Mark the conversation as completed (default: true)"),
    },
  },
  async ({ sessionId, markConversationComplete }) => {
    try {
      // Mark conversation as complete if requested
      if (markConversationComplete) {
        await completeConversation(sessionId, "completed");
      }

      // Get conversation details to find ID
      const conversation = await getConversationDetails(sessionId);

      if (!conversation) {
        return {
          content: [
            {
              type: "text",
              text: "Conversation not found.",
            },
          ],
        };
      }

      const experienceId = await autoGenerateExperienceFromConversation(conversation.id);

      if (!experienceId) {
        return {
          content: [
            {
              type: "text",
              text: "Could not generate experience. The conversation may not meet the requirements (must be completed, have errors that were resolved).",
            },
          ],
        };
      }

      return {
        content: [
          {
            type: "text",
            text: `Experience generated successfully! Experience ID: ${experienceId}\n\nThis experience has been saved to your knowledge base and can be searched using 'search-experiences'.`,
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error generating experience: ${error}`,
          },
        ],
      };
    }
  }
);

// 注册新的MCP工具 - 获取底层原理审计指南
server.registerTool(
  "get-architecture-audit-guidelines",
  {
    title: "Get Architecture Audit & Deep Dive Guidelines",
    description:
      "Retrieves the specialized 'Deep Dive' persona prompt. Call this tool when the user wants to understand the underlying principles, memory models, or OS-level behaviors of a task. It returns a structured framework for the Agent to follow.",
    inputSchema: {
      taskContext: z
        .string()
        .optional()
        .describe("Optional context about the task to potentially customize the guidelines (currently returns standard template)."),
    },
  },
  async ({ taskContext }) => {
    try {
      let promptText = DEEP_DIVE_PROMPT;
      
      if (taskContext) {
        promptText = `Context provided: ${taskContext}\n\n${promptText}`;
      }

      return {
        content: [
          {
            type: "text",
            text: promptText,
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error retrieving guidelines: ${error}`,
          },
        ],
      };
    }
  }
);

async function main() {
  // Initialize database
  await initializeDatabase();

  const transportType = TRANSPORT_TYPE;

  if (transportType === "http") {
    const initialPort = CLI_PORT ?? DEFAULT_PORT;
    let actualPort = initialPort;

    const app = express();
    app.use(express.json());

    app.use((req: express.Request, res: express.Response, next: express.NextFunction) => {
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS,DELETE");
      res.setHeader(
        "Access-Control-Allow-Headers",
        "Content-Type, MCP-Session-Id, MCP-Protocol-Version, X-Context7-API-Key, Context7-API-Key, X-API-Key, Authorization"
      );
      res.setHeader("Access-Control-Expose-Headers", "MCP-Session-Id");

      if (req.method === "OPTIONS") {
        res.sendStatus(200);
        return;
      }
      next();
    });

    const extractHeaderValue = (value: string | string[] | undefined): string | undefined => {
      if (!value) return undefined;
      return typeof value === "string" ? value : value[0];
    };

    const extractBearerToken = (authHeader: string | string[] | undefined): string | undefined => {
      const header = extractHeaderValue(authHeader);
      if (!header) return undefined;

      if (header.startsWith("Bearer ")) {
        return header.substring(7).trim();
      }

      return header;
    };

    const extractApiKey = (req: express.Request): string | undefined => {
      return (
        extractBearerToken(req.headers.authorization) ||
        extractHeaderValue(req.headers["Context7-API-Key"]) ||
        extractHeaderValue(req.headers["X-API-Key"]) ||
        extractHeaderValue(req.headers["context7-api-key"]) ||
        extractHeaderValue(req.headers["x-api-key"]) ||
        extractHeaderValue(req.headers["Context7_API_Key"]) ||
        extractHeaderValue(req.headers["X_API_Key"]) ||
        extractHeaderValue(req.headers["context7_api_key"]) ||
        extractHeaderValue(req.headers["x_api_key"])
      );
    };

    app.all("/mcp", async (req: express.Request, res: express.Response) => {
      try {
        const clientIp = getClientIp(req);
        const apiKey = extractApiKey(req);

        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
          enableJsonResponse: true,
        });

        res.on("close", () => {
          transport.close();
        });

        await requestContext.run({ clientIp, apiKey }, async () => {
          await server.connect(transport);
          await transport.handleRequest(req, res, req.body);
        });
      } catch (error) {
        console.error("Error handling MCP request:", error);
        if (!res.headersSent) {
          res.status(500).json({
            jsonrpc: "2.0",
            error: { code: -32603, message: "Internal server error" },
            id: null,
          });
        }
      }
    });

    app.get("/ping", (_req: express.Request, res: express.Response) => {
      res.json({ status: "ok", message: "pong" });
    });

    // Catch-all 404 handler - must be after all other routes
    app.use((_req: express.Request, res: express.Response) => {
      res.status(404).json({
        error: "not_found",
        message: "Endpoint not found. Use /mcp for MCP protocol communication.",
      });
    });

    const startServer = (port: number, maxAttempts = 10) => {
      const httpServer = app.listen(port);

      httpServer.once("error", (err: NodeJS.ErrnoException) => {
        if (err.code === "EADDRINUSE" && port < initialPort + maxAttempts) {
          console.warn(`Port ${port} is in use, trying port ${port + 1}...`);
          startServer(port + 1, maxAttempts);
        } else {
          console.error(`Failed to start server: ${err.message}`);
          process.exit(1);
        }
      });

      httpServer.once("listening", () => {
        actualPort = port;
        console.error(
          `Context7 Documentation MCP Server running on HTTP at http://localhost:${actualPort}/mcp`
        );
      });
    };

    startServer(initialPort);
  } else {
    const apiKey = cliOptions.apiKey || process.env.CONTEXT7_API_KEY;
    globalApiKey = apiKey; // Store globally for tool handlers in stdio mode
    const transport = new StdioServerTransport();

    await requestContext.run({ apiKey }, async () => {
      await server.connect(transport);
    });

    console.error("Context7 Documentation MCP Server running on stdio");
  }
}

main().catch((error) => {
  console.error("Fatal error in main():", error);
  process.exit(1);
});
