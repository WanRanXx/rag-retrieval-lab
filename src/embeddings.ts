/**
 * 向量模型模块：决定子块和问题用什么模型转成向量。
 * 配置了 OpenAI 兼容接口时用真实向量；没有配置时退回本地哈希向量，
 * 让演示和测试可以离线跑通完整流程（哈希向量非语义向量，结果不可外推）。
 */

import { tokenize } from "./tokenize.js";

/** 向量提供方接口：批量向量化文档、向量化单个问题。 */
export interface EmbeddingProvider {
  /** 模型标识，写进报告，例如 `openai:text-embedding-3-small` 或 `local:hash-384`。 */
  readonly modelName: string;
  /** 是否为离线哈希向量（报告需标注局限）。 */
  readonly isHash: boolean;
  embedDocuments(texts: string[]): Promise<number[][]>;
  embedQuery(text: string): Promise<number[]>;
}

/**
 * 离线演示用的确定性哈希向量（复用自 parent-child-rag-ts）：
 * 把词和中文双字组合哈希进固定维度，只能反映字面重叠、没有语义理解。
 */
export class HashEmbeddings implements EmbeddingProvider {
  readonly modelName = "local:hash-384";
  readonly isHash = true;
  private readonly dimensions: number;

  constructor(dimensions = 384) {
    this.dimensions = dimensions;
  }

  /** 把一段文本转成归一化向量：词频越高权重越大，最后做长度归一化方便算余弦相似度。 */
  private embed(text: string): number[] {
    const vector = new Array<number>(this.dimensions).fill(0);
    const counts = new Map<string, number>();
    for (const token of tokenize(text)) {
      counts.set(token, (counts.get(token) ?? 0) + 1);
    }

    for (const [token, count] of counts) {
      // FNV-1a 哈希，符号位用来减少哈希碰撞带来的假相关。
      let hash = 0x811c9dc5;
      for (const char of token) {
        hash ^= char.codePointAt(0) ?? 0;
        hash = Math.imul(hash, 0x01000193);
      }
      const index = Math.abs(hash) % this.dimensions;
      const sign = hash & 1 ? 1 : -1;
      vector[index]! += sign * Math.log1p(count);
    }

    const norm = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0)) || 1;
    return vector.map((v) => v / norm);
  }

  async embedDocuments(texts: string[]): Promise<number[][]> {
    return texts.map((text) => this.embed(text));
  }

  async embedQuery(text: string): Promise<number[]> {
    return this.embed(text);
  }
}

/** OpenAI 兼容向量接口的配置。 */
export interface OpenAiCompatibleOptions {
  apiKey: string;
  /** 接口根地址，例如 https://api.openai.com/v1，不要带 /embeddings 后缀。 */
  baseUrl: string;
  model: string;
}

/**
 * OpenAI 兼容的向量接口实现：直接调用 POST {baseUrl}/embeddings，
 * 不引入 SDK，任何兼容该协议的服务（官方或第三方网关）都能用。
 */
export class OpenAiCompatibleEmbeddings implements EmbeddingProvider {
  readonly modelName: string;
  readonly isHash = false;
  private readonly options: OpenAiCompatibleOptions;

  constructor(options: OpenAiCompatibleOptions) {
    this.options = options;
    this.modelName = `openai-compatible:${options.model}`;
  }

  async embedDocuments(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const response = await fetch(
      `${this.options.baseUrl.replace(/\/$/, "")}/embeddings`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.options.apiKey}`,
        },
        body: JSON.stringify({ model: this.options.model, input: texts }),
      },
    );
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(
        `向量接口请求失败（HTTP ${response.status}）：${detail.slice(0, 200)}`,
      );
    }
    const payload = (await response.json()) as {
      data?: { index: number; embedding: number[] }[];
    };
    if (!payload.data || payload.data.length !== texts.length) {
      throw new Error("向量接口返回的数据条数与输入不一致，请检查模型与接口配置");
    }
    // 接口不保证返回顺序，按 index 对齐回输入顺序。
    return [...payload.data]
      .sort((a, b) => a.index - b.index)
      .map((item) => item.embedding);
  }

  async embedQuery(text: string): Promise<number[]> {
    const [vector] = await this.embedDocuments([text]);
    return vector!;
  }
}

/**
 * 按环境变量创建向量提供方：
 * - EMBEDDING_API_KEY（或 OPENAI_API_KEY）存在时用 OpenAI 兼容接口，
 *   地址取 EMBEDDING_BASE_URL（或 OPENAI_BASE_URL），模型取 EMBEDDING_MODEL；
 * - 否则用离线哈希向量。
 */
export function createEmbeddings(
  env: NodeJS.ProcessEnv = process.env,
): EmbeddingProvider {
  const apiKey = env.EMBEDDING_API_KEY ?? env.OPENAI_API_KEY;
  if (!apiKey) {
    return new HashEmbeddings();
  }
  return new OpenAiCompatibleEmbeddings({
    apiKey,
    baseUrl:
      env.EMBEDDING_BASE_URL ??
      env.OPENAI_BASE_URL ??
      "https://api.openai.com/v1",
    model: env.EMBEDDING_MODEL ?? "text-embedding-3-small",
  });
}

/** 计算两个向量的余弦相似度，越接近 1 表示越相近。 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) {
    throw new Error(
      `向量维度不一致（${a.length} vs ${b.length}），索引和查询用的向量模型可能不同`,
    );
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i]! * b[i]!;
    normA += a[i]! * a[i]!;
    normB += b[i]! * b[i]!;
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB) || 1);
}
