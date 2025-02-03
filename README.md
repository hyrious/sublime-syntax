# @hyrious/sublime-syntax

JavaScript library for syntax highlighting using [Sublime Text syntax definitions](https://www.sublimetext.com/docs/syntax.html).

> [!NOTE]
> Code in this project does not reflect the real implementation in Sublime Text.

## Usage

```js
import { codeToAnsi } from '@hyrious/sublime-syntax'

const code = `foo <<-EOF, 123, :bar
  Hello, world! 123
EOF`
const ansi = await codeToAnsi(code, {
  lang: 'ruby'
})

console.log(ansi)
```

## Docs

- [POC 路线图与能力追踪](./docs/poc-roadmap.md)
- [`.sublime-syntax` 高亮引擎心智模型](./docs/sublime-syntax-mental-model.md)

## Credits

- [Go.sublime-syntax](https://github.com/sublimehq/Packages/blob/master/Go/Go.sublime-syntax) has a brief comment about how the engine works.
- [`vscode-textmate`](https://github.com/microsoft/vscode-textmate) implements the TextMate Grammar.
- [`oniguruma-to-es`](https://github.com/slevithan/oniguruma-to-es) helps making this library in pure JavaScript.
- [`sublimate`](https://github.com/defuz/sublimate/blob/master/src/core/syntax/parser.rs) directly inspires the [`syntect`](https://github.com/trishume/syntect) project.

## License

MIT @ [hyrious](https://github.com/hyrious)
