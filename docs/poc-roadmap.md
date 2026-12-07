# POC 路线图与能力追踪

本文档追踪 `@hyrious/sublime-syntax` POC 阶段的能力边界、里程碑与验收标准。核心解析语义参考 [sublime-syntax-mental-model.md](./sublime-syntax-mental-model.md)。

## 1. POC 目标与原则

- **聚焦现代能力**：仅实现 `.sublime-syntax` `version: 2` 语义，不背负 `version: 1` 历史兼容包袱，不兼容 `.tmLanguage`。
- **编译与运行解耦**：先以内存紧凑 IR（`src/ir.ts`）解耦 `compiler` 与 `runtime`，确保后续可平滑扩展为 AOT 产物。
- **验证两大核心假设**：
  1. 纯 TypeScript（基于 `oniguruma-to-es` + 行内位置缓存）能否以可接受的性能运行真实的 `SublimeHQ/Packages` v2 语法；
  2. 基于高亮引擎产出的 Scope 事件流，能否以极低成本复刻 Sublime 同款的零 AST 符号索引服务。

## 2. 能力取舍矩阵

| 能力 | 决策 | 状态 | 说明 |
| --- | --- | --- | --- |
| 纯 `version: 2` 语义 | 纳入 | 已完成 | 跳过 v1 兼容分支 |
| YAML 1.2 Loader + 变量展开 + `extends` 继承 | 纳入 | 已完成 | 支持 `meta_prepend` / `meta_append` |
| 双栈状态机（`push`/`pop: N`/`set`） | 纳入 | 已完成 | Context 栈与 Scope 栈分离，支持 `meta_scope` / `meta_content_scope` / `clear_scopes` |
| `prototype` / `with_prototype` / `apply_prototype` | 纳入 | 已完成 | 含 `meta_include_prototype: false` |
| `embed` / `escape` 抢占式嵌入 | 纳入 | 已完成 | 含 `embed_scope` / `escape_captures` |
| `oniguruma-to-es` 静态转译 + 行内位置缓存 | 纳入 | 已完成 | 抽象 Regex 执行接口，便于后续插拔后端 |
| Scope Selector 解析与匹配 | 纳入 | 已完成 | 同时服务于符号索引与极简主题着色 |
| 符号索引器（`.tmPreferences` 规则 + 倒排索引） | 纳入 | 已完成 | 支持 `symbolTransformation` 与吞吐量压测 |
| `branch` / `fail` 跨行回溯 | 纳入 | 已完成 | 支持 128 行窗口跨行事务回放（`highlightDocument` / `tokenizeDocument`） |
| 动态反向引用（`\1` heredoc） | 暂跳过 | 未计划 | 编译期明确报错/诊断 |
| 独立 ESM 代码生成与多语言 AOT 编译器 | 纳入 | 已完成 | `compileEngine` + `optimizeEngine` + `emitEngineModule` + CLI + 零依赖 `@hyrious/sublime-syntax/runtime` |
| `.tmLanguage` 兼容 | 不做 | — | — |

## 3. 里程碑追踪

### Milestone 1：核心编译与高亮引擎（`src/compiler/` + `src/runtime/`）

- [x] 安装核心依赖（`yaml`、`oniguruma-to-es`）并配置测试脚本
- [x] 定义紧凑 IR（`src/ir.ts`）
- [x] 实现 YAML Loader、变量展开与 `extends` / `include` Linker
- [x] 实现基于 `oniguruma-to-es` 的静态正则编译与行内匹配位置缓存
- [x] 实现双栈状态机（`push`/`pop: N`/`set`、`meta_*`、`clear_scopes`、`prototype`/`with_prototype`、`embed`/`escape`）
- [x] 实现极简 `syntax_test_*` 断言运行器，跑通基础 v2 语法断言（后续可接入官方 `SublimeHQ/Packages` 回归集）

### Milestone 2：Scope Selector 与索引服务（`src/selector/` + `src/indexer/`）

- [x] 实现 Scope Selector 解析与匹配器（后代、`,`/`|` 并集、`&` 交集、`-` 排除、`(...)` 分组、优先级评分）
- [x] 实现流式符号提取器，支持 `.tmPreferences` XML 解析与 `symbolTransformation`（`s/.../.../g`）
- [x] 构建内存倒排索引 `symbol -> [{ file, line, col, kind, scope }]`，支持增量更新与模糊搜索
- [x] 吞吐量基准测试：精简 Go v2 语法下 5,500 行 / 1,000 符号耗时 ~8.5 ms（约 646k lines/sec，单核）

### Milestone 3：可视化 Playground、官方语法回归与本地索引 CLI

- [x] 基于 `index.html` + `main.ts` 搭建实时高亮 + Hover Scope 栈查看器 + 实时符号大纲与模糊搜索（含 Go 与 Markdown 嵌入 Go 示例，全量含编译器浏览器产物 ~59.5 kB gzip，零 WASM）
- [x] 补齐跨行 `branch` / `fail` 128 行事务回放（`highlightDocument` / `tokenizeDocument`）
- [x] 接入真实 `SublimeHQ/Packages` 官方 v2 语法回归验证：
  - `JSON/JSON.sublime-syntax` + `syntax_test_json.json`：**135/135（100%）通过**
  - `Go/Go.sublime-syntax`（1,765 行、178 context、156 正则）编译耗时 ~32ms；`syntax_test_go.go`（6,190 行）：**4,350/4,402（98.8%）通过**（前 5,706 行 0 失败；余下 52 条仅涉及未安装的外部语言注入子包）
  - `JavaScript/TypeScript.sublime-syntax`（3 层 `extends` 继承链，4,061 行、451 context、325 正则）编译耗时 ~51ms；`syntax_test_typescript.ts`（1,863 行）：**1,329/1,340（99.2%）通过**
  - 官方完整 Go 语法流式索引压测：6,191 行耗时 **~33 ms（~189k lines/sec，单核）**
- [x] 本地目录索引 CLI（`scripts/index-workspace.ts` / `npm run index -- <query>`）：已切换为**官方 `TypeScript.sublime-syntax` + 官方 `Symbol List.tmPreferences` + 官方 `Go.sublime-syntax`**，扫描当前仓库 24 个文件（13,240 行）提取 338 个符号（含类方法、接口、类型、函数、标题），耗时 ~490 ms（~27k lines/sec）

## 4. 目录结构

```text
src/
  ir.ts           # 编译期与运行期共享的紧凑 IR 类型
  compiler/       # YAML loader、变量展开、extends/include linker、正则转译
  runtime/        # 双栈状态机、行内位置缓存、ScopeEvent 输出
  selector/       # Scope Selector 解析与匹配（主题 + 索引共用）
  indexer/        # 基于 Scope 流和规则的符号提取与倒排索引
  index.ts        # 对外导出
```
