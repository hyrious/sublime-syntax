import { codeToAnsi, extendTheme, mariana } from "../src/prebuilt/index.ts";

const SAMPLES: { title: string; lang: string; code: string; custom?: boolean }[] = [
  {
    title: "TypeScript (Mariana default)",
    lang: "ts",
    code: `export interface HighlightOptions {
  lang: string;
  inlineStyle?: boolean;
}

export function greet(name: string, count = 3): string {
  // Repeat greeting with template literal
  return \`Hello, \${name}! (\${count}x)\`;
}`,
  },
  {
    title: "Go (Mariana default)",
    lang: "go",
    code: `package main

import "fmt"

type Server struct {
	Addr string
	Port int
}

func (s *Server) Start() error {
	fmt.Printf("listening on %s:%d\\n", s.Addr, s.Port)
	return nil
}`,
  },
  {
    title: "Python (Custom extendTheme override)",
    lang: "python",
    custom: true,
    code: `class TokenCache:
    """Simple LRU-like token cache."""

    def __init__(self, limit: int = 1024):
        self.limit = limit
        self._items = {}

    def get(self, key: str):
        return self._items.get(key, None)`,
  },
];

const customTheme = extendTheme(mariana, {
  "keyword, storage.type": "#ff79c6",
  "entity.name.function": "#50fa7b",
  "entity.name.class": "#8be9fd",
});

for (const sample of SAMPLES) {
  const bar = "─".repeat(56);
  console.log(`\n\x1b[1m${sample.title}\x1b[0m`);
  console.log(`\x1b[90m${bar}\x1b[0m`);
  console.log(
    codeToAnsi(sample.code, {
      lang: sample.lang,
      theme: sample.custom ? customTheme : mariana,
    }),
  );
  console.log(`\x1b[90m${bar}\x1b[0m`);
}
