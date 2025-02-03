# `.sublime-syntax` 高亮引擎心智模型

本文面向一个兼容 Sublime Text 语法定义的 JavaScript 高亮引擎。它应被设计成**编译器加轻量运行时**：构建阶段把语法编译成 highlighter，消费端不再加载 YAML、继承链接器或完整正则转译器。目标不是复述 YAML 字段，而是给出可实现、可测试的编译与运行模型。

依据按可信度排序：

1. [Sublime Text 官方 Syntax Definitions 文档](https://www.sublimetext.com/docs/syntax.html)；
2. [SublimeHQ/Packages](https://github.com/sublimehq/Packages/tree/a83f263f2b1cfd65a25ad45b1b05441244cc9d34) 中实际随 Sublime 发布的语法；
3. [syntect](https://github.com/trishume/syntect/tree/4aa78031e93ebd3e0be7278120d0bd9d2508b1a3) 的加载器、链接器和逐行解析器。
4. [oniguruma-to-es](https://github.com/slevithan/oniguruma-to-es/tree/87ecddc0575c44b927434f1673ec0f8643de0954) 的 Oniguruma 到原生 JavaScript 正则转译器。

Sublime 的闭源实现才是最终裁判。下文把官方明确描述的行为写作“必须”，从 Packages 和 syntect 推导出的行为写作“实现建议”。遇到二者冲突时，应建立最小语法并在 Sublime 中做差分测试。

## 1. 一句话模型

`.sublime-syntax` 是一个**逐行运行、有回溯点的正则状态机**：

- 上下文栈决定当前有哪些规则可竞争；
- scope 栈决定每段文本最终带哪些 scope；
- 每轮在当前行余下文本中选取最早命中的规则，同位置时选规则顺序靠前者；
- 命中为一段文本临时添加 `scope`/`captures`，并在边界处修改上下文栈；
- 行尾保留上下文栈到下一行；
- `branch`/`fail` 额外允许把状态和输出回滚到较早的位置，换一条分支重放。

最重要的区分是：**上下文栈不是 scope 栈**。前者控制下一步怎么解析，后者是高亮结果。一个上下文帧进入或离开时，才会把它的 `meta_scope`、`meta_content_scope` 映射成 scope 栈事件。

## 2. 编译期：把 YAML 链接成运行图

运行时不应反复解释 YAML。加载后先生成不可变的 `SyntaxSet`，再把目标语法及其可达依赖编译成独立 highlighter。

### 2.1 顶层字段

| 字段 | 含义 | 是否影响解析内核 |
| --- | --- | --- |
| `name` | 菜单显示名；缺省可由文件名推出 | 否 |
| `file_extensions` | 自动选择语法用的扩展名；无 basename 的文件写完整名字，如 `.gitignore` | 仅语法选择 |
| `hidden_file_extensions` | 同样参与识别，但不出现在文件对话框列表 | 仅语法选择 |
| `first_line_match` | 扩展名未识别时匹配首行 | 仅语法选择 |
| `scope` | 整个文件的根 scope | 是 |
| `hidden` | 不显示在菜单，仍可被插件指定或被其他语法引用 | 否 |
| `version` | `1` 或 `2`；缺省为 `1`，新语法应使用 `2` | 是 |
| `extends` | 一个包路径，或共同派生于同一 base 的多个父语法 | 编译期 |
| `variables` | 正则片段变量 | 编译期 |
| `contexts` | 命名上下文表，必须最终得到 `main` | 是 |

解析一个文档时，初始上下文是所选语法的 `main`，初始 scope 是顶层 `scope`。根 `main` 应视作不可被永久弹空的文件帧；外部语法引用该语法时，引用的是普通、可弹出的 `main`。

### 2.2 变量

正则里的 `{{name}}` 在编译期递归替换。合法变量引用名匹配 `[A-Za-z0-9_]+`；不符合该形状的 `{{...}}` 保持正则字面意义。继承必须先合并变量，再对父、子上下文中的正则统一展开，因此子语法覆盖变量会改变继承来的规则。

实现必须检测变量递归环和失效正则，不能让递归替换耗尽 JS 调用栈。

### 2.3 继承

继承只合并 `variables` 和 `contexts`；`name`、扩展名、`scope` 等其他顶层字段不继承。同名上下文默认由子语法替换；子上下文首部的：

- `meta_prepend: true`：子规则插在父规则之前；
- `meta_append: true`：子规则插在父规则之后。

多个父语法按声明顺序处理，并且必须来自同一 base。整条继承链的 `version` 必须相同。编译器应检测继承环、非法 base 和同时出现 `meta_prepend`/`meta_append`。

### 2.4 上下文的两类条目

每个 context 是一个有序列表，条目只有两大类：

```ts
type Pattern =
  | { include: ContextRef; applyPrototype?: boolean }
  | {
      match: Regex;
      scope?: ScopeList;
      captures?: Record<number, ScopeList>;
      action?: Action;
      withPrototype?: InlineContext;
    };
```

以下是 context 自身的 meta 条目，必须出现在所有 `match`/`include` 之前，且不作为运行时候选规则：

| 条目 | 作用 |
| --- | --- |
| `meta_scope` | 上下文有效的整个区间，包括进入和退出它的触发文本 |
| `meta_content_scope` | 只覆盖内部内容，不覆盖进入和退出的触发文本 |
| `meta_include_prototype` | 是否自动加入本语法的 `prototype`；缺省 `true`，常在字符串中设为 `false` |
| `clear_scopes` | 进入上下文时临时移除 scope 栈顶若干项；整数移除该数量，`true` 移除全部；退出时恢复 |
| `meta_prepend` / `meta_append` | 仅控制继承合并 |

一个 scope 字符串可含多个以空白分隔的 scope，应按从左到右的顺序压栈。

### 2.5 `include` 是编译期展开，不是调用

`include` 把目标 context 的规则原位展开；目标 context 的 meta 条目被忽略。它不创建上下文帧，也没有“返回”。因此：

```yaml
- include: comments
- match: x
```

等价于把 `comments` 的候选规则放在 `x` 之前。

Context 引用形式包括：

- `local-context`；
- `Packages/Foo/Foo.sublime-syntax`，表示外部语法的 `main`；
- `Packages/Foo/Foo.sublime-syntax#context`；
- `scope:source.foo` 或 `scope:source.foo#context`；
- `push`/`set` 中直接书写的匿名 context。

普通外部 `include` 默认不带入目标语法的 `prototype`。`apply_prototype: true` 才把目标 prototype 加入，但目标 context 若有 `meta_include_prototype: false`，仍不加入。

编译器应递归展开 `include` 的有序视图，同时检测 include 环；不必真的复制规则数组。

### 2.6 prototype 的候选顺序

本语法存在名为 `prototype` 的 context 时，它自动放在本语法其他 context 的规则之前，除非后者声明 `meta_include_prototype: false`。`prototype` 自己不能递归包含自己。

`with_prototype` 是一次 `push`、`set`、`embed` 或 `branch` 所携带的动态规则集：它注入目标帧以及目标语法随后进入的嵌套 context，不受 `meta_include_prototype: false` 抑制。多 context 入栈时，它附着在最右侧、即最终栈顶的目标上；`set` 替换该层 context 时仍随该层传播，直到该层真正被 `pop`。

候选规则的实用顺序可建模为：

```text
外层到内层的有效 with_prototype
当前 context 自身语法的 prototype（若启用）
当前 context 的规则（递归展开 include）
```

这也解释了为什么 `with_prototype` 能在嵌入语法处于字符串等深层 context 时仍抢到结束标记。若由某个动态 prototype 规则再 `push`，更外层动态 prototype 的可见边界需要作为帧状态保存；不要只维护一个全局规则数组。

## 3. 运行时状态

最小但完整的状态可写成：

```ts
interface ParserState {
  contextStack: Frame[];
  scopeStack: Scope[];
  clearStack: Scope[][];
  embedEscapes: EmbedEscape[];
  branchPoints: BranchPoint[];
  line: number;
}

interface Frame {
  syntaxId: number;
  contextId: number;
  dynamicPrototypes: ContextId[];
  triggerCaptures?: CapturedText[]; // 给后续规则中的反向引用
}

interface BranchPoint {
  name: string;
  alternatives: ContextRef[];
  nextAlternative: number;
  inputPosition: { line: number; column: number };
  stateSnapshot: ParserStateSnapshot;
  outputCheckpoint: OutputCheckpoint;
}
```

输出最好不是“每个 token 一个 scope”，而是边界事件：

```ts
type ScopeEvent =
  | { offset: number; op: "push"; scopes: Scope[] }
  | { offset: number; op: "pop"; count: number }
  | { offset: number; op: "clear"; count: number | "all" }
  | { offset: number; op: "restore" };
```

随后把事件归并为 `[start, end, scopeStackSnapshot]`。这个表示能正确处理嵌套或重叠的 capture，并适合按行缓存增量状态。

## 4. 主循环：下一次到底匹配什么

正则使用 Oniguruma 语义，并且一次只在**单行**上执行。调用者应明确每行是否包含换行符；Packages 中有规则会匹配 `\n`，所以最接近 Sublime 的接口是保留行尾换行。

```text
parseLine(line, state):
  cursor = 0

  while cursor <= line.length:
    escape = findEarliestActiveEmbedEscape(line, cursor)
    searchEnd = escape ? escape.start : line.length

    candidates = effectivePatterns(top(contextStack))
    winner = null
    for pattern in candidates in effective order:
      m = pattern.regex.search(line, cursor, searchEnd)
      if m exists and (winner is null or m.start < winner.start):
        winner = (pattern, m)
      // 同起点不替换 winner，所以先定义者获胜

    if escape exists and (winner is null or escape.start <= winner.start):
      executeEmbedEscape(escape)
      cursor = escape.end
      continue

    if winner is null:
      break // [cursor, EOL) 沿用当前 scope 栈

    executeMatch(winner)
    cursor = winner.end

  return scopeEventsAndPersistentState
```

关键点：

- “第一条规则”只用于**同一开始位置**的平局；更晚定义但更早出现的匹配仍会获胜。
- 未匹配的间隙不是无 scope，它继承当前 scope 栈。
- `embed.escape` 限制普通规则的搜索区间；同位置应由 escape 获胜。
- 不要给每个未匹配字符跑一轮正则；一次搜索可以直接跳到 winner 的开始。
- JS 字符串索引是 UTF-16 code unit。若 regex 后端返回字节索引，必须统一坐标系；语法测试的列与编辑器 API 也需明确采用哪一种。

### 4.1 命中本身的 scope

对匹配区间 `[a, b)`：

1. `scope` 作用于整个 `[a, b)`；
2. `captures[n]` 作用于第 `n` 个捕获组实际参与匹配的子区间；`0` 表示完整匹配；
3. 未参与匹配或零长度的 capture 不产生可见区间；
4. capture scope 嵌套在规则的 `scope` 内；
5. 同一位置的 push/pop 事件必须有稳定顺序，使内层先关闭、外层后关闭。

不要假设捕获组编号顺序等于文本顺序。类似 `(?:(x)|(y))+` 的捕获可能交错，应按 `(start, -end)` 一类的区间排序生成事件，而不是简单遍历 `1, 2, 3`。

### 4.2 “触发文本属于谁”

这是最容易写错的部分。对普通 `version: 2` 语义，可使用下表：

| 动作 | 离开 context 的 `meta_scope` | 离开 context 的 `meta_content_scope` | 新 context 的 `meta_scope` | 新 context 的 `meta_content_scope` |
| --- | --- | --- | --- | --- |
| 无动作 | 是 | 是 | — | — |
| `push` | 是 | 是 | 是 | 否 |
| `pop` | 是 | 否 | — | — |
| `set` | 是 | 否 | 是 | 否 |

即：`meta_scope` 包括开、关定界符；`meta_content_scope` 排除开、关定界符。规则自己的 `scope`/`captures` 再叠加到触发文本上。

`clear_scopes` 在目标 context 的 `meta_scope` 和 `meta_content_scope` 之前应用。离开该 context 时恢复被清掉的 scopes。实现上必须按**每一帧**记录被清掉的内容，不能只记数量，因为中途可能继续 push/pop。

## 5. 所有 match 动作

一个 match 只能选择一个主动作：`push`、`pop`、`set`、`embed`、`branch`、`fail`；较新版本允许 `pop: N` 与 `push`、`set`、`embed` 或 `branch` 组合，此时先 pop 再执行另一个动作。

### 5.1 无动作

只输出 `scope`/`captures`，上下文栈不变。无动作的零长度匹配必须拒绝，否则必然死循环。

### 5.2 `push`

`push: X` 在现有栈顶上压入 `X`。若值是列表 `[A, B, C]`，按该顺序压栈，最右侧 `C` 成为新栈顶。匿名 context 与命名 context 等价，只是没有可复用名字。

匹配捕获可被新压入 context 的正则通过 `\1`、`\2` 等引用，典型用途是 heredoc 结束符。因此帧要保存**触发 push 的匹配文本和 capture 区间**，并在实际运行目标正则前安全转义替换。`embed.escape` 中的反向引用同样来自触发 `embed` 的 match。

`pop: N` 与 `push` 组合时，先弹 N 帧，再 push；触发文本按 lookahead 式边界处理，不获得被弹 context 的 meta scopes。

### 5.3 `pop`

`pop: true` 等于 `pop: 1`；正整数弹出相应帧。关闭定界符获得离开帧的 `meta_scope`，但不获得其 `meta_content_scope`。弹出多帧时，必须同步：

- 移除每帧贡献的 meta scopes；
- 恢复每帧 `clear_scopes` 保存的 scopes；
- 使已离开栈深度中的 branch point 失效；
- 移除已离开的 embed escape；
- 结束相应动态 prototype 的生命周期。

根文件 context 不应被弹成永久空栈。

### 5.4 `set`

`set: X` 在控制流上等于弹出当前帧，再压入 `X`，但**scope 边界不能粗暴复用 `pop(); push()` 的输出**。在 `version: 2` 中，触发文本同时获得旧、新 context 的 `meta_scope`，不获得二者的 `meta_content_scope`。

`set: [A, B]` 仍是 `A` 先入、`B` 在栈顶。当前栈层携带的 `with_prototype` 传给替代后的这一层，直到它被真正 pop。

`pop: N` 与 `set` 组合时弹 N 帧再压入目标，而不是“额外执行 set 自带的一次 pop”。

### 5.5 `embed` / `escape`

```yaml
- match: '<script>'
  embed: scope:source.js
  embed_scope: meta.embedded.js.html
  escape: '(?=</script>)'
  escape_captures:
    0: punctuation.section.embedded.end
```

`embed` 只接受一个 context 引用，并要求 `escape`。行为像 push，但额外登记一个与此次 embed 栈深度绑定的抢占式 escape：

1. 每轮先搜索所有有效 escape；
2. 普通规则不得跨过最早 escape；
3. 到达 escape 时，无论嵌入语法当前又 push 了多少层，都弹回 embed 前的栈深度；
4. escape 文本由宿主继续解析，除非 escape 自己消费了它；常见 lookahead escape 长度为零；
5. `escape_captures` 只给 escape match 着色；
6. escape 文本不获得被弹嵌入 contexts 的 `meta_scope` 或 `meta_content_scope`。

`embed_scope` 覆盖 match 之后、escape 之前的区域，概念上类似包装 context 的 `meta_content_scope`。在 `version: 2` 中，若指定 `embed_scope`，它替代被嵌入语法的顶层 `scope`；version 1 则二者叠加。

`pop: N` 与 `embed` 组合时，先弹 N 帧再建立嵌入和 escape checkpoint。

### 5.6 `branch` / `branch_point` / `fail`

```yaml
- match: (?=\()
  branch_point: open-parens
  branch: [paren-group, arrow-function]
```

`branch` 是带 checkpoint 的 push：保存 match 前后的输入位置、完整解析状态和已输出事件，先尝试第一个 alternative。

遇到 `fail: open-parens` 时：

1. 从内到外寻找仍有效的同名 branch point；
2. 若不存在、已因 pop 失效或超过回溯窗口，`fail` 无效果；
3. 若还有 alternative，撤销 branch 之后的上下文/scope/escape/branch 状态和输出；
4. 恢复 branch 点，压入下一个 alternative；
5. 从 branch match 之后重放文本；branch match 自己的 scope/captures 必须保留；
6. 若 alternative 耗尽，应按兼容性测试决定最终行为，而不能继续使用已失败分支的输出。

回溯可以跨行。Sublime 最多回退 128 行，因此 branch 活跃期间的输出是**暂定结果**；引擎要么缓存这 128 行的输入和行首状态以便重放，要么把尚未提交的 token 留在事务缓冲区。分支所在帧被 pop 后，对应 checkpoint 失效。

`pop: N` 与 `branch` 组合时，checkpoint 仍以动作前状态为基准，选择 alternative 时先执行该 pop。

## 6. 零宽匹配与终止性

Packages 合法使用空字符串或 lookahead 搭配 `push`、`set`、`pop`、`branch`、`fail`，所以不能一概禁掉零宽匹配。建议的进度条件是：

```text
每一步必须至少改变以下一项：
  输入位置、上下文栈、有效 prototype 集、embed/branch 状态。
否则该候选无效或触发防循环策略。
```

特别危险的是同一位置上的 `push` 空匹配紧接 `pop` 空匹配，恢复到完全相同状态。syntect 的实现会检测这种环并向前推进一个 Unicode 字符，同时还设置约 100 层的栈深保护；这些数值不是文档规范，但 JS 实现必须有等价的确定性保护和诊断。

只用“上次 cursor 相同就前进”是不够的，因为合法的零宽状态转换经常需要在同一位置连续执行多次。可对 `(line, cursor, contextStack identity, prototype identity, checkpoint identity)` 做循环检测。

## 7. `version: 1` 与 `version: 2`

缺省是 version 1。若目标是加载任意现存语法，就不能只实现 version 2。官方列出的兼容差异共有五类：

1. `embed_scope` 与被嵌入语法顶层 `scope`：v1 叠加，v2 在指定前者时替换后者；
2. `set` 触发文本与旧 `meta_content_scope`：v1 错误地保留，v2 排除；
3. `set` 目标带 `clear_scopes`：v1 保留历史不一致，v2 修正；
4. embed escape 文本与被弹 meta scopes：v1 错误地不带这些 scope；官方兼容章节描述的 v2 目标行为需用 Sublime 实测固定事件顺序；
5. capture group 的文本顺序与编号顺序不同时：v1 可能漏掉后出现的低编号 capture，v2 应按区间正确应用。

这里第 4 项尤其不能仅凭 syntect 当前源码定论：它的注释和实现仍可能在追赶 Sublime。建议把官方兼容章节的每个例子原样变成 v1/v2 golden test。

## 8. 增量高亮

普通解析的未来只依赖当前持久状态，因此可以缓存每行行首：

```ts
interface LineCache {
  inputHash: number;
  startState: PersistentState;
  endState: PersistentState;
  scopeEvents: ScopeEvent[];
  speculative: boolean;
}
```

编辑后从最近一个已知行首状态向后重算；当新旧的 `endState` 与输出均相等时可停止。比较状态应使用结构化 intern ID 或稳定 hash，不能只比较栈深。

`branch` 破坏了“前一行一经算完就永不变化”：活跃 branch point 后至多 128 行可能被 `fail` 重写。缓存层必须能替换已产生的行结果，并把这些行标为 speculative。`embed.escape` 不需要回看已经提交的文本，但其 escape 正则和目标栈深属于持久状态。

## 9. 编译器、产物与运行时

这个项目更接近编译器，而不是每次高亮都解释 `.sublime-syntax` 的解释器。建议明确分成两个包：

```text
@sublime-syntax/compiler     构建时依赖
  YAML + 继承/linker + oniguruma-to-es + 诊断

@sublime-syntax/runtime      消费端依赖
  context/scope 状态机 + RegExp/EmulatedRegExp 构造 + token 输出
```

编译器内部保持四层即可：

1. `loader`：YAML 1.2、字段校验、变量和匿名 context；
2. `linker`：继承、引用解析、可达性裁剪、include/prototype 有序视图；
3. `codegen`：正则转译、字符串和 scope intern、IR 序列化或 ESM 生成；
4. `runtime`：逐行状态机，只产出 scope 事件，不关心 YAML 和颜色。

高亮解析与 theme 匹配应解耦。`.sublime-syntax` 只产生 scope；颜色、字体和 selector 优先级属于 `.sublime-color-scheme`/`.tmTheme` 的另一套模型。

### 9.1 编译产物

产物可以是纯 JSON IR，也可以是直接可 tree-shake 的 ESM。ESM 通常更合适，因为 `RegExp` 自身不可 JSON 序列化，而模块初始化时可以只构造一次。二者应共享同一逻辑 schema：

```ts
interface CompiledHighlighter {
  formatVersion: 1;
  syntaxVersion: 1 | 2;
  rootContext: number;
  scopes: string[];
  contexts: CompiledContext[];
  regexes: CompiledRegex[];
  capabilities: {
    emulatedRegExp: boolean;
    dynamicRegex: boolean;
    branch: boolean;
  };
}

type CompiledRegex =
  | { kind: "native"; source: string; flags: string }
  | {
      kind: "emulated";
      source: string;
      flags: string;
      options: EmulatedRegExpOptions;
    }
  | { kind: "dynamic"; onigurumaTemplate: string };
```

`contexts` 中只保存整数 ID 和紧凑动作，不保存 context 名、包路径、YAML 节点或展开后的重复 include。调试信息应是可选 sidecar，生产产物可去除。scope 字符串和相同正则应 intern；只打包从入口 `main` 经 include、push、set、embed、branch 和 prototype 可达的语法图。

编译 API 可以很小：

```ts
const highlighter = await compileSyntax({
  entry: "Packages/JavaScript/JavaScript.sublime-syntax",
  files,
  target: "ES2024",
});

await emitHighlighter(highlighter, "javascript.highlighter.js");
```

运行 API 不应出现 YAML 或 compiler：

```ts
const highlighter = await javascript.createHighlighter();
const state = highlighter.createState();
const result = highlighter.highlightLine(line, state);
```

### 9.2 用 `oniguruma-to-es` 做 AOT

原生 JavaScript `RegExp` 不是 Oniguruma 的透明替代。构建阶段使用 [`toRegExpDetails()`](https://github.com/slevithan/oniguruma-to-es#toregexpdetails)，把每个静态 Oniguruma 规则转成可序列化的 `{ pattern, flags, options? }`：

- 没有 `options` 时，运行时只需 `new RegExp(pattern, flags)`；
- 有 `options` 时，才使用可 tree-shake 的 `EmulatedRegExp`；官方给出的体积约为 3 kB minzip；
- 开启 `hasIndices: true` 获得 `d` flag 和捕获区间；
- 开启 `global: true`，通过 `lastIndex = cursor` 从当前列搜索，不能使用 sticky `y`，因为 Sublime 要找 cursor 之后最早的匹配；
- `target` 必须固定进产物元数据，不能用随构建机器变化的 `auto`；若基线允许，优先 `ES2024`，它对字符类交集等能力没有 `ES2018` 的限制；
- 初期建议 `accuracy: "strict"`，无法精确转译就给出带 syntax、context、rule 的编译错误，而不是静默改变高亮。

运行时 regex wrapper 仍应统一暴露“从 offset 搜索、返回完整 capture regions、允许/拒绝空匹配”。`RegExp` 对象只在 highlighter 初始化时构造一次，逐行解析不能重新构造。

### 9.3 动态反向引用是 AOT 边界

heredoc context 或 `embed.escape` 中的 `\1` 引用的是**另一条触发规则**捕获的文本。该文本在构建时未知，因此这类正则不能完全编译成固定 `RegExp`。

`oniguruma-to-es` 的 `rules.allowOrphanBackrefs` 只跳过孤立反向引用校验，并添加占位 capture，以便模板稍后替换；它不会把跨规则捕获自动参数化。可靠策略是：

1. 编译器标记含动态反向引用的规则并保留变量展开后的 Oniguruma 模板；
2. 进入相关帧时，用触发 match 的捕获文本做正则安全转义和替换；
3. `createHighlighter()` 发现产物声明 `dynamicRegex` 时，按需加载 `oniguruma-to-es`；初始化完成后，逐行 API 保持同步；
4. 以 `(ruleId, capturedValues, target)` 为键做有界 LRU 缓存；
5. 没有动态规则的 highlighter 不包含也不加载转译器。

不要直接替换已经生成的 ES `source`：转译可能重编号或隐藏捕获组，也可能根据大小写模式和 Unicode 语义改写字面量。若未来需要完全无 compiler 的浏览器包，应另做经过差分验证的动态模板 codegen；它不是第一版值得承担的复杂度。

### 9.4 两种发布形态

建议同时支持但共享一种 IR：

- `compileSyntax()`：应用构建时编译自己的 syntax；
- 预编译语言包：库作者发布 `javascript.highlighter.js` 等成品，用户只依赖 runtime。

不建议第一版做“浏览器中任意上传 YAML 并立即编译”。那会迫使 loader、linker 和正则转译器进入默认 bundle，与预编译目标冲突；以后可以作为单独的 `compiler/browser` 入口提供。

## 10. 最小伪代码

```text
compileSyntaxSet(files):
  parse YAML
  validate headers and context meta prefix
  resolve inheritance DAG
  merge variables, then expand all regex variables
  assign stable syntax/context IDs
  resolve local/file/scope/#context references
  retain only contexts and syntaxes reachable from the entry
  build lazy ordered include/prototype views
  transpile static Oniguruma regexes to serializable ES details
  mark cross-pattern backref regexes as dynamic templates
  emit compact IR or an ESM highlighter

executeMatch(pattern, match):
  if action is fail:
    return rewindAndRetry(pattern.fail)

  if action is branch:
    save checkpoint
    action = push(first alternative)

  emit scope-boundary events for leaving/entering meta scopes
  emit pattern.scope over full match
  emit captures over their actual regions
  mutate context stack according to action
  register or remove embed escapes and branch points
  preserve trigger captures and dynamic prototypes on new frames
  assert progress-or-new-state

highlight(lines):
  state = root main + root scope
  for each physical line including its newline:
    output[line] = parseLine(line, state)
    cache persistent end state
    if fail rewound across lines:
      replace all replayed speculative outputs
```

## 11. 实现顺序与验收矩阵

最小可交付顺序：

1. YAML、变量、local include、`match`/`scope`/`captures`；
2. context/scope 双栈，`push`/`pop`/`set`、meta scopes、`clear_scopes`；
3. 外部 file/scope 引用、prototype、`apply_prototype`、`with_prototype`；
4. `embed`/`escape`；
5. 继承和 version 1/2；
6. `branch`/`fail` 与跨行事务；
7. highlighter codegen、动态正则的懒加载和缓存；
8. 增量缓存和性能保护。

每层至少覆盖：消费匹配、零宽匹配、多 context 入栈、跨行状态、Unicode、捕获组未参与、同起点优先级、include 环、动态反向引用。最终验收应直接运行 SublimeHQ/Packages 的 `syntax_test_*`；仅比较“看起来颜色相同”会漏掉 scope 栈顺序和负 selector。

## 12. 已知证据边界

- 官方文档明确规定字段、最左匹配/同位置顺序、prototype、嵌入、继承、128 行 branch 限制和 version 差异。
- Packages 是兼容面的现实定义；高级字段不是可忽略特例。以所检查提交计，约有 `embed` 378 处、`branch` 159 处、`fail` 239 处、`clear_scopes` 168 处。
- syntect 清楚展示了可行的数据结构：分离 context stack 与 scope events、保存 push 捕获、按行缓存、动态 prototype 边界、embed escape stack、branch checkpoint。它是实现参考，不是规范替代品。
- `oniguruma-to-es` 明确支持预编译为 `{ pattern, flags, options }`；绝大多数产物只需原生 `RegExp`，需要高级匹配结果修正时才依赖轻量 `EmulatedRegExp`。它仍有少数极罕见的不支持特性，编译器必须把这些报告为诊断。
- Sublime 没有公开完整引擎源码。scope 事件在同一 offset 的极端排序、所有 v1 历史 bug、栈深/长行限制等，仍应通过最小语法在真实 Sublime 上探测。
