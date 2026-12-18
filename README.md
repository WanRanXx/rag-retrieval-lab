# RAG 检索质量实验室（rag-retrieval-lab）

输入一组 Markdown 文档和一份标注好的问题集，一条命令对比多种分块与检索策略，输出一份能看出「哪种策略更好、失败在哪」的评测报告。

它不做聊天机器人，只回答一个问题：**我的 RAG 检索到底行不行，改参数有没有用？**

多数 RAG 示例只展示「能回答」，不展示检索质量：`childTopK` 该设多少、要不要加 BM25、上下文前缀有没有用、无关问题会不会硬凑答案，全靠感觉。这个工具把这些开关做成可对比的实验，用标注集给出数字和失败案例。

## 快速开始

需要 Node.js 20 或更高版本。

```bash
npm install
npm run demo
```

`demo` 使用内置示例手册（8 章）与 20 道标注题，无需任何接口密钥，离线即可跑通。运行后控制台打印策略对比表，并在 `report/` 下生成：

- `report.md`：可读报告，含策略对比表与逐策略失败案例；
- `results.json`：全部原始结果（每题、每策略、每个 K 的排名与分数），供二次分析。

## 评测自己的文档

```bash
npm run build
node dist/cli.js eval --docs ./你的文档目录 --dataset ./eval.jsonl --out ./report
# 或不构建，直接用 tsx 运行源码：
npm run eval -- --docs ./你的文档目录 --dataset ./eval.jsonl --out ./report
```

参数说明：

| 参数 | 含义 |
| --- | --- |
| `--docs` | Markdown 文档目录，读取其中全部 `.md` 文件 |
| `--dataset` | JSONL 评测集，每行一道标注题 |
| `--config` | 可选，实验配置 JSON；不传则用内置 6 组预设策略 |
| `--out` | 可选，报告输出目录，默认 `./report` |

### 章节编号规则

评测以**章节**为单位，而不是分块：换分块策略后分块编号就变了，只有章节编号能跨策略对齐标准答案。

- 一级标题作档标题，每个二级及以上标题开启一个新章节；一级标题下的导语记为「前言」章节。
- 章节编号为 `文件名#末级标题`，例如 `manual.md` 中的「套餐与退款政策」一节编号为 `manual#套餐与退款政策`。
- 同名标题按出现顺序加后缀：`manual#常见问题`、`manual#常见问题-2`。
- 没有标题的文档整篇记为 `文件名#全文`。

### 怎么标注评测集

每行一个 JSON 对象：

```jsonl
{"id":"q01","question":"年付套餐购买超过30天还能退款吗，怎么折算？","relevantSections":["manual#套餐与退款政策"],"type":"single"}
{"id":"q15","question":"年付退款需要谁审批？成员离职时项目怎么处理？","relevantSections":["manual#套餐与退款政策","manual#成员与权限管理"],"type":"cross"}
{"id":"q18","question":"平台支持离线桌面客户端吗？","relevantSections":[],"type":"no-answer"}
```

- `single`：答案在一个章节，`relevantSections` 恰好 1 个；
- `cross`：答案跨多个章节，`relevantSections` 至少 2 个；
- `no-answer`：文档里没有答案，`relevantSections` 为空，用于测误报。

标注建议：问题尽量用真实用户的说法，不要照抄原文；单章节、跨章节、无答案三类都要有；标准答案章节写错时工具会在启动时报错并指出题号。示例见 `examples/eval.jsonl`。

## 对比的策略

内置 6 组预设，不做全组合爆炸，只对比最有信息量的开关：

| 策略 | 分块 | 检索 | 其他 |
| --- | --- | --- | --- |
| 扁平分块 · 纯向量 | 扁平递归分块 | 纯向量 | — |
| 扁平分块 · 混合检索 | 扁平递归分块 | 向量 + BM25（RRF） | — |
| 父子分块 · 纯向量 | 父子分块 | 纯向量 | — |
| 父子分块 · 混合检索 | 父子分块 | 向量 + BM25（RRF） | — |
| 父子分块 · 混合检索 · 上下文前缀 | 父子分块 | 向量 + BM25（RRF） | 子块带标题与章节路径前缀 |
| 父子分块 · 混合检索 · 上下文前缀 · 相关性阈值 | 父子分块 | 向量 + BM25（RRF） | 前缀 + 阈值，无关问题可返回空 |

每组策略再扫描 `childTopK ∈ {1, 3, 5, 10, 30}`（子块层召回数量），最终返回 4 个章节。自定义实验可参考 `examples/rag-lab.config.json` 编写自己的配置：策略的 `chunking`、`retrieval`、`contextPrefix`、`threshold` 四个开关任意组合。

## 指标说明

- **Recall@4**：标准答案章节被召回的比例，跨章节题按比例计；
- **MRR**：第一个正确章节排名倒数的均值，看排得靠不靠前；
- **Hit@1**：第一名就是正确章节的比例；
- **无答案误报率**：无答案题中仍返回内容的比例，越低越好；
- **平均上下文字符数**：每题返回内容总长度，衡量噪声与成本；
- **p50 延迟**：单题检索耗时中位数。

Recall、MRR、Hit@1 只统计有答案的题；无答案题单独算误报率。

## 怎么读报告

- 先看 Recall@4 与 MRR：召回相近时，MRR 高的策略把正确答案排得更靠前。
- 同一策略纵向比较不同 `childTopK`：召回池变大不保证排名变好，无关章节可能靠多个弱命中挤到前面，最终把正确章节挤出前四。
- 对比有无相关性阈值的两组：阈值应明显降低无答案误报率，但也可能误杀弱相关的有答案题，结合失败案例判断阈值是否合适。
- 父子分块返回整节，上下文字符数通常高于扁平分块；召回收益是否值得这部分成本，要结合你的模型上下文预算判断。
- 失败案例逐条列出期望章节、实际排名与未召回章节，先看失败再调参数。

## 向量模型

默认使用离线哈希向量：把词与中文双字组合哈希进固定维度，**只能反映字面重叠、没有语义理解**。它的作用是让演示和测试离线跑通，指标仅能验证流程与相对趋势，**不可外推到真实向量模型**，报告中也会明确标注。

配置 OpenAI 兼容的 embedding 接口后改用真实向量（见 `.env.example`，密钥只放本地环境变量，切勿提交到仓库）：

```bash
EMBEDDING_API_KEY=你的密钥 \
EMBEDDING_BASE_URL=https://api.openai.com/v1 \
EMBEDDING_MODEL=text-embedding-3-small \
npm run eval -- --docs ./你的文档目录 --dataset ./eval.jsonl
```

也兼容 `OPENAI_API_KEY` 与 `OPENAI_BASE_URL` 变量名。任何兼容 `POST {baseUrl}/embeddings` 协议的服务都可接入。

注意：相关性阈值与向量模型强绑定。预设阈值 0.3 是按离线哈希向量的分数分布选取的，换真实模型后必须用自己的评测集重新校准，不要照抄。

## 以库方式使用

```ts
import {
  createEmbeddings,
  defaultConfig,
  evaluate,
  loadDataset,
  loadSectionsFromDir,
  renderReport,
} from "rag-retrieval-lab";

const { sections, docCount } = await loadSectionsFromDir("./docs");
const questions = await loadDataset("./eval.jsonl");
const results = await evaluate(
  sections,
  questions,
  defaultConfig(),
  createEmbeddings(),
  { docCount },
);
console.log(renderReport(results));
```

重排序已预留 `Reranker` 接口（默认空实现），可在 `evaluate` 的选项中传入自己的实现；真实重排序模型接入计划在 v0.2。

## 开发

```bash
npm run typecheck   # TypeScript 类型检查
npm test            # 单元与集成测试（离线，无需密钥）
npm run build       # 构建到 dist/
```

项目结构：

```text
src/
  sections.ts    Markdown 章节切分与稳定章节编号
  chunking.ts    扁平 / 父子分块（自实现递归切分）
  embeddings.ts  哈希向量与 OpenAI 兼容向量接口
  bm25.ts        BM25 关键词检索
  evaluate.ts    评测引擎：检索、章节聚合、K 扫描
  metrics.ts     Recall / MRR / Hit@1 / 误报率等指标
  report.ts      Markdown 报告与控制台摘要
  cli.ts         命令行入口（demo / eval）
examples/        示例手册、20 道标注题与示例配置
test/            指标、章节、评测集与引擎测试
```

## 已知局限

- 只支持 Markdown 文档，不解析 PDF、Word 等格式；
- 只评测检索质量，不评测大模型生成的答案质量；
- 内存索引，面向中小型文档集的策略对比，不测存储规模；
- 暂未接入真实重排序模型（接口已预留）。

## 许可证

本项目采用 [MIT 许可证](LICENSE)。
