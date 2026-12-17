/**
 * 评测引擎：对每组策略建索引，逐题检索，聚合到章节级并计算指标。
 * 流程与 parent-child-rag-ts 的检索器一致：子块层向量与 BM25 融合排名，
 * 再按章节去重聚合；不同之处是这里把分块、检索、前缀、阈值都做成开关，
 * 并对 childTopK 做扫描对比。
 */

import { Bm25Index } from "./bm25.js";
import { buildChunks, type Chunk } from "./chunking.js";
import { validateDatasetSections } from "./dataset.js";
import { cosineSimilarity, type EmbeddingProvider } from "./embeddings.js";
import { summarizeRun } from "./metrics.js";
import {
  noopReranker,
  type EvalConfig,
  type EvalQuestion,
  type EvalResults,
  type QuestionResult,
  type RankedSection,
  type Reranker,
  type RunResult,
  type Section,
  type StrategyConfig,
} from "./types.js";

/** 一组策略的内存索引：子块、子块向量、BM25 索引。 */
interface StrategyIndex {
  strategy: StrategyConfig;
  chunks: Chunk[];
  vectors: number[][];
  bm25: Bm25Index;
}

/** 子块层命中：融合分与两路原始分。 */
interface ChunkHit {
  chunk: Chunk;
  score: number;
  vectorScore: number;
  bm25Score: number;
}

const RRF_K = 60;

/** 把一列分数转成名次（1 起），只保留正分；同分按下标顺序，保证确定性。 */
function ranks(scores: number[]): Map<number, number> {
  const order = scores
    .map((score, index) => ({ score, index }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index);
  return new Map(order.map((item, i) => [item.index, i + 1]));
}

/**
 * 子块层检索：纯向量直接用余弦相似度排序；
 * 混合检索把向量名次与 BM25 名次用倒数排名融合（RRF）。
 * 返回融合分最高的 childTopK 个子块。
 */
function searchChunks(
  index: StrategyIndex,
  queryVector: number[],
  question: string,
  childTopK: number,
): ChunkHit[] {
  const vectorScores = index.vectors.map((vector) =>
    cosineSimilarity(queryVector, vector),
  );
  const bm25Scores =
    index.strategy.retrieval === "hybrid"
      ? index.bm25.search(question)
      : index.chunks.map(() => 0);

  const vectorRanks = ranks(vectorScores);
  const bm25Ranks = ranks(bm25Scores);

  return index.chunks
    .map((chunk, i) => {
      const vectorScore = vectorScores[i]!;
      const bm25Score = bm25Scores[i]!;
      let score: number;
      if (index.strategy.retrieval === "hybrid") {
        const vectorRank = vectorRanks.get(i);
        const bm25Rank = bm25Ranks.get(i);
        score =
          (vectorRank ? 1 / (RRF_K + vectorRank) : 0) +
          (bm25Rank ? 1 / (RRF_K + bm25Rank) : 0);
      } else {
        score = vectorScore;
      }
      return { chunk, score, vectorScore, bm25Score };
    })
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score || a.chunk.index - b.chunk.index)
    .slice(0, childTopK);
}

/**
 * 把子块命中聚合到章节：章节分以最佳子块分为主，
 * 多个强命中给有上限的奖励（复用 parent-child-rag-ts 的聚合方式），
 * 避免长章节靠弱命中数量占优。阈值策略在此丢弃最佳向量分过低的章节。
 */
function aggregateSections(
  hits: ChunkHit[],
  index: StrategyIndex,
  sectionById: Map<string, Section>,
): RankedSection[] {
  const grouped = new Map<string, ChunkHit[]>();
  for (const hit of hits) {
    const list = grouped.get(hit.chunk.sectionId) ?? [];
    list.push(hit);
    grouped.set(hit.chunk.sectionId, list);
  }

  const ranked: RankedSection[] = [];
  for (const [sectionId, sectionHits] of grouped) {
    const sorted = [...sectionHits].sort(
      (a, b) => b.score - a.score || a.chunk.index - b.chunk.index,
    );
    const best = sorted[0]!;
    const bestVectorScore = Math.max(
      ...sorted.map((hit) => hit.vectorScore),
    );
    const threshold = index.strategy.threshold;
    if (threshold !== null && bestVectorScore < threshold) {
      continue;
    }
    const bonus = Math.min(
      best.score * 0.1,
      sorted
        .slice(1)
        .filter((hit) => hit.score >= best.score * 0.75)
        .reduce((sum, hit) => sum + hit.score, 0) * 0.05,
    );
    const section = sectionById.get(sectionId)!;
    const contextChars =
      index.strategy.chunking === "parent-child"
        ? section.text.length
        : sorted.reduce((sum, hit) => sum + hit.chunk.text.length, 0);
    ranked.push({
      sectionId,
      score: best.score + bonus,
      bestVectorScore,
      bestBm25Score: Math.max(...sorted.map((hit) => hit.bm25Score)),
      matchedChunkIds: sorted.map((hit) => hit.chunk.id),
      contextChars,
    });
  }

  // 同分时按章节编号排序，保证多次运行结果一致。
  return ranked.sort(
    (a, b) => b.score - a.score || a.sectionId.localeCompare(b.sectionId),
  );
}

/** 评测选项。 */
export interface EvaluateOptions {
  /** 重排序器，默认空实现（v0.1 不接真实模型）。 */
  reranker?: Reranker;
  /** 文档数量，写进结果元信息。 */
  docCount?: number;
}

/**
 * 运行完整评测：每组策略建一次索引，问题向量只算一次并跨策略复用，
 * 对每个 childTopK 逐题检索、聚合、截断到 finalTopK 并汇总指标。
 */
export async function evaluate(
  sections: Section[],
  questions: EvalQuestion[],
  config: EvalConfig,
  embeddings: EmbeddingProvider,
  options: EvaluateOptions = {},
): Promise<EvalResults> {
  validateDatasetSections(
    questions,
    new Set(sections.map((section) => section.id)),
  );
  const reranker = options.reranker ?? noopReranker;
  const sectionById = new Map(sections.map((s) => [s.id, s]));
  const queryVectors = await embeddings.embedDocuments(
    questions.map((q) => q.question),
  );

  const runs: RunResult[] = [];
  for (const strategy of config.strategies) {
    const chunks = buildChunks(sections, strategy);
    const index: StrategyIndex = {
      strategy,
      chunks,
      vectors: await embeddings.embedDocuments(
        chunks.map((chunk) => chunk.indexText),
      ),
      bm25: new Bm25Index(chunks.map((chunk) => chunk.indexText)),
    };

    for (const childTopK of config.childTopKs) {
      const questionResults: QuestionResult[] = [];
      for (let qi = 0; qi < questions.length; qi += 1) {
        const question = questions[qi]!;
        const startedAt = performance.now();
        const hits = searchChunks(
          index,
          queryVectors[qi]!,
          question.question,
          childTopK,
        );
        const aggregated = aggregateSections(hits, index, sectionById);
        const reranked = await reranker.rerank(question.question, aggregated);
        const ranked = reranked.slice(0, config.finalTopK);
        questionResults.push({
          questionId: question.id,
          question: question.question,
          type: question.type,
          relevantSections: question.relevantSections,
          ranked,
          contextChars: ranked.reduce(
            (sum, section) => sum + section.contextChars,
            0,
          ),
          latencyMs: performance.now() - startedAt,
        });
      }
      runs.push({
        metrics: summarizeRun(
          strategy.id,
          strategy.name,
          childTopK,
          questionResults,
        ),
        questions: questionResults,
      });
    }
  }

  return {
    version: 1,
    embeddingModel: embeddings.modelName,
    usingHashEmbeddings: embeddings.isHash,
    docCount: options.docCount ?? new Set(sections.map((s) => s.docId)).size,
    sectionCount: sections.length,
    questionCount: questions.length,
    finalTopK: config.finalTopK,
    childTopKs: config.childTopKs,
    runs,
  };
}
