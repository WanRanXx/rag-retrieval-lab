/**
 * 评测引擎集成测试：用小型合成文档验证分块、检索、阈值与确定性。
 * 全程使用离线哈希向量，不依赖网络与接口密钥。
 */

import assert from "node:assert/strict";
import test from "node:test";
import { recursiveSplit } from "../src/chunking.js";
import { defaultConfig } from "../src/config.js";
import { HashEmbeddings } from "../src/embeddings.js";
import { evaluate } from "../src/evaluate.js";
import { splitMarkdownIntoSections } from "../src/sections.js";
import type { EvalQuestion } from "../src/types.js";

const MARKDOWN = `# 测试手册

导语。

## 退款政策

年付套餐购买后三十天内可以全额退款，超过三十天按未使用整月折算，退款需要客户成功经理审批。

## 数据导出

管理员可以导出全部项目数据为 CSV 和 JSON，单次上限十万条，下载链接七十二小时有效。

## 成员管理

成员离职时先转移名下项目再停用账号，直接删除会导致项目进入回收站。
`;

const QUESTIONS: EvalQuestion[] = [
  {
    id: "q1",
    question: "年付套餐超过三十天怎么退款？",
    relevantSections: ["manual#退款政策"],
    type: "single",
  },
  {
    id: "q2",
    question: "导出项目数据单次上限是多少？",
    relevantSections: ["manual#数据导出"],
    type: "single",
  },
  {
    id: "q3",
    question: "退款审批找谁？成员离职项目怎么办？",
    relevantSections: ["manual#退款政策", "manual#成员管理"],
    type: "cross",
  },
  {
    id: "q4",
    question: "量子计算机的退相干时间怎么测量？",
    relevantSections: [],
    type: "no-answer",
  },
];

test("递归切分：超长文本切成不超限的块，短文本原样返回", () => {
  const long = "这是一个句子。".repeat(100);
  const chunks = recursiveSplit(long, 200, 30);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((chunk) => chunk.length <= 200));
  assert.deepEqual(recursiveSplit("短文本。", 200, 30), ["短文本。"]);
  assert.deepEqual(recursiveSplit("   ", 200, 30), []);
});

test("完整评测：6 组策略乘 5 个 K 共 30 次运行，指标在合理范围", async () => {
  const sections = splitMarkdownIntoSections("manual", "manual.md", MARKDOWN);
  const results = await evaluate(
    sections,
    QUESTIONS,
    defaultConfig(),
    new HashEmbeddings(),
  );
  assert.equal(results.runs.length, 30);
  assert.equal(results.usingHashEmbeddings, true);
  for (const run of results.runs) {
    const m = run.metrics;
    assert.ok(m.recallAtK >= 0 && m.recallAtK <= 1);
    assert.ok(m.mrr >= 0 && m.mrr <= 1);
    assert.ok(m.hitAt1 >= 0 && m.hitAt1 <= 1);
    assert.equal(run.questions.length, QUESTIONS.length);
    assert.ok(run.questions.every((q) => q.ranked.length <= 4));
  }
});

test("相关性阈值：无关问题的误报不高于无阈值策略", async () => {
  const sections = splitMarkdownIntoSections("manual", "manual.md", MARKDOWN);
  const results = await evaluate(
    sections,
    QUESTIONS,
    defaultConfig(),
    new HashEmbeddings(),
  );
  const byId = (id: string) =>
    results.runs.filter((run) => run.metrics.strategyId === id);
  const withThreshold = byId("parent-child-hybrid-prefix-threshold");
  const withoutThreshold = byId("parent-child-hybrid-prefix");
  assert.equal(withThreshold.length, withoutThreshold.length);
  withThreshold.forEach((run, i) => {
    const rate = run.metrics.noAnswerFalsePositiveRate ?? 0;
    const baseline =
      withoutThreshold[i]!.metrics.noAnswerFalsePositiveRate ?? 0;
    assert.ok(
      rate <= baseline,
      `childTopK=${run.metrics.childTopK} 时阈值策略误报率 ${rate} 应不高于无阈值 ${baseline}`,
    );
  });
});

test("确定性：同一输入两次运行，除延迟外结果一致", async () => {
  const sections = splitMarkdownIntoSections("manual", "manual.md", MARKDOWN);
  const stripLatency = (value: unknown): string =>
    JSON.stringify(value, (key, v) =>
      key === "latencyMs" || key === "p50LatencyMs" ? 0 : v,
    );
  const first = await evaluate(
    sections,
    QUESTIONS,
    defaultConfig(),
    new HashEmbeddings(),
  );
  const second = await evaluate(
    sections,
    QUESTIONS,
    defaultConfig(),
    new HashEmbeddings(),
  );
  assert.equal(stripLatency(first), stripLatency(second));
});
