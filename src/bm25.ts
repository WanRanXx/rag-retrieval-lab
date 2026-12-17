/**
 * 关键词检索模块：实现 BM25 算法（复用自 parent-child-rag-ts）。
 * 向量检索擅长语义相近，BM25 擅长专有名词、编号等字面完全一致的匹配，
 * 两者结合可以互相补短板。
 */

import { tokenize } from "./tokenize.js";

/** 极简 BM25 关键词检索，和向量检索做倒数排名融合，补足字面匹配。 */
export class Bm25Index {
  private readonly docTokens: string[][];
  private readonly docFreq = new Map<string, number>();
  private readonly avgDocLength: number;

  /** 建索引：预先分词并统计每个词出现在多少篇文档里，用于计算词的区分度。 */
  constructor(documents: string[]) {
    this.docTokens = documents.map((doc) => tokenize(doc));
    for (const tokens of this.docTokens) {
      for (const token of new Set(tokens)) {
        this.docFreq.set(token, (this.docFreq.get(token) ?? 0) + 1);
      }
    }
    this.avgDocLength =
      this.docTokens.reduce((sum, tokens) => sum + tokens.length, 0) /
        Math.max(this.docTokens.length, 1) || 1;
  }

  /** 返回与构造时传入的文档列表一一对应的 BM25 分数，分数越高越相关。 */
  search(query: string): number[] {
    const k1 = 1.5;
    const b = 0.75;
    const totalDocs = this.docTokens.length;
    const queryTokens = [...new Set(tokenize(query))];

    return this.docTokens.map((tokens) => {
      const termFreq = new Map<string, number>();
      for (const token of tokens) {
        termFreq.set(token, (termFreq.get(token) ?? 0) + 1);
      }

      let score = 0;
      for (const token of queryTokens) {
        const tf = termFreq.get(token) ?? 0;
        if (tf === 0) continue;
        const df = this.docFreq.get(token) ?? 0;
        const idf = Math.log(1 + (totalDocs - df + 0.5) / (df + 0.5));
        const denominator =
          tf + k1 * (1 - b + (b * tokens.length) / this.avgDocLength);
        score += (idf * (tf * (k1 + 1))) / denominator;
      }
      return score;
    });
  }
}
