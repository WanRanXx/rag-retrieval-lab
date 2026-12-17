/**
 * 面向中英文混合文本的轻量分词（复用自 parent-child-rag-ts）：
 * - 英文 / 数字按词切分；
 * - 中文同时产出单字和相邻双字组合，让关键词检索和本地哈希向量
 *   在没有分词词典的情况下也能匹配“退款审批”这类短语。
 */
export function tokenize(text: string): string[] {
  const normalized = text.toLowerCase();
  const tokens: string[] = [];

  for (const match of normalized.matchAll(/[a-z0-9][a-z0-9_-]*/g)) {
    tokens.push(match[0]);
  }

  for (const match of normalized.matchAll(/[㐀-鿿]+/g)) {
    const chars = [...match[0]];
    tokens.push(...chars);
    for (let i = 0; i + 1 < chars.length; i += 1) {
      tokens.push(`${chars[i]}${chars[i + 1]}`);
    }
  }

  return tokens;
}
