import { readFileSync, existsSync } from "fs";
import { join } from "path";
import { getPrismaClient } from "./database.js";

export interface TechStackInfo {
  category: string;
  framework: string;
  language: string;
  version?: string;
  subCategory?: string;
}

/**
 * 检测项目的技术栈
 * @param projectPath 项目路径
 * @returns 技术栈信息
 */
export async function detectTechStack(projectPath: string): Promise<TechStackInfo> {
  // 尝试检测前端项目
  const frontendStack = await detectFrontendStack(projectPath);
  if (frontendStack) return frontendStack;

  // 尝试检测后端项目
  const backendStack = await detectBackendStack(projectPath);
  if (backendStack) return backendStack;

  // 尝试检测移动端项目
  const mobileStack = await detectMobileStack(projectPath);
  if (mobileStack) return mobileStack;

  // 默认返回
  return {
    category: "unknown",
    framework: "unknown",
    language: "unknown",
  };
}

/**
 * 检测前端技术栈
 */
async function detectFrontendStack(projectPath: string): Promise<TechStackInfo | null> {
  const packageJsonPath = join(projectPath, "package.json");

  if (!existsSync(packageJsonPath)) {
    return null;
  }

  try {
    const packageJson = JSON.parse(readFileSync(packageJsonPath, "utf-8"));
    const deps = { ...packageJson.dependencies, ...packageJson.devDependencies };

    // 检测 React
    if (deps.react) {
      const framework = detectReactFramework(deps);
      const version = deps.react?.replace(/[\^~]/, "");

      return {
        category: "frontend",
        framework: framework.name,
        language: deps.typescript ? "TypeScript" : "JavaScript",
        version: framework.version || version,
        subCategory: framework.type,
      };
    }

    // 检测 Vue
    if (deps.vue) {
      const framework = detectVueFramework(deps);
      const version = deps.vue?.replace(/[\^~]/, "");
      const vueVersion = version?.startsWith("3") ? "Vue3" : version?.startsWith("2") ? "Vue2" : "Vue";

      return {
        category: "frontend",
        framework: framework.name || vueVersion,
        language: deps.typescript ? "TypeScript" : "JavaScript",
        version: framework.version || version,
        subCategory: framework.type,
      };
    }

    // 检测 Angular
    if (deps["@angular/core"]) {
      const version = deps["@angular/core"]?.replace(/[\^~]/, "");

      return {
        category: "frontend",
        framework: "Angular",
        language: "TypeScript",
        version,
        subCategory: "SPA",
      };
    }

    // 检测 Svelte
    if (deps.svelte) {
      const framework = deps["@sveltejs/kit"] ? "SvelteKit" : "Svelte";
      const version = deps.svelte?.replace(/[\^~]/, "");

      return {
        category: "frontend",
        framework,
        language: deps.typescript ? "TypeScript" : "JavaScript",
        version,
        subCategory: deps["@sveltejs/kit"] ? "SSR" : "SPA",
      };
    }

    // 通用前端项目
    if (deps.webpack || deps.vite || deps.rollup) {
      return {
        category: "frontend",
        framework: deps.vite ? "Vite" : deps.webpack ? "Webpack" : "Rollup",
        language: deps.typescript ? "TypeScript" : "JavaScript",
        subCategory: "Custom",
      };
    }
  } catch (error) {
    console.error("Error detecting frontend stack:", error);
  }

  return null;
}

/**
 * 检测 React 框架
 */
function detectReactFramework(deps: Record<string, string>): { name: string; type: string; version?: string } {
  if (deps.next) {
    return {
      name: "Next.js",
      type: "SSR",
      version: deps.next?.replace(/[\^~]/, ""),
    };
  }

  if (deps.gatsby) {
    return {
      name: "Gatsby",
      type: "SSG",
      version: deps.gatsby?.replace(/[\^~]/, ""),
    };
  }

  if (deps.remix || deps["@remix-run/react"]) {
    return {
      name: "Remix",
      type: "SSR",
      version: deps.remix?.replace(/[\^~]/, "") || deps["@remix-run/react"]?.replace(/[\^~]/, ""),
    };
  }

  return {
    name: "React",
    type: "SPA",
  };
}

/**
 * 检测 Vue 框架
 */
function detectVueFramework(deps: Record<string, string>): { name: string; type: string; version?: string } {
  if (deps.nuxt) {
    const version = deps.nuxt?.replace(/[\^~]/, "");
    const nuxtVersion = version?.startsWith("3") ? "Nuxt3" : version?.startsWith("2") ? "Nuxt2" : "Nuxt";

    return {
      name: nuxtVersion,
      type: "SSR",
      version,
    };
  }

  if (deps.vitepress) {
    return {
      name: "VitePress",
      type: "SSG",
      version: deps.vitepress?.replace(/[\^~]/, ""),
    };
  }

  return {
    name: "Vue",
    type: "SPA",
  };
}

/**
 * 检测后端技术栈
 */
async function detectBackendStack(projectPath: string): Promise<TechStackInfo | null> {
  // Node.js 后端
  const packageJsonPath = join(projectPath, "package.json");
  if (existsSync(packageJsonPath)) {
    try {
      const packageJson = JSON.parse(readFileSync(packageJsonPath, "utf-8"));
      const deps = { ...packageJson.dependencies, ...packageJson.devDependencies };

      if (deps.express) {
        return {
          category: "backend",
          framework: "Express",
          language: deps.typescript ? "TypeScript" : "JavaScript",
          version: deps.express?.replace(/[\^~]/, ""),
        };
      }

      if (deps.koa) {
        return {
          category: "backend",
          framework: "Koa",
          language: deps.typescript ? "TypeScript" : "JavaScript",
          version: deps.koa?.replace(/[\^~]/, ""),
        };
      }

      if (deps.fastify) {
        return {
          category: "backend",
          framework: "Fastify",
          language: deps.typescript ? "TypeScript" : "JavaScript",
          version: deps.fastify?.replace(/[\^~]/, ""),
        };
      }

      if (deps["@nestjs/core"]) {
        return {
          category: "backend",
          framework: "NestJS",
          language: "TypeScript",
          version: deps["@nestjs/core"]?.replace(/[\^~]/, ""),
        };
      }
    } catch (error) {
      console.error("Error detecting Node.js backend:", error);
    }
  }

  // Python 后端
  const requirementsPath = join(projectPath, "requirements.txt");
  const pyprojectPath = join(projectPath, "pyproject.toml");

  if (existsSync(requirementsPath)) {
    try {
      const requirements = readFileSync(requirementsPath, "utf-8");

      if (requirements.includes("django")) {
        return {
          category: "backend",
          framework: "Django",
          language: "Python",
        };
      }

      if (requirements.includes("flask")) {
        return {
          category: "backend",
          framework: "Flask",
          language: "Python",
        };
      }

      if (requirements.includes("fastapi")) {
        return {
          category: "backend",
          framework: "FastAPI",
          language: "Python",
        };
      }
    } catch (error) {
      console.error("Error detecting Python backend:", error);
    }
  }

  if (existsSync(pyprojectPath)) {
    try {
      const pyproject = readFileSync(pyprojectPath, "utf-8");

      if (pyproject.includes("django")) {
        return {
          category: "backend",
          framework: "Django",
          language: "Python",
        };
      }

      if (pyproject.includes("flask")) {
        return {
          category: "backend",
          framework: "Flask",
          language: "Python",
        };
      }

      if (pyproject.includes("fastapi")) {
        return {
          category: "backend",
          framework: "FastAPI",
          language: "Python",
        };
      }
    } catch (error) {
      console.error("Error detecting Python backend:", error);
    }
  }

  // Go 后端
  const goModPath = join(projectPath, "go.mod");
  if (existsSync(goModPath)) {
    try {
      const goMod = readFileSync(goModPath, "utf-8");

      if (goMod.includes("gin-gonic/gin")) {
        return {
          category: "backend",
          framework: "Gin",
          language: "Go",
        };
      }

      if (goMod.includes("gofiber/fiber")) {
        return {
          category: "backend",
          framework: "Fiber",
          language: "Go",
        };
      }

      return {
        category: "backend",
        framework: "Go",
        language: "Go",
      };
    } catch (error) {
      console.error("Error detecting Go backend:", error);
    }
  }

  return null;
}

/**
 * 检测移动端技术栈
 */
async function detectMobileStack(projectPath: string): Promise<TechStackInfo | null> {
  // React Native
  const packageJsonPath = join(projectPath, "package.json");
  if (existsSync(packageJsonPath)) {
    try {
      const packageJson = JSON.parse(readFileSync(packageJsonPath, "utf-8"));
      const deps = { ...packageJson.dependencies, ...packageJson.devDependencies };

      if (deps["react-native"]) {
        return {
          category: "mobile",
          framework: "React Native",
          language: deps.typescript ? "TypeScript" : "JavaScript",
          version: deps["react-native"]?.replace(/[\^~]/, ""),
        };
      }

      if (deps.expo) {
        return {
          category: "mobile",
          framework: "Expo",
          language: deps.typescript ? "TypeScript" : "JavaScript",
          version: deps.expo?.replace(/[\^~]/, ""),
        };
      }
    } catch (error) {
      console.error("Error detecting React Native:", error);
    }
  }

  // Flutter
  const pubspecPath = join(projectPath, "pubspec.yaml");
  if (existsSync(pubspecPath)) {
    try {
      const pubspec = readFileSync(pubspecPath, "utf-8");
      if (pubspec.includes("flutter:")) {
        return {
          category: "mobile",
          framework: "Flutter",
          language: "Dart",
        };
      }
    } catch (error) {
      console.error("Error detecting Flutter:", error);
    }
  }

  // iOS
  const xcodeproj = join(projectPath, "*.xcodeproj");
  const xcworkspace = join(projectPath, "*.xcworkspace");
  if (existsSync(xcodeproj) || existsSync(xcworkspace)) {
    return {
      category: "mobile",
      framework: "iOS Native",
      language: "Swift",
    };
  }

  // Android
  const buildGradle = join(projectPath, "app", "build.gradle");
  if (existsSync(buildGradle)) {
    return {
      category: "mobile",
      framework: "Android Native",
      language: "Kotlin",
    };
  }

  return null;
}

/**
 * 查找或创建技术栈记录
 * @param techStackInfo 技术栈信息
 * @returns 技术栈ID
 */
export async function findOrCreateTechStack(techStackInfo: TechStackInfo): Promise<string> {
  const prisma = getPrismaClient();

  // 尝试查找已存在的技术栈
  const existing = await prisma.techStack.findFirst({
    where: {
      category: techStackInfo.category,
      framework: techStackInfo.framework,
      language: techStackInfo.language,
      version: techStackInfo.version,
    },
  });

  if (existing) {
    return existing.id;
  }

  // 创建新的技术栈记录
  const newTechStack = await prisma.techStack.create({
    data: {
      category: techStackInfo.category,
      framework: techStackInfo.framework,
      language: techStackInfo.language,
      version: techStackInfo.version,
      subCategory: techStackInfo.subCategory,
    },
  });

  return newTechStack.id;
}
