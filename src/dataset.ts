/**
 * 评测集模块：解析并校验 JSONL 标注文件。
 * 每行一道题：编号、问题、标准答案章节、类型。
 * 校验从严：标注错了评测结论就全错，宁可启动时报错。
 */

import { readFile } from "node:fs/promises";
import type { EvalQuestion, QuestionType } from "./types.js";

const QUESTION_TYPES: QuestionType[] = ["single", "cross", "no-answer"];

/** 解析 JSONL 文本为评测题列表，逐行校验并给出带行号的中文错误。 */
export function parseDataset(jsonl: string): EvalQuestion[] {
  const questions: EvalQuestion[] = [];
  const seenIds = new Set<string>();

  jsonl.split(/\r?\n/).forEach((line, lineIndex) => {
    const trimmed = line.trim();
    if (trimmed.length === 0) return;
    const lineNo = lineIndex + 1;

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error(`评测集第 ${lineNo} 行不是合法 JSON`);
    }
    const item = parsed as Record<string, unknown>;

    const id = item.id;
    const question = item.question;
    const relevant = item.relevantSections;
    const type = item.type;
    if (typeof id !== "string" || id.length === 0) {
      throw new Error(`评测集第 ${lineNo} 行缺少字符串字段 id`);
    }
    if (seenIds.has(id)) {
      throw new Error(`评测集第 ${lineNo} 行 id 重复：${id}`);
    }
    seenIds.add(id);
    if (typeof question !== "string" || question.length === 0) {
      throw new Error(`评测集第 ${lineNo} 行（${id}）缺少字符串字段 question`);
    }
    if (
      !Array.isArray(relevant) ||
      relevant.some((s) => typeof s !== "string")
    ) {
      throw new Error(
        `评测集第 ${lineNo} 行（${id}）relevantSections 必须是字符串数组`,
      );
    }
    if (typeof type !== "string" || !QUESTION_TYPES.includes(type as QuestionType)) {
      throw new Error(
        `评测集第 ${lineNo} 行（${id}）type 必须是 single / cross / no-answer 之一`,
      );
    }
    const relevantSections = relevant as string[];
    if (type === "no-answer" && relevantSections.length !== 0) {
      throw new Error(
        `评测集第 ${lineNo} 行（${id}）是无答案题，relevantSections 必须为空数组`,
      );
    }
    if (type === "single" && relevantSections.length !== 1) {
      throw new Error(
        `评测集第 ${lineNo} 行（${id}）是单章节题，relevantSections 必须恰好 1 个`,
      );
    }
    if (type === "cross" && relevantSections.length < 2) {
      throw new Error(
        `评测集第 ${lineNo} 行（${id}）是跨章节题，relevantSections 至少 2 个`,
      );
    }

    questions.push({
      id,
      question,
      relevantSections,
      type: type as QuestionType,
      ...(typeof item.note === "string" ? { note: item.note } : {}),
    });
  });

  if (questions.length === 0) {
    throw new Error("评测集为空，至少需要一道题");
  }
  return questions;
}

/** 从文件读取评测集。 */
export async function loadDataset(path: string): Promise<EvalQuestion[]> {
  return parseDataset(await readFile(path, "utf-8"));
}

/**
 * 校验标准答案章节都真实存在于文档中。
 * 标错章节编号是最常见的标注事故，必须在跑评测前拦住。
 */
export function validateDatasetSections(
  questions: EvalQuestion[],
  sectionIds: Set<string>,
): void {
  for (const question of questions) {
    for (const sectionId of question.relevantSections) {
      if (!sectionIds.has(sectionId)) {
        throw new Error(
          `评测题 ${question.id} 的标准答案章节不存在：${sectionId}（请核对文档标题与文件名）`,
        );
      }
    }
  }
}
