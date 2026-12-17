/**
 * 配置模块：内置 6 组预设策略，并支持从 JSON 文件加载自定义实验配置。
 * 预设不做全组合爆炸，只对比最有信息量的几个开关：
 * 分块方式、混合检索、上下文前缀、相关性阈值。
 */

import { readFile } from "node:fs/promises";
import type { EvalConfig, StrategyConfig } from "./types.js";

/**
 * 相关性阈值默认值（向量余弦相似度）。
 * 该值按离线哈希向量的分数分布选取；换真实向量模型后必须用自己的
 * 评测集重新校准，不要照抄。
 */
export const DEFAULT_THRESHOLD = 0.3;

/** 内置 6 组预设策略。 */
export const PRESET_STRATEGIES: StrategyConfig[] = [
  {
    id: "flat-vector",
    name: "扁平分块 · 纯向量",
    chunking: "flat",
    retrieval: "vector",
    contextPrefix: false,
    threshold: null,
  },
  {
    id: "flat-hybrid",
    name: "扁平分块 · 混合检索",
    chunking: "flat",
    retrieval: "hybrid",
    contextPrefix: false,
    threshold: null,
  },
  {
    id: "parent-child-vector",
    name: "父子分块 · 纯向量",
    chunking: "parent-child",
    retrieval: "vector",
    contextPrefix: false,
    threshold: null,
  },
  {
    id: "parent-child-hybrid",
    name: "父子分块 · 混合检索",
    chunking: "parent-child",
    retrieval: "hybrid",
    contextPrefix: false,
    threshold: null,
  },
  {
    id: "parent-child-hybrid-prefix",
    name: "父子分块 · 混合检索 · 上下文前缀",
    chunking: "parent-child",
    retrieval: "hybrid",
    contextPrefix: true,
    threshold: null,
  },
  {
    id: "parent-child-hybrid-prefix-threshold",
    name: "父子分块 · 混合检索 · 上下文前缀 · 相关性阈值",
    chunking: "parent-child",
    retrieval: "hybrid",
    contextPrefix: true,
    threshold: DEFAULT_THRESHOLD,
  },
];

/** 默认实验配置：6 组策略，扫描 5 个 childTopK，最终返回 4 节。 */
export function defaultConfig(): EvalConfig {
  return {
    childTopKs: [1, 3, 5, 10, 30],
    finalTopK: 4,
    strategies: PRESET_STRATEGIES,
  };
}

/** 校验一份配置对象，字段缺失时用默认值补齐，非法值直接报错。 */
export function parseConfig(raw: unknown): EvalConfig {
  const fallback = defaultConfig();
  if (raw === null || typeof raw !== "object") {
    throw new Error("配置文件内容必须是 JSON 对象");
  }
  const item = raw as Record<string, unknown>;

  const childTopKs = item.childTopKs ?? fallback.childTopKs;
  if (
    !Array.isArray(childTopKs) ||
    childTopKs.length === 0 ||
    childTopKs.some((k) => !Number.isInteger(k) || (k as number) < 1)
  ) {
    throw new Error("配置 childTopKs 必须是非空的正整数数组");
  }

  const finalTopK = item.finalTopK ?? fallback.finalTopK;
  if (!Number.isInteger(finalTopK) || (finalTopK as number) < 1) {
    throw new Error("配置 finalTopK 必须是正整数");
  }

  const strategies = item.strategies ?? fallback.strategies;
  if (!Array.isArray(strategies) || strategies.length === 0) {
    throw new Error("配置 strategies 必须是非空数组");
  }
  const seenIds = new Set<string>();
  const parsedStrategies = strategies.map((entry, i) => {
    const s = entry as Record<string, unknown>;
    const id = s.id;
    if (typeof id !== "string" || id.length === 0) {
      throw new Error(`配置 strategies[${i}] 缺少字符串字段 id`);
    }
    if (seenIds.has(id)) throw new Error(`配置 strategies 编号重复：${id}`);
    seenIds.add(id);
    if (s.chunking !== "flat" && s.chunking !== "parent-child") {
      throw new Error(`策略 ${id} 的 chunking 必须是 flat 或 parent-child`);
    }
    if (s.retrieval !== "vector" && s.retrieval !== "hybrid") {
      throw new Error(`策略 ${id} 的 retrieval 必须是 vector 或 hybrid`);
    }
    const threshold = s.threshold ?? null;
    if (
      threshold !== null &&
      (typeof threshold !== "number" || threshold < -1 || threshold > 1)
    ) {
      throw new Error(`策略 ${id} 的 threshold 必须是 -1 到 1 之间的数字或 null`);
    }
    return {
      id,
      name: typeof s.name === "string" && s.name ? s.name : id,
      chunking: s.chunking,
      retrieval: s.retrieval,
      contextPrefix: s.contextPrefix === true,
      threshold,
    } as StrategyConfig;
  });

  return {
    childTopKs: childTopKs as number[],
    finalTopK: finalTopK as number,
    strategies: parsedStrategies,
  };
}

/** 从 JSON 文件加载实验配置。 */
export async function loadConfig(path: string): Promise<EvalConfig> {
  const text = await readFile(path, "utf-8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`配置文件 ${path} 不是合法 JSON`);
  }
  return parseConfig(parsed);
}
