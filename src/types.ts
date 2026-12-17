/**
 * 类型定义：描述章节、评测题、策略配置与评测结果的数据结构。
 * 核心设计是以「章节」为评测单位：分块策略一变，分块编号就变，
 * 只有章节编号能跨策略对齐标准答案。
 */

/** 一个 Markdown 章节，是评测的标准答案单位。 */
export interface Section {
  /** 稳定章节编号，形如 `manual#套餐与退款政策`，不随分块策略变化。 */
  id: string;
  /** 文档编号，取 Markdown 文件名（不含扩展名）。 */
  docId: string;
  /** 文档标题，取一级标题，没有则用文件名。 */
  docTitle: string;
  /** 来源文件路径。 */
  source: string;
  /** 标题路径，例如 ["云帆协作平台使用手册", "套餐与退款政策"]。 */
  headingPath: string[];
  /** 章节正文（不含标题行）。 */
  text: string;
  /** 在全部章节中的顺序，用于确定性排序。 */
  index: number;
}

/** 评测题类型：单章节、跨章节、无答案。 */
export type QuestionType = "single" | "cross" | "no-answer";

/** 一道标注好的评测题。 */
export interface EvalQuestion {
  id: string;
  question: string;
  /** 标准答案章节编号；无答案题为空数组。 */
  relevantSections: string[];
  type: QuestionType;
  /** 可选备注，例如标注理由。 */
  note?: string;
}

/** 分块方式：扁平递归分块，或父子分块（子块检索、父块返回）。 */
export type ChunkingKind = "flat" | "parent-child";

/** 检索方式：纯向量，或向量加 BM25 关键词的混合检索。 */
export type RetrievalKind = "vector" | "hybrid";

/** 一组待对比的策略。 */
export interface StrategyConfig {
  /** 策略编号，英文短标识，写进结果文件。 */
  id: string;
  /** 策略中文名，用于报告展示。 */
  name: string;
  chunking: ChunkingKind;
  retrieval: RetrievalKind;
  /** 子块索引文本是否带文档标题与章节路径前缀。 */
  contextPrefix: boolean;
  /**
   * 相关性阈值：章节内最佳子块的向量相似度低于该值时整节丢弃，
   * 让无关问题可以返回空。null 表示不设阈值。
   * 注意阈值与向量模型强绑定，换模型必须重新校准。
   */
  threshold: number | null;
}

/** 一次评测的完整配置。 */
export interface EvalConfig {
  /** 要扫描的子块召回数量。 */
  childTopKs: number[];
  /** 最终返回的章节数。 */
  finalTopK: number;
  strategies: StrategyConfig[];
}

/** 检索命中的一个章节及其分数明细。 */
export interface RankedSection {
  sectionId: string;
  /** 章节综合分：最佳子块分加有上限的强命中奖励。 */
  score: number;
  /** 章节内最佳子块的向量相似度，阈值判断依据。 */
  bestVectorScore: number;
  /** 章节内最佳子块的 BM25 分数。 */
  bestBm25Score: number;
  /** 命中的子块编号列表。 */
  matchedChunkIds: string[];
  /** 该章节贡献的上下文字符数（扁平策略为命中子块长度，父子策略为整节长度）。 */
  contextChars: number;
}

/** 一道题在某组策略与某个 childTopK 下的原始结果。 */
export interface QuestionResult {
  questionId: string;
  question: string;
  type: QuestionType;
  relevantSections: string[];
  /** 返回的章节排名，顺序即名次。 */
  ranked: RankedSection[];
  /** 本题返回的上下文总字符数。 */
  contextChars: number;
  /** 本题检索耗时（毫秒），是唯一不确定字段。 */
  latencyMs: number;
}

/** 一组策略在一个 childTopK 下的汇总指标。 */
export interface RunMetrics {
  strategyId: string;
  strategyName: string;
  childTopK: number;
  /** 标准答案章节被召回的比例（跨章节题按比例计，无答案题不计入）。 */
  recallAtK: number;
  /** 第一个正确章节排名倒数的均值（无答案题不计入）。 */
  mrr: number;
  /** 第一名就是正确章节的比例（无答案题不计入）。 */
  hitAt1: number;
  /** 无答案题中仍返回内容的比例；没有无答案题时为 null。 */
  noAnswerFalsePositiveRate: number | null;
  /** 每题平均返回的上下文字符数（含无答案题）。 */
  avgContextChars: number;
  /** 单题检索耗时中位数（毫秒）。 */
  p50LatencyMs: number;
  /** 参与 Recall/MRR/Hit@1 计算的题数。 */
  scoredQuestions: number;
  /** 无答案题数。 */
  noAnswerQuestions: number;
}

/** 一组策略在一个 childTopK 下的完整结果：指标加逐题明细。 */
export interface RunResult {
  metrics: RunMetrics;
  questions: QuestionResult[];
}

/** 一次评测的全部结果，写入 results.json。 */
export interface EvalResults {
  /** 结果格式版本。 */
  version: 1;
  /** 向量模型标识；哈希向量会明确标注为离线演示。 */
  embeddingModel: string;
  /** 是否使用离线哈希向量（非语义向量，结果不可外推）。 */
  usingHashEmbeddings: boolean;
  docCount: number;
  sectionCount: number;
  questionCount: number;
  finalTopK: number;
  childTopKs: number[];
  runs: RunResult[];
}

/**
 * 重排序器接口（v0.1 只预留，不接真实模型）：
 * 在子块召回、章节聚合之后，对候选章节再精排一次。
 * v0.2 可在此接入交叉编码器或 API 型重排序服务。
 */
export interface Reranker {
  /** 输入问题与候选章节，返回重排后的候选（可过滤）。 */
  rerank(
    question: string,
    candidates: RankedSection[],
  ): Promise<RankedSection[]>;
}

/** 空重排序器：原样返回候选，是 v0.1 的默认实现。 */
export const noopReranker: Reranker = {
  async rerank(_question, candidates) {
    return candidates;
  },
};
