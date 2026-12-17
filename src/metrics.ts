/**
 * 指标计算模块：纯函数，不依赖检索实现，方便单元测试。
 * Recall、MRR、Hit@1 只统计有标准答案的题；无答案题单独算误报率。
 */

import type { QuestionResult, RunMetrics } from "./types.js";

/** 单题召回率：标准答案章节中有多少出现在返回排名里。 */
export function recallOf(
  relevantSections: string[],
  rankedSectionIds: string[],
): number {
  if (relevantSections.length === 0) return 0;
  const ranked = new Set(rankedSectionIds);
  const hit = relevantSections.filter((id) => ranked.has(id)).length;
  return hit / relevantSections.length;
}

/** 单题倒数排名：第一个正确章节名次的倒数，没召回为 0。 */
export function reciprocalRankOf(
  relevantSections: string[],
  rankedSectionIds: string[],
): number {
  const relevant = new Set(relevantSections);
  const position = rankedSectionIds.findIndex((id) => relevant.has(id));
  return position === -1 ? 0 : 1 / (position + 1);
}

/** 单题 Hit@1：第一名就是正确章节记 1，否则 0。 */
export function hitAt1Of(
  relevantSections: string[],
  rankedSectionIds: string[],
): number {
  return rankedSectionIds.length > 0 &&
    relevantSections.includes(rankedSectionIds[0]!)
    ? 1
    : 0;
}

/** 中位数：延迟 p50 用，空数组返回 0。 */
export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** 把逐题结果汇总成一组策略在一个 childTopK 下的指标。 */
export function summarizeRun(
  strategyId: string,
  strategyName: string,
  childTopK: number,
  questions: QuestionResult[],
): RunMetrics {
  const scored = questions.filter((q) => q.relevantSections.length > 0);
  const noAnswer = questions.filter((q) => q.relevantSections.length === 0);
  const rankedIds = (q: QuestionResult) => q.ranked.map((r) => r.sectionId);
  const mean = (values: number[]) =>
    values.length === 0
      ? 0
      : values.reduce((sum, v) => sum + v, 0) / values.length;

  return {
    strategyId,
    strategyName,
    childTopK,
    recallAtK: mean(
      scored.map((q) => recallOf(q.relevantSections, rankedIds(q))),
    ),
    mrr: mean(
      scored.map((q) => reciprocalRankOf(q.relevantSections, rankedIds(q))),
    ),
    hitAt1: mean(
      scored.map((q) => hitAt1Of(q.relevantSections, rankedIds(q))),
    ),
    noAnswerFalsePositiveRate:
      noAnswer.length === 0
        ? null
        : noAnswer.filter((q) => q.ranked.length > 0).length /
          noAnswer.length,
    avgContextChars: mean(questions.map((q) => q.contextChars)),
    p50LatencyMs: median(questions.map((q) => q.latencyMs)),
    scoredQuestions: scored.length,
    noAnswerQuestions: noAnswer.length,
  };
}
