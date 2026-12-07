import type { SymbolEntry } from "../src/index.ts";
import { indexFiles } from "../src/prebuilt/index.ts";

// Multi-language project files (languages are auto-routed by filename / first line)
const projectFiles: Record<string, string> = {
  "src/auth/service.ts": `export interface AuthSession {
  userId: string;
  expiresAt: number;
}

export class AuthService {
  async verifyToken(token: string): Promise<AuthSession | null> {
    return null;
  }
}

export function createAuthService() {
  return new AuthService();
}
`,
  "cmd/server/main.go": `package main

type Config struct {
	Host string
	Port int
}

func StartHTTPServer(cfg Config) error {
	return nil
}

func main() {
	_ = StartHTTPServer(Config{Host: "127.0.0.1", Port: 8080})
}
`,
  "scripts/pipeline.py": `class BatchIndexer:
    def load_documents(self, root: str):
        return []

    def flush_index(self):
        pass

def run_pipeline():
    indexer = BatchIndexer()
    indexer.flush_index()
`,
};

function printTable(title: string, entries: readonly SymbolEntry[]): void {
  console.log(`\n${title} (${entries.length} hit${entries.length == 1 ? "" : "s"})`);
  console.log("─".repeat(72));
  if (entries.length == 0) {
    console.log("  (no matches)");
    return;
  }
  const nameCol = Math.max(18, ...entries.map((e) => e.name.length + 2));
  const kindCol = 12;
  console.log(
    `  ${"SYMBOL".padEnd(nameCol)}${"KIND".padEnd(kindCol)}LOCATION`,
  );
  for (const e of entries) {
    const loc = `${e.file}:${e.line}:${e.column + 1}`;
    console.log(
      `  ${e.name.padEnd(nameCol)}${(e.kind ?? "-").padEnd(kindCol)}${loc}`,
    );
  }
}

const t0 = performance.now();
const index = indexFiles(projectFiles);
const elapsed = (performance.now() - t0).toFixed(1);
const stats = index.stats();

console.log(
  `Indexed ${stats.fileCount} files -> ${stats.symbolCount} symbols (${stats.uniqueSymbols} unique) in ${elapsed}ms`,
);

printTable('Exact lookup: "AuthSession"', index.lookup("AuthSession"));
printTable('Fuzzy search: "StrtSrv"', index.search("StrtSrv"));
printTable('Fuzzy search: "ld_doc"', index.search("ld_doc"));
printTable('Fuzzy search: "Auth"', index.search("Auth"));
