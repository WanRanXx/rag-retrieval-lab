/**
 * 章节切分与评测集校验测试：锁定章节编号规则和标注校验，
 * 这是评测结论成立的前提。
 */

import assert from "node:assert/strict";
import test from "node:test";
import { parseConfig, PRESET_STRATEGIES } from "../src/config.js";
import { parseDataset, validateDatasetSections } from "../src/dataset.js";
import { splitMarkdownIntoSections } from "../src/sections.js";

test("章节编号：一级标题作档标题，二级标题成节，导语为前言", () => {
  const sections = splitMarkdownIntoSections(
    "manual",
    "manual.md",
    "# 手册\n\n导语一句。\n\n## 退款政策\n\n正文一。\n\n## 数据导出\n\n正文二。\n",
  );
  assert.deepEqual(
    sections.map((s) => s.id),
    ["manual#前言", "manual#退款政策", "manual#数据导出"],
  );
  assert.equal(sections[1]!.docTitle, "手册");
  assert.deepEqual(sections[1]!.headingPath, ["手册", "退款政策"]);
  assert.equal(sections[1]!.text, "正文一。");
});

test("章节编号：同名标题加序号后缀保证唯一", () => {
  const sections = splitMarkdownIntoSections(
    "doc",
    "doc.md",
    "# 标题\n\n## 常见问题\n\n甲。\n\n## 常见问题\n\n乙。\n",
  );
  assert.deepEqual(
    sections.map((s) => s.id),
    ["doc#常见问题", "doc#常见问题-2"],
  );
});

test("章节编号：无标题文档整篇为一节", () => {
  const sections = splitMarkdownIntoSections("note", "note.md", "只有正文。");
  assert.deepEqual(
    sections.map((s) => s.id),
    ["note#全文"],
  );
});

test("评测集解析：合法 JSONL 正常读入", () => {
  const questions = parseDataset(
    [
      '{"id":"q1","question":"问题一","relevantSections":["manual#退款政策"],"type":"single"}',
      '{"id":"q2","question":"问题二","relevantSections":[],"type":"no-answer"}',
      "",
    ].join("\n"),
  );
  assert.equal(questions.length, 2);
  assert.equal(questions[1]!.type, "no-answer");
});

test("评测集解析：类型与标准答案不匹配时报错", () => {
  assert.throws(
    () =>
      parseDataset(
        '{"id":"q1","question":"问题","relevantSections":["a#b"],"type":"no-answer"}',
      ),
    /无答案题/,
  );
  assert.throws(
    () =>
      parseDataset(
        '{"id":"q1","question":"问题","relevantSections":["a#b"],"type":"cross"}',
      ),
    /跨章节题/,
  );
  assert.throws(() => parseDataset("不是 JSON"), /不是合法 JSON/);
});

test("标准答案章节不存在时报错并指出题号", () => {
  const questions = parseDataset(
    '{"id":"q9","question":"问题","relevantSections":["manual#不存在"],"type":"single"}',
  );
  assert.throws(
    () => validateDatasetSections(questions, new Set(["manual#退款政策"])),
    /q9.*不存在/,
  );
});

test("预设策略恰好 6 组，编号不重复", () => {
  assert.equal(PRESET_STRATEGIES.length, 6);
  assert.equal(new Set(PRESET_STRATEGIES.map((s) => s.id)).size, 6);
});

test("配置解析：缺字段用默认值，非法策略报错", () => {
  const config = parseConfig({});
  assert.deepEqual(config.childTopKs, [1, 3, 5, 10, 30]);
  assert.equal(config.finalTopK, 4);
  assert.equal(config.strategies.length, 6);
  assert.throws(
    () =>
      parseConfig({
        strategies: [
          { id: "x", chunking: "乱写", retrieval: "vector" },
        ],
      }),
    /chunking/,
  );
});
