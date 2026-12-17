/**
 * 报告模块：把评测结果渲染成 Markdown 报告与控制台摘要。
 * 报告包含策略对比表和逐策略失败案例，方便定位「被谁挤掉」。
 */

import type { EvalResults, QuestionResult, RunResult } from "./types.js";

/** 比例格式化为三位小数，null 显示为短横线。 */
function formatRate(value: number | null): string {
  return value === null ? "—" : value.toFixed(3);
}

/** 判断一道题是否算失败：有答案题未完全召回，或无答案题误报。 */
function isFailure(question: QuestionResult): boolean {
  if (question.relevantSections.length === 0) {
    return question.ranked.length > 0;
  }
  const rankedIds = new Set(question.ranked.map((r) => r.sectionId));
  return question.relevantSections.some((id) => !rankedIds.has(id));
}

/** 渲染单个策略在某个 childTopK 下的失败案例清单。 */
function renderFailures(run: RunResult): string[] {
  const failures = run.questions.filter(isFailure);
  if (failures.length === 0) {
    return ["无失败案例。"];
  }
  const lines: string[] = [];
  for (const question of failures) {
    lines.push(`- **${question.questionId}**：${question.question}`);
    if (question.relevantSections.length === 0) {
      lines.push(
        `  - 类型：无答案题，但仍返回了 ${question.ranked.length} 节：${question.ranked.map((r) => r.sectionId).join("、")}`,
      );
    } else {
      const rankedIds = question.ranked.map((r) => r.sectionId);
      const missing = question.relevantSections.filter(
        (id) => !rankedIds.includes(id),
      );
      lines.push(`  - 期望章节：${question.relevantSections.join("、")}`);
      lines.push(
        `  - 实际排名：${rankedIds.length > 0 ? rankedIds.join(" > ") : "（空）"}`,
      );
      lines.push(`  - 未召回：${missing.join("、")}`);
    }
  }
  return lines;
}

/** 生成完整 Markdown 报告。 */
export function renderReport(results: EvalResults): string {
  const lines: string[] = [];
  lines.push("# RAG 检索质量评测报告");
  lines.push("");
  lines.push(
    `文档 ${results.docCount} 篇、章节 ${results.sectionCount} 节、评测题 ${results.questionCount} 道，最终返回 ${results.finalTopK} 节。`,
  );
  lines.push(`向量模型：\`${results.embeddingModel}\`。`);
  if (results.usingHashEmbeddings) {
    lines.push("");
    lines.push(
      "> 注意：本次使用离线哈希向量，只能反映字面重叠、没有语义理解，指标仅用于验证评测流程与相对趋势，不可外推到真实向量模型。配置 OpenAI 兼容的 embedding 接口后重跑，才能得到可用于选型的结论。",
    );
  }
  lines.push("");
  lines.push("## 策略对比");
  lines.push("");
  lines.push(
    `| 策略 | childTopK | Recall@${results.finalTopK} | MRR | Hit@1 | 无答案误报率 | 平均上下文字符数 | p50 延迟（毫秒） |`,
  );
  lines.push("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const run of results.runs) {
    const m = run.metrics;
    lines.push(
      `| ${m.strategyName} | ${m.childTopK} | ${formatRate(m.recallAtK)} | ${formatRate(m.mrr)} | ${formatRate(m.hitAt1)} | ${formatRate(m.noAnswerFalsePositiveRate)} | ${m.avgContextChars.toFixed(0)} | ${m.p50LatencyMs.toFixed(2)} |`,
    );
  }
  lines.push("");
  lines.push("## 怎么读这张表");
  lines.push("");
  lines.push(
    `- Recall@${results.finalTopK} 看标准答案章节有没有被召回，MRR 与 Hit@1 看排得靠不靠前；三者只统计有答案的题。`,
  );
  lines.push(
    "- 无答案误报率看文档里没有答案时是否还会硬凑内容，越低越好；相关性阈值策略应明显更低。",
  );
  lines.push(
    "- 平均上下文字符数衡量噪声与成本：召回相近时，字符数越少越划算。父子分块返回整节，通常字符数更高。",
  );
  lines.push(
    "- 同一策略纵向比较不同 childTopK：召回池变大不保证排名变好，无关章节可能靠多个弱命中挤到前面。",
  );
  lines.push("");
  lines.push("## 失败案例");
  for (const run of results.runs) {
    lines.push("");
    lines.push(
      `### ${run.metrics.strategyName}（childTopK=${run.metrics.childTopK}）`,
    );
    lines.push("");
    lines.push(...renderFailures(run));
  }
  lines.push("");
  return lines.join("\n");
}

/** 按显示宽度补齐：中文字符占两列，避免控制台表格错位。 */
function padDisplay(text: string, width: number, align: "left" | "right"): string {
  const displayWidth = [...text].reduce(
    (sum, ch) => sum + (ch.charCodeAt(0) > 0xff ? 2 : 1),
    0,
  );
  const padding = " ".repeat(Math.max(0, width - displayWidth));
  return align === "left" ? text + padding : padding + text;
}

/** 生成控制台一页摘要（纯文本表格）。 */
export function renderConsoleSummary(results: EvalResults): string {
  const lines: string[] = [];
  lines.push(
    `评测完成：文档 ${results.docCount} 篇、章节 ${results.sectionCount} 节、评测题 ${results.questionCount} 道，向量模型 ${results.embeddingModel}`,
  );
  if (results.usingHashEmbeddings) {
    lines.push(
      "提示：当前为离线哈希向量（非语义向量），指标仅验证流程与相对趋势，不可外推。",
    );
  }
  lines.push("");
  const header = [
    padDisplay("策略", 44, "left"),
    "childTopK".padStart(9),
    `Recall@${results.finalTopK}`.padStart(9),
    "MRR".padStart(7),
    "Hit@1".padStart(7),
    padDisplay("无答案误报率", 14, "right"),
    padDisplay("平均上下文字符", 16, "right"),
    "p50延迟ms".padStart(10),
  ].join(" ");
  lines.push(header);
  lines.push("-".repeat(header.length));
  for (const run of results.runs) {
    const m = run.metrics;
    lines.push(
      [
        padDisplay(m.strategyName, 44, "left"),
        String(m.childTopK).padStart(9),
        formatRate(m.recallAtK).padStart(9),
        formatRate(m.mrr).padStart(7),
        formatRate(m.hitAt1).padStart(7),
        padDisplay(formatRate(m.noAnswerFalsePositiveRate), 14, "right"),
        padDisplay(m.avgContextChars.toFixed(0), 16, "right"),
        m.p50LatencyMs.toFixed(2).padStart(10),
      ].join(" "),
    );
  }
  return lines.join("\n");
}
