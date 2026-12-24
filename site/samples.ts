export interface ShowcaseSample {
  readonly id: string;
  readonly lang: string;
  readonly label: string;
  readonly filename: string;
  readonly code: string;
}

export const SHOWCASE_SAMPLES: readonly ShowcaseSample[] = [
  {
    id: "ts",
    lang: "typescript",
    label: "TypeScript",
    filename: "cache.ts",
    code: `// Zero-WASM Sublime Text syntax engine in pure JavaScript
export interface CacheEntry<T> {
  readonly value: T;
  readonly expiresAt: number;
}

export class MemoryCache<T> {
  private readonly store = new Map<string, CacheEntry<T>>();

  constructor(private readonly ttlMs = 30_000) {}

  get(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: T): this {
    this.store.set(key, { value, expiresAt: Date.now() + this.ttlMs });
    return this;
  }
}

export async function fetchWithCache<T>(
  cache: MemoryCache<T>,
  url: string,
): Promise<T> {
  const hit = cache.get(url);
  if (hit !== undefined) return hit;

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(\`Request failed: \${response.status} \${response.statusText}\`);
  }
  const data = (await response.json()) as T;
  cache.set(url, data);
  return data;
}`,
  },
  {
    id: "go",
    lang: "go",
    label: "Go",
    filename: "worker.go",
    code: `package worker

import (
\t"context"
\t"errors"
\t"sync"
\t"time"
)

type Job func(ctx context.Context) error

type Pool struct {
\tconcurrency int
\tjobs        chan Job
\twg          sync.WaitGroup
}

func NewPool(concurrency int) *Pool {
\tif concurrency <= 0 {
\t\tconcurrency = 4
\t}
\treturn &Pool{
\t\tconcurrency: concurrency,
\t\tjobs:        make(chan Job, concurrency*2),
\t}
}

func (p *Pool) Start(ctx context.Context) <-chan error {
\terrs := make(chan error, p.concurrency)
\tfor range p.concurrency {
\t\tp.wg.Add(1)
\t\tgo func() {
\t\t\tdefer p.wg.Done()
\t\t\tfor job := range p.jobs {
\t\t\t\trunCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
\t\t\t\tif err := job(runCtx); err != nil && !errors.Is(err, context.Canceled) {
\t\t\t\t\terrs <- err
\t\t\t\t}
\t\t\t\tcancel()
\t\t\t}
\t\t}()
\t}
\treturn errs
}`,
  },
  {
    id: "python",
    lang: "python",
    label: "Python",
    filename: "pipeline.py",
    code: `from __future__ import annotations
from dataclasses import dataclass
from typing import Iterable, Iterator


@dataclass(frozen=True)
class TokenSpan:
    start: int
    end: int
    scope: str


class BatchProcessor:
    """Streams normalized records in fixed-size chunks."""

    def __init__(self, batch_size: int = 128) -> None:
        if batch_size <= 0:
            raise ValueError(f"batch_size must be positive, got {batch_size}")
        self.batch_size = batch_size

    def chunked(self, items: Iterable[str]) -> Iterator[list[str]]:
        buf: list[str] = []
        for raw in items:
            cleaned = raw.strip()
            if not cleaned or cleaned.startswith("#"):
                continue
            buf.append(cleaned)
            if len(buf) >= self.batch_size:
                yield buf
                buf = []
        if buf:
            yield buf`,
  },
  {
    id: "ruby",
    lang: "ruby",
    label: "Ruby",
    filename: "heredoc.rb",
    code: `# Dynamic heredoc backreferences (\\3) & trailing-line expressions
class QueryRunner
  def initialize(table)
    @table = table
  end

  def render_report(user, limit)
    # Arguments after <<-EOF are parsed as normal Ruby before the body begins
    foo(<<-EOF, 1, :sym)
      Hello, #{user.capitalize}!
      Requested limit: #{limit}
    EOF

    # Embedded SQL heredoc with trailing arguments
    exec_query(<<~'SQL', limit, :readonly)
      SELECT id, name, created_at
      FROM reports
      WHERE active = TRUE
      ORDER BY created_at DESC
      LIMIT $1;
    SQL
  end

  def format_pattern(tag)
    # Custom-delimiter literals & regexes using \\1 backreferences
    label = %q|tag=#{tag}|
    [label, %r!^\\s*(#{Regexp.escape(tag)})$!i]
  end
end`,
  },
  {
    id: "md",
    lang: "markdown",
    label: "Markdown",
    filename: "guide.md",
    code: `# Reports

## List active reports

\`\`\`sql
SELECT id, name FROM reports WHERE active = TRUE;
\`\`\`

## Render a title

\`\`\`ts
function title(report: { name: string }) {
  return report.name.trim();
}
\`\`\``,
  },
  {
    id: "html",
    lang: "html",
    label: "HTML + CSS + JS",
    filename: "card.html",
    code: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Embedded Languages Demo</title>
  <style>
    .badge {
      display: inline-flex;
      padding: 0.25rem 0.6rem;
      border-radius: 6px;
      background: #303841;
      color: #5fb3b3;
      font: 600 12px/1.4 ui-monospace, monospace;
    }
  </style>
</head>
<body>
  <article class="card" data-engine="sublime-syntax">
    <h1>Multi-language Embed</h1>
    <span class="badge">Zero WASM</span>
  </article>
  <script type="module">
    const card = document.querySelector("[data-engine]");
    console.log("Loaded:", card?.dataset.engine);
  </script>
</body>
</html>`,
  },
  {
    id: "cpp",
    lang: "c++",
    label: "C++",
    filename: "ring_buffer.hpp",
    code: `#pragma once
#include <array>
#include <cstddef>
#include <optional>

template <typename T, std::size_t Capacity>
class RingBuffer {
public:
  bool push(T value) noexcept {
    if (size_ == Capacity) return false;
    data_[tail_] = std::move(value);
    tail_ = (tail_ + 1) % Capacity;
    ++size_;
    return true;
  }

  std::optional<T> pop() noexcept {
    if (size_ == 0) return std::nullopt;
    T out = std::move(data_[head_]);
    head_ = (head_ + 1) % Capacity;
    --size_;
    return out;
  }

  [[nodiscard]] std::size_t size() const noexcept { return size_; }

private:
  std::array<T, Capacity> data_{};
  std::size_t head_ = 0, tail_ = 0, size_ = 0;
};`,
  },
  {
    id: "sql",
    lang: "sql",
    label: "SQL",
    filename: "analytics.sql",
    code: `-- Daily active repositories and median compile latency
WITH daily_builds AS (
  SELECT
    date_trunc('day', created_at) AS day,
    repo_id,
    compile_ms,
    gzip_bytes
  FROM aot_build_events
  WHERE created_at >= NOW() - INTERVAL '14 days'
    AND status = 'success'
)
SELECT
  day,
  COUNT(DISTINCT repo_id) AS active_repos,
  ROUND(AVG(compile_ms)::numeric, 2) AS avg_compile_ms,
  MIN(gzip_bytes) AS smallest_bundle_bytes
FROM daily_builds
GROUP BY day
ORDER BY day DESC
LIMIT 14;`,
  },
  {
    id: "toml",
    lang: "toml",
    label: "TOML",
    filename: "config.toml",
    code: `[package]
name = "sublime-syntax"
version = "0.1.0"
edition = "2026"

[compiler.optimize]
flatten_includes = "smart"
strip_names = true
features = ["highlight", "index"]

[[targets]]
name = "web-core"
languages = ["typescript", "go", "json"]
max_gzip_kb = 25`,
  },
  {
    id: "json",
    lang: "json",
    label: "JSON",
    filename: "package.json",
    code: `{
  "name": "@hyrious/sublime-syntax",
  "type": "module",
  "sideEffects": false,
  "exports": {
    ".": "./dist/index.js",
    "./core": "./dist/core.js",
    "./compiler": "./dist/compiler/index.js"
  },
  "dependencies": {
    "oniguruma-to-es": "^4.3.6",
    "yaml": "^2.9.1"
  }
}`,
  },
];
