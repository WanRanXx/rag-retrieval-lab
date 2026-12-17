/**
 * 指标计算单元测试：用手工可验算的小例子锁定 Recall、MRR、Hit@1、
 * 无答案误报率与中位数的定义，防止后续改动悄悄改变指标含义。
 */

import assert from "node:assert/strict";
import test from "node:test";
import {
  hitAt1Of,
  median,
  recallOf,
  reciprocalRankOf,
  summarizeRun,
} from "../src/metrics.js";
import type { QuestionResult } from "../src/types.js";

test("召回率：跨章节题按比例计", () => {
  assert.equal(recallOf(["a", "b"], ["a", "c"]), 0.5);
  assert.equal(recallOf(["a"], ["a", "b"]), 1);
  assert.equal(recallOf(["a"], ["b", "c"]), 0);
  assert.equal(recallOf([], ["a"]), 0);
});

test("倒数排名：第一个正确章节的名次决定分数", () => {
  assert.equal(reciprocalRankOf(["a"], ["a", "b"]), 1);
  assert.equal(reciprocalRankOf(["a"], ["b", "a"]), 0.5);
  assert.equal(reciprocalRankOf(["a", "b"], ["c", "b", "a"]), 0.5);
  assert.equal(reciprocalRankOf(["a"], ["b", "c"]), 0);
});

test("Hit@1：只有第一名正确才记 1", () => {
  assert.equal(hitAt1Of(["a"], ["a", "b"]), 1);
  assert.equal(hitAt1Of(["a"], ["b", "a"]), 0);
  assert.equal(hitAt1Of(["a"], []), 0);
});

test("中位数：奇偶个数都正确", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([]), 0);
});

/** 构造逐题结果的测试辅助函数。 */
function questionResult(
  partial: Partial<QuestionResult> & Pick<QuestionResult, "questionId">,
): QuestionResult {
  return {
    question: "测试问题",
    type: "single",
    relevantSections: ["doc#a"],
    ranked: [],
    contextChars: 100,
    latencyMs: 1,
    ...partial,
  };
}

/** 构造一个排名条目。 */
function rankedSection(sectionId: string) {
  return {
    sectionId,
    score: 1,
    bestVectorScore: 0.5,
    bestBm25Score: 1,
    matchedChunkIds: [],
    contextChars: 100,
  };
}

test("汇总指标：无答案题不进 Recall 分母，单独算误报率", () => {
  const metrics = summarizeRun("s", "策略", 5, [
    questionResult({
      questionId: "q1",
      ranked: [rankedSection("doc#a")],
      latencyMs: 1,
    }),
    questionResult({
      questionId: "q2",
      relevantSections: ["doc#a", "doc#b"],
      type: "cross",
      ranked: [rankedSection("doc#c"), rankedSection("doc#a")],
      latencyMs: 3,
    }),
    questionResult({
      questionId: "q3",
      relevantSections: [],
      type: "no-answer",
      ranked: [rankedSection("doc#a")],
      latencyMs: 2,
    }),
    questionResult({
      questionId: "q4",
      relevantSections: [],
      type: "no-answer",
      ranked: [],
      latencyMs: 4,
      contextChars: 0,
    }),
  ]);

  // q1 召回 1，q2 召回 0.5，均值 0.75。
  assert.equal(metrics.recallAtK, 0.75);
  // q1 倒数排名 1，q2 为 0.5，均值 0.75。
  assert.equal(metrics.mrr, 0.75);
  assert.equal(metrics.hitAt1, 0.5);
  // 两道无答案题误报一道。
  assert.equal(metrics.noAnswerFalsePositiveRate, 0.5);
  assert.equal(metrics.avgContextChars, 75);
  assert.equal(metrics.p50LatencyMs, 2.5);
  assert.equal(metrics.scoredQuestions, 2);
  assert.equal(metrics.noAnswerQuestions, 2);
});

test("汇总指标：没有无答案题时误报率为 null", () => {
  const metrics = summarizeRun("s", "策略", 5, [
    questionResult({ questionId: "q1", ranked: [rankedSection("doc#a")] }),
  ]);
  assert.equal(metrics.noAnswerFalsePositiveRate, null);
});
