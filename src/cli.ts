#!/usr/bin/env node
/**
 * 命令行入口：
 * - `rag-lab demo` 用内置示例文档与评测集跑通全流程，无需接口密钥；
 * - `rag-lab eval --docs <目录> --dataset <文件> [--config <文件>] [--out <目录>]`
 *   评测自己的文档与标注集。
 * 输出 results.json（原始结果）与 report.md（可读报告），控制台打印摘要表。
 */

import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultConfig, loadConfig } from "./config.js";
import { loadDataset } from "./dataset.js";
import { createEmbeddings } from "./embeddings.js";
import { evaluate } from "./evaluate.js";
import { renderConsoleSummary, renderReport } from "./report.js";
import { loadSectionsFromDir } from "./sections.js";
import type { EvalConfig } from "./types.js";

/** 命令行参数。 */
interface CliArgs {
  command: string;
  docs?: string;
  dataset?: string;
  config?: string;
  out?: string;
}

/** 解析命令行参数，支持 --键 值 与 --键=值 两种写法。 */
function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { command: argv[0] ?? "help" };
  const rest = argv.slice(1);
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i]!;
    if (!token.startsWith("--")) {
      throw new Error(`无法识别的参数：${token}（运行 rag-lab help 查看用法）`);
    }
    const [key, inlineValue] = token.slice(2).split("=", 2);
    const value = inlineValue ?? rest[i + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`参数 --${key} 缺少取值`);
    }
    if (inlineValue === undefined) i += 1;
    if (key === "docs" || key === "dataset" || key === "config" || key === "out") {
      args[key] = value;
    } else {
      throw new Error(`无法识别的参数：--${key}（运行 rag-lab help 查看用法）`);
    }
  }
  return args;
}

/** 内置示例目录：相对于包根目录定位，源码与构建产物两种运行方式都成立。 */
function examplesDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  // 源码运行时 here 是 src/，构建后是 dist/，两者上一级都是包根目录。
  return join(here, "..", "examples");
}

/** 执行一次评测并写出报告文件。 */
async function runEval(
  docsDir: string,
  datasetPath: string,
  config: EvalConfig,
  outDir: string,
): Promise<void> {
  const { sections, docCount } = await loadSectionsFromDir(docsDir);
  const questions = await loadDataset(datasetPath);
  const embeddings = createEmbeddings();
  const results = await evaluate(sections, questions, config, embeddings, {
    docCount,
  });

  await mkdir(outDir, { recursive: true });
  const resultsPath = join(outDir, "results.json");
  const reportPath = join(outDir, "report.md");
  await writeFile(resultsPath, `${JSON.stringify(results, null, 2)}\n`, "utf-8");
  await writeFile(reportPath, renderReport(results), "utf-8");

  console.log(renderConsoleSummary(results));
  console.log("");
  console.log(`原始结果：${resolve(resultsPath)}`);
  console.log(`评测报告：${resolve(reportPath)}`);
}

/** 打印中文用法说明。 */
function printHelp(): void {
  console.log(`RAG 检索质量实验室：对比分块与检索策略的检索质量

用法：
  rag-lab demo [--out <目录>]
      用内置示例文档与评测集跑通全流程，无需接口密钥，默认输出到 ./report

  rag-lab eval --docs <文档目录> --dataset <评测集.jsonl> [--config <配置.json>] [--out <目录>]
      评测自己的 Markdown 文档与标注问题集；不传 --config 时用内置 6 组预设策略

向量模型：
  默认使用离线哈希向量（非语义向量，仅验证流程）。
  设置 EMBEDDING_API_KEY（或 OPENAI_API_KEY）后改用 OpenAI 兼容的 embedding 接口，
  可选 EMBEDDING_BASE_URL（接口根地址）与 EMBEDDING_MODEL（模型名）。`);
}

/** 主入口。 */
async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.command === "help" || args.command === "--help" || args.command === "-h") {
    printHelp();
    return;
  }
  if (args.command === "demo") {
    const examples = examplesDir();
    const config = await loadConfig(join(examples, "rag-lab.config.json"));
    await runEval(
      join(examples, "docs"),
      join(examples, "eval.jsonl"),
      config,
      args.out ?? "report",
    );
    return;
  }
  if (args.command === "eval") {
    if (!args.docs || !args.dataset) {
      throw new Error("eval 命令必须提供 --docs 与 --dataset（运行 rag-lab help 查看用法）");
    }
    const config = args.config
      ? await loadConfig(args.config)
      : defaultConfig();
    await runEval(args.docs, args.dataset, config, args.out ?? "report");
    return;
  }
  throw new Error(`无法识别的命令：${args.command}（运行 rag-lab help 查看用法）`);
}

main().catch((error: unknown) => {
  console.error(`出错了：${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
