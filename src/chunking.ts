/**
 * 分块模块：按策略把章节切成可检索的子块。
 * - 扁平策略：章节正文直接递归切块，返回上下文就是命中的块本身；
 * - 父子策略：子块更小、只负责检索，返回上下文是整个章节（父块）。
 * 递归切分自实现（段落、句子、子句逐级降级），不引入外部依赖，
 * 思路与 parent-child-rag-ts 使用的递归字符切分一致。
 */

import { createHash } from "node:crypto";
import type { Section, StrategyConfig } from "./types.js";

/** 一个可检索的子块（扁平策略下即普通分块）。 */
export interface Chunk {
  id: string;
  sectionId: string;
  /** 子块原文。 */
  text: string;
  /** 实际送去向量化与 BM25 索引的文本，可能带上下文前缀。 */
  indexText: string;
  /** 在全部子块中的顺序，用于确定性排序。 */
  index: number;
}

/** 分块尺寸（字符数）：扁平块适中，父子子块更小以求命中精准。 */
export const CHUNK_SIZES = {
  flat: { size: 300, overlap: 30 },
  child: { size: 200, overlap: 30 },
} as const;

const SEPARATORS = ["\n\n", "\n", "。", "！", "？", "；", "，", " ", ""];

/** 根据内容生成稳定的短编号：同一输入重复运行编号不变。 */
function stableId(...parts: string[]): string {
  return createHash("sha256")
    .update(parts.join("\u0000"))
    .digest("hex")
    .slice(0, 16);
}

/**
 * 递归字符切分：优先在段落、句子等自然边界切，
 * 切出的片段仍超长时换更细的分隔符继续切，最后按长度硬切。
 * 相邻块保留少量重叠，避免关键句被截断在块边界上。
 */
export function recursiveSplit(
  text: string,
  chunkSize: number,
  chunkOverlap: number,
): string[] {
  const trimmed = text.trim();
  if (trimmed.length === 0) return [];
  if (trimmed.length <= chunkSize) return [trimmed];

  const pieces = splitRecursive(trimmed, chunkSize, 0);
  return mergeWithOverlap(pieces, chunkSize, chunkOverlap);
}

/** 递归地把超长文本按分隔符层级切细。 */
function splitRecursive(
  text: string,
  chunkSize: number,
  separatorIndex: number,
): string[] {
  if (text.length <= chunkSize) return [text];
  const separator = SEPARATORS[separatorIndex] ?? "";
  if (separator === "") {
    // 没有更细的自然边界了，按长度硬切。
    const pieces: string[] = [];
    for (let i = 0; i < text.length; i += chunkSize) {
      pieces.push(text.slice(i, i + chunkSize));
    }
    return pieces;
  }

  // 保留分隔符在前一片末尾，句子标点不丢失。
  const parts = text
    .split(separator)
    .map((part, i, arr) => (i < arr.length - 1 ? part + separator : part))
    .filter((part) => part.length > 0);

  const pieces: string[] = [];
  for (const part of parts) {
    if (part.length <= chunkSize) {
      pieces.push(part);
    } else {
      pieces.push(...splitRecursive(part, chunkSize, separatorIndex + 1));
    }
  }
  return pieces;
}

/** 把细片段贪心合并成不超过上限的块，并给相邻块加上重叠尾巴。 */
function mergeWithOverlap(
  pieces: string[],
  chunkSize: number,
  chunkOverlap: number,
): string[] {
  const chunks: string[] = [];
  let current = "";
  for (const piece of pieces) {
    if (current.length > 0 && current.length + piece.length > chunkSize) {
      chunks.push(current.trim());
      const tail =
        chunkOverlap > 0 ? current.slice(-chunkOverlap) : "";
      current = tail + piece;
      // 重叠尾巴加新片段仍超长时，丢掉尾巴保证不超限。
      if (current.length > chunkSize) current = piece;
    } else {
      current += piece;
    }
  }
  if (current.trim().length > 0) chunks.push(current.trim());
  return chunks.filter((chunk) => chunk.length > 0);
}

/** 上下文前缀：文档标题加标题路径，补全子块里缺失的主语与出处。 */
function contextPrefix(section: Section): string {
  return [section.docTitle, ...section.headingPath]
    .filter((part, i, arr) => part && arr.indexOf(part) === i)
    .join(" > ");
}

/** 按策略把全部章节切成子块列表。 */
export function buildChunks(
  sections: Section[],
  strategy: StrategyConfig,
): Chunk[] {
  const { size, overlap } =
    strategy.chunking === "flat" ? CHUNK_SIZES.flat : CHUNK_SIZES.child;
  const chunks: Chunk[] = [];

  for (const section of sections) {
    const pieces = recursiveSplit(section.text, size, overlap);
    const prefix = strategy.contextPrefix ? contextPrefix(section) : "";
    pieces.forEach((text, pieceIndex) => {
      chunks.push({
        id: stableId(strategy.id, section.id, String(pieceIndex), text),
        sectionId: section.id,
        text,
        indexText: prefix ? `${prefix}\n${text}` : text,
        index: chunks.length,
      });
    });
  }
  return chunks;
}
