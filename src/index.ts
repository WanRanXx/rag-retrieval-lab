/**
 * 库入口：导出评测所需的类型与函数，供其他项目以编程方式调用。
 * 命令行用法见 cli.ts 与 README。
 */

export { Bm25Index } from "./bm25.js";
export { buildChunks, recursiveSplit, CHUNK_SIZES, type Chunk } from "./chunking.js";
export {
  defaultConfig,
  loadConfig,
  parseConfig,
  PRESET_STRATEGIES,
  DEFAULT_THRESHOLD,
} from "./config.js";
export {
  loadDataset,
  parseDataset,
  validateDatasetSections,
} from "./dataset.js";
export {
  cosineSimilarity,
  createEmbeddings,
  HashEmbeddings,
  OpenAiCompatibleEmbeddings,
  type EmbeddingProvider,
  type OpenAiCompatibleOptions,
} from "./embeddings.js";
export { evaluate, type EvaluateOptions } from "./evaluate.js";
export {
  hitAt1Of,
  median,
  recallOf,
  reciprocalRankOf,
  summarizeRun,
} from "./metrics.js";
export { renderConsoleSummary, renderReport } from "./report.js";
export { loadSectionsFromDir, splitMarkdownIntoSections } from "./sections.js";
export { tokenize } from "./tokenize.js";
export {
  noopReranker,
  type ChunkingKind,
  type EvalConfig,
  type EvalQuestion,
  type EvalResults,
  type QuestionResult,
  type QuestionType,
  type RankedSection,
  type Reranker,
  type RetrievalKind,
  type RunMetrics,
  type RunResult,
  type Section,
  type StrategyConfig,
} from "./types.js";
