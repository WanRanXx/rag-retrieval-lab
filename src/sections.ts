/**
 * 章节切分模块：把 Markdown 文档按标题切成章节，并生成稳定章节编号。
 * 章节编号形如 `manual#套餐与退款政策`（文件名加末级标题），
 * 不依赖分块方式，是评测集标注标准答案的单位。
 */

import { readdir, readFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import type { Section } from "./types.js";

/** 解析中的原始章节（尚未分配编号）。 */
interface RawSection {
  headingPath: string[];
  /** 末级标题，用于生成章节编号；前言等无标题部分用占位名。 */
  leafTitle: string;
  text: string;
}

/**
 * 把一篇 Markdown 切成章节：
 * - 有二级及以上标题时，一级标题作档标题，每个二级及以上标题开启新章节，
 *   一级标题下的导语作为「前言」章节保留，不丢内容；
 * - 只有一级标题时，每个一级标题开启新章节；
 * - 完全没有标题时，整篇是一个「全文」章节。
 */
export function splitMarkdownIntoSections(
  docId: string,
  source: string,
  markdown: string,
): Section[] {
  const lines = markdown.split(/\r?\n/);
  const headings = lines
    .map((line) => /^(#{1,6})\s+(.+?)\s*$/.exec(line))
    .filter((m): m is RegExpExecArray => m !== null);
  const hasSubHeadings = headings.some((m) => m[1]!.length >= 2);
  const docTitle =
    headings.find((m) => m[1]!.length === 1)?.[2]?.trim() ?? docId;

  const raw: RawSection[] = [];
  const headingStack: string[] = [];
  let current: RawSection | null = null;

  const flush = () => {
    if (current && current.text.trim().length > 0) {
      raw.push({ ...current, text: current.text.trim() });
    }
    current = null;
  };

  for (const line of lines) {
    const heading = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      const title = heading[2]!.trim();
      headingStack.length = level - 1;
      headingStack[level - 1] = title;
      const startsSection = hasSubHeadings ? level >= 2 : level === 1;
      if (startsSection) {
        flush();
        current = {
          headingPath: headingStack.filter(Boolean),
          leafTitle: title,
          text: "",
        };
        continue;
      }
      // 一级标题本身不开启章节，其后导语归入「前言」。
      if (hasSubHeadings && level === 1 && current === null) {
        current = {
          headingPath: [title],
          leafTitle: "前言",
          text: "",
        };
        continue;
      }
    }
    if (current === null) {
      // 完全没有标题的文档整篇为「全文」；有标题时标题前的内容为「前言」。
      current = {
        headingPath: [docTitle],
        leafTitle: headings.length === 0 ? "全文" : "前言",
        text: "",
      };
    }
    current.text += `${line}\n`;
  }
  flush();

  const sections =
    raw.length > 0
      ? raw
      : [{ headingPath: [docTitle], leafTitle: "全文", text: markdown.trim() }];

  // 同名标题加序号后缀，保证编号唯一且稳定（按出现顺序）。
  const seen = new Map<string, number>();
  return sections.map((section, index) => {
    const count = (seen.get(section.leafTitle) ?? 0) + 1;
    seen.set(section.leafTitle, count);
    const leaf =
      count === 1 ? section.leafTitle : `${section.leafTitle}-${count}`;
    return {
      id: `${docId}#${leaf}`,
      docId,
      docTitle,
      source,
      headingPath: section.headingPath,
      text: section.text,
      index,
    };
  });
}

/** 读取目录下全部 .md 文件（按文件名排序，保证确定性）并切成章节。 */
export async function loadSectionsFromDir(
  docsDir: string,
): Promise<{ sections: Section[]; docCount: number }> {
  const entries = await readdir(docsDir);
  const files = entries
    .filter((name) => extname(name).toLowerCase() === ".md")
    .sort();
  if (files.length === 0) {
    throw new Error(`文档目录 ${docsDir} 下没有 .md 文件`);
  }

  const sections: Section[] = [];
  for (const file of files) {
    const path = join(docsDir, file);
    const markdown = await readFile(path, "utf-8");
    const docId = basename(file, extname(file));
    for (const section of splitMarkdownIntoSections(docId, path, markdown)) {
      sections.push({ ...section, index: sections.length });
    }
  }
  return { sections, docCount: files.length };
}
