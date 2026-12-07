import aotPackagesData from "../.cache/site/aot-packages.json";
import coreRuntimeIife from "../.cache/site/core-runtime.txt?raw";
import { compileEngine, emitEngineModule, type EngineFeature } from "../src/compiler/index.ts";

interface AotPackageInfo {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly requires: readonly string[];
  readonly files: Readonly<Record<string, string>>;
  readonly preferences: Readonly<Record<string, string>>;
}

interface CustomFileEntry {
  readonly name: string;
  readonly kind: "syntax" | "preferences";
  readonly content: string;
}

type OutputFormat = "esm" | "standalone" | "json";

const DEFAULT_SYMBOL_RULES = [
  { selector: "entity.name.function - comment - string", kind: "function" },
  { selector: "entity.name.class - comment - string", kind: "class" },
  {
    selector:
      "entity.name.struct, entity.name.enum, entity.name.interface, entity.name.trait, entity.name.type",
    kind: "type",
  },
  { selector: "entity.name.section", kind: "section" },
];

const PACKAGES = aotPackagesData.packages as unknown as readonly AotPackageInfo[];
const PACKAGE_MAP = new Map(PACKAGES.map((p) => [p.id, p]));

async function measureGzipBytes(text: string): Promise<number | null> {
  if (typeof CompressionStream === "undefined") return null;
  try {
    const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
    const buf = await new Response(stream).arrayBuffer();
    return buf.byteLength;
  } catch {
    return null;
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} kB`;
}

function makeStandaloneEsm(esmCode: string): string {
  const importRe = /^import\s*\{([^}]+)\}\s*from\s*["']@hyrious\/sublime-syntax\/core["'];?\s*$/m;
  const match = importRe.exec(esmCode);
  if (!match) return esmCode;
  const specifiers = match[1]!.trim();
  const replacement = [
    "// @hyrious/sublime-syntax/core (inlined standalone zero-dependency runtime)",
    coreRuntimeIife,
    `const { ${specifiers} } = __sublimeCore;`,
  ].join("\n");
  return esmCode.replace(importRe, () => replacement);
}

function downloadFile(filename: string, content: string, mime = "text/javascript;charset=utf-8"): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function mountAotBuilder(container: HTMLElement): { destroy(): void } {
  const selectedIds = new Set<string>(["JavaScript", "Regular Expressions", "Go", "JSON"]);
  const customFiles: CustomFileEntry[] = [];

  let format: OutputFormat = "esm";
  let featHighlight = true;
  let featIndex = true;
  let stripNames = true;
  let flattenIncludes = true;
  let emitDts = true;

  let lastOutputCode = "";
  let lastOutputDts: string | undefined;
  let lastFilename = "sublime-engine.mjs";
  let buildTimer: number | undefined;
  let buildSeq = 0;

  function scheduleBuild(): void {
    updateCliCommand();
    if (buildTimer !== undefined) window.clearTimeout(buildTimer);
    buildTimer = window.setTimeout(() => {
      void runBuild();
    }, 120);
  }

  container.innerHTML = `
    <div class="aot-layout">
      <div class="aot-config">
        <section class="aot-card">
          <div class="aot-card-head">
            <div>
              <h2>1. Select Languages</h2>
              <p class="aot-sub">Official <code>sublimehq/Packages</code> grammars bundled for offline browser AOT compilation.</p>
            </div>
            <div class="aot-quick-btns">
              <button type="button" class="btn-ghost" data-quick="minimal">Minimal</button>
              <button type="button" class="btn-ghost" data-quick="web">Web</button>
              <button type="button" class="btn-ghost" data-quick="all">All</button>
              <button type="button" class="btn-ghost" data-quick="clear">Clear</button>
            </div>
          </div>
          <div class="aot-pkg-grid" id="aot-pkg-grid"></div>
        </section>

        <section class="aot-card">
          <div class="aot-card-head">
            <div>
              <h2>2. Custom Grammars <span class="muted">(optional)</span></h2>
              <p class="aot-sub">Drop or upload your own <code>.sublime-syntax</code> or <code>.tmPreferences</code> files to include in the bundle.</p>
            </div>
            <label class="btn-ghost aot-upload-btn">
              Add Files
              <input type="file" id="aot-file-input" accept=".sublime-syntax,.tmPreferences" multiple hidden />
            </label>
          </div>
          <div class="aot-dropzone" id="aot-dropzone">
            Drop <code>.sublime-syntax</code> / <code>.tmPreferences</code> files here
          </div>
          <ul class="aot-custom-list" id="aot-custom-list"></ul>
        </section>

        <section class="aot-card">
          <div class="aot-card-head">
            <div>
              <h2>3. Build Options</h2>
            </div>
          </div>
          <div class="aot-options-grid">
            <div class="aot-opt-group">
              <span class="aot-opt-label">Output Format</span>
              <label class="radio-row">
                <input type="radio" name="aot-format" value="esm" checked />
                <span><strong>ESM Module</strong> — imports <code>@hyrious/sublime-syntax/core</code></span>
              </label>
              <label class="radio-row">
                <input type="radio" name="aot-format" value="standalone" />
                <span><strong>Standalone ESM</strong> — zero external imports (inlines core runtime)</span>
              </label>
              <label class="radio-row">
                <input type="radio" name="aot-format" value="json" />
                <span><strong>JSON Data</strong> — raw packed IR payload</span>
              </label>
            </div>

            <div class="aot-opt-group">
              <span class="aot-opt-label">Features &amp; Optimizations</span>
              <label class="check-row">
                <input type="checkbox" id="aot-feat-hl" checked />
                <span>Highlight (<code>codeToHtml</code> / <code>codeToAnsi</code> / <code>codeToTokens</code>)</span>
              </label>
              <label class="check-row">
                <input type="checkbox" id="aot-feat-idx" checked />
                <span>Symbol Indexing (<code>indexFiles</code> / <code>extractSymbols</code>)</span>
              </label>
              <label class="check-row">
                <input type="checkbox" id="aot-opt-strip" checked />
                <span>Strip internal context names (<code>--strip-names</code>)</span>
              </label>
              <label class="check-row">
                <input type="checkbox" id="aot-opt-flatten" checked />
                <span>Smart flatten includes</span>
              </label>
              <label class="check-row" id="aot-dts-row">
                <input type="checkbox" id="aot-opt-dts" checked />
                <span>Generate TypeScript declarations (<code>.d.ts</code>)</span>
              </label>
            </div>
          </div>

          <div class="aot-build-bar">
            <button type="button" class="btn btn-primary" id="aot-build-btn">Compile AOT Bundle</button>
            <span class="aot-build-status" id="aot-status"></span>
          </div>
        </section>
      </div>

      <div class="aot-output">
        <section class="aot-card aot-result-card">
          <div class="aot-card-head">
            <div>
              <h2>Compiled Output</h2>
              <p class="aot-sub" id="aot-langs-summary">Select languages and compile.</p>
            </div>
          </div>

          <div class="aot-actions-bar">
            <button type="button" class="btn btn-primary" id="aot-dl-code" disabled>Download Bundle</button>
            <button type="button" class="btn" id="aot-dl-dts" hidden>Download .d.ts</button>
            <span class="aot-filename-tag" id="aot-filename-tag"></span>
          </div>

          <div class="aot-error" id="aot-error" hidden></div>

          <dl class="aot-stats-grid" id="aot-stats">
            <div><dt>Raw Size</dt><dd id="st-raw">—</dd></div>
            <div><dt>Gzip Size</dt><dd id="st-gzip">—</dd></div>
            <div><dt>Languages</dt><dd id="st-langs">—</dd></div>
            <div><dt>Compile Time</dt><dd id="st-time">—</dd></div>
          </dl>

          <div class="aot-ir-meta" id="aot-ir-meta"></div>

          <div class="aot-cli-box">
            <div class="aot-box-label">Equivalent CLI Command</div>
            <pre class="aot-cli-code" id="aot-cli-code"></pre>
          </div>

          <div class="aot-preview-box">
            <div class="aot-box-label">
              <span>Output Preview</span>
              <span class="muted" id="aot-preview-note"></span>
            </div>
            <pre class="aot-preview-code" id="aot-preview-code"></pre>
          </div>
        </section>
      </div>
    </div>
  `;

  const pkgGrid = container.querySelector<HTMLElement>("#aot-pkg-grid")!;
  const fileInput = container.querySelector<HTMLInputElement>("#aot-file-input")!;
  const dropzone = container.querySelector<HTMLElement>("#aot-dropzone")!;
  const customList = container.querySelector<HTMLUListElement>("#aot-custom-list")!;
  const buildBtn = container.querySelector<HTMLButtonElement>("#aot-build-btn")!;
  const statusEl = container.querySelector<HTMLElement>("#aot-status")!;
  const errorEl = container.querySelector<HTMLElement>("#aot-error")!;
  const langsSummaryEl = container.querySelector<HTMLElement>("#aot-langs-summary")!;
  const dlCodeBtn = container.querySelector<HTMLButtonElement>("#aot-dl-code")!;
  const dlDtsBtn = container.querySelector<HTMLButtonElement>("#aot-dl-dts")!;
  const filenameTagEl = container.querySelector<HTMLElement>("#aot-filename-tag")!;
  const stRaw = container.querySelector<HTMLElement>("#st-raw")!;
  const stGzip = container.querySelector<HTMLElement>("#st-gzip")!;
  const stLangs = container.querySelector<HTMLElement>("#st-langs")!;
  const stTime = container.querySelector<HTMLElement>("#st-time")!;
  const irMetaEl = container.querySelector<HTMLElement>("#aot-ir-meta")!;
  const cliCodeEl = container.querySelector<HTMLElement>("#aot-cli-code")!;
  const previewNoteEl = container.querySelector<HTMLElement>("#aot-preview-note")!;
  const previewCodeEl = container.querySelector<HTMLElement>("#aot-preview-code")!;

  const featHlEl = container.querySelector<HTMLInputElement>("#aot-feat-hl")!;
  const featIdxEl = container.querySelector<HTMLInputElement>("#aot-feat-idx")!;
  const optStripEl = container.querySelector<HTMLInputElement>("#aot-opt-strip")!;
  const optFlattenEl = container.querySelector<HTMLInputElement>("#aot-opt-flatten")!;
  const optDtsEl = container.querySelector<HTMLInputElement>("#aot-opt-dts")!;
  const dtsRowEl = container.querySelector<HTMLElement>("#aot-dts-row")!;

  function selectWithDeps(id: string): void {
    selectedIds.add(id);
    const pkg = PACKAGE_MAP.get(id);
    if (pkg) {
      for (const req of pkg.requires) {
        selectedIds.add(req);
      }
    }
  }

  function renderPackages(): void {
    pkgGrid.innerHTML = "";
    for (const pkg of PACKAGES) {
      const checked = selectedIds.has(pkg.id);
      const label = document.createElement("label");
      label.className = `aot-pkg-item${checked ? " selected" : ""}`;
      label.innerHTML = `
        <input type="checkbox" value="${escapeHtml(pkg.id)}" ${checked ? "checked" : ""} />
        <div class="aot-pkg-text">
          <div class="aot-pkg-name">${escapeHtml(pkg.label)}</div>
          <div class="aot-pkg-desc">${escapeHtml(pkg.description)}</div>
        </div>
      `;
      const input = label.querySelector<HTMLInputElement>("input")!;
      input.addEventListener("change", () => {
        if (input.checked) {
          selectWithDeps(pkg.id);
        } else {
          selectedIds.delete(pkg.id);
        }
        renderPackages();
        scheduleBuild();
      });
      pkgGrid.appendChild(label);
    }
  }

  function renderCustomFiles(): void {
    customList.innerHTML = "";
    for (let i = 0; i < customFiles.length; i++) {
      const file = customFiles[i]!;
      const li = document.createElement("li");
      li.className = "aot-custom-item";
      li.innerHTML = `
        <span class="sym-kind">${file.kind === "syntax" ? "syntax" : "prefs"}</span>
        <span class="aot-custom-name">${escapeHtml(file.name)}</span>
        <span class="muted">${formatBytes(new TextEncoder().encode(file.content).byteLength)}</span>
        <button type="button" class="btn-ghost aot-remove">Remove</button>
      `;
      li.querySelector(".aot-remove")!.addEventListener("click", () => {
        customFiles.splice(i, 1);
        renderCustomFiles();
        scheduleBuild();
      });
      customList.appendChild(li);
    }
  }

  async function addUploadedFiles(fileList: FileList | null): Promise<void> {
    if (!fileList) return;
    for (const file of Array.from(fileList)) {
      const isSyntax = file.name.endsWith(".sublime-syntax");
      const isPrefs = file.name.endsWith(".tmPreferences");
      if (!isSyntax && !isPrefs) continue;
      const content = await file.text();
      const existingIdx = customFiles.findIndex((f) => f.name === file.name);
      const entry: CustomFileEntry = {
        name: file.name,
        kind: isSyntax ? "syntax" : "preferences",
        content,
      };
      if (existingIdx >= 0) customFiles[existingIdx] = entry;
      else customFiles.push(entry);
    }
    renderCustomFiles();
    scheduleBuild();
  }

  function updateCliCommand(): void {
    const dirs = Array.from(selectedIds).map((id) =>
      id.includes(" ") ? `"Packages/${id}"` : `Packages/${id}`,
    );
    for (const f of customFiles) {
      if (f.kind === "syntax") dirs.push(f.name.includes(" ") ? `"${f.name}"` : f.name);
    }
    const flags: string[] = [];
    if (format === "json") flags.push("--format json");
    if (stripNames) flags.push("--strip-names");
    if (emitDts && format !== "json") flags.push("--dts");
    const feats: string[] = [];
    if (featHighlight) feats.push("highlight");
    if (featIndex) feats.push("index");
    if (feats.length === 1) flags.push(`--features ${feats[0]}`);

    const outName =
      format === "json"
        ? "./my-engine.json"
        : format === "standalone"
          ? "./my-engine.standalone.mjs"
          : "./my-engine.mjs";

    cliCodeEl.textContent =
      dirs.length === 0
        ? "# Select at least one package or upload a .sublime-syntax file"
        : `npx sublime-syntax compile ${dirs.join(" ")} ${flags.join(" ")} -o ${outName}`.replace(
          /\s+/g,
          " ",
        );
  }

  async function runBuild(): Promise<void> {
    const seq = ++buildSeq;
    errorEl.hidden = true;
    errorEl.textContent = "";

    const files: Record<string, string> = {};
    const preferences: Record<string, string> = {};

    for (const id of selectedIds) {
      const pkg = PACKAGE_MAP.get(id);
      if (!pkg) continue;
      Object.assign(files, pkg.files);
      Object.assign(preferences, pkg.preferences);
    }
    for (const custom of customFiles) {
      if (custom.kind === "syntax") {
        files[`Packages/Custom/${custom.name}`] = custom.content;
      } else {
        preferences[`Packages/Custom/${custom.name}`] = custom.content;
      }
    }

    if (Object.keys(files).length === 0) {
      lastOutputCode = "";
      lastOutputDts = undefined;
      stRaw.textContent = "—";
      stGzip.textContent = "—";
      stLangs.textContent = "0";
      stTime.textContent = "—";
      langsSummaryEl.textContent = "No languages selected.";
      irMetaEl.textContent = "";
      previewCodeEl.textContent = "";
      previewNoteEl.textContent = "";
      dlCodeBtn.disabled = true;
      dlDtsBtn.hidden = true;
      filenameTagEl.textContent = "";
      statusEl.textContent = "";
      return;
    }

    const features: EngineFeature[] = [];
    if (featHighlight) features.push("highlight");
    if (featIndex) features.push("index");
    if (features.length === 0) features.push("highlight");

    statusEl.textContent = "Compiling...";
    buildBtn.disabled = true;

    // Yield a frame so "Compiling..." paints cleanly before synchronous compile.
    await new Promise((r) => setTimeout(r, 16));
    if (seq !== buildSeq) return;

    try {
      const t0 = performance.now();
      const compiled = compileEngine({
        files,
        preferences,
        symbolRules: featIndex ? DEFAULT_SYMBOL_RULES : undefined,
        allowVersion1AsV2: true,
        ignoreMissingScopeRefs: true,
        optimize: {
          flattenIncludes: flattenIncludes ? "smart" : "none",
          stripNames,
        },
      });

      const emitted = emitEngineModule(compiled, {
        format: format === "json" ? "json" : "esm",
        features,
        emitDts: emitDts && format !== "json",
      });

      const finalCode =
        format === "standalone" ? makeStandaloneEsm(emitted.code) : emitted.code;
      const compileMs = performance.now() - t0;

      const rawBytes = new TextEncoder().encode(finalCode).byteLength;
      const gzBytes = await measureGzipBytes(finalCode);
      if (seq !== buildSeq) return;

      lastOutputCode = finalCode;
      lastOutputDts = emitted.dts;
      lastFilename =
        format === "json"
          ? "sublime-engine.json"
          : format === "standalone"
            ? "sublime-engine.standalone.mjs"
            : "sublime-engine.mjs";

      stRaw.textContent = formatBytes(rawBytes);
      stGzip.textContent = gzBytes != null ? formatBytes(gzBytes) : "n/a";
      stLangs.textContent = String(compiled.languages.length);
      stTime.textContent = `${compileMs.toFixed(0)} ms`;

      const langIds = compiled.languages.map((l) => l.id).join(", ");
      langsSummaryEl.textContent = `${compiled.languages.length} languages: ${langIds}`;
      irMetaEl.textContent =
        `IR stats: ${compiled.scopes.length} scopes · ${compiled.contexts.length} contexts · ` +
        `${compiled.regexes.length} regexes · ${compiled.symbolRules?.length ?? 0} symbol rules`;

      const previewLimit = 3600;
      if (finalCode.length > previewLimit) {
        previewCodeEl.textContent = finalCode.slice(0, previewLimit) + "\n\n// ... truncated for preview ...";
        previewNoteEl.textContent = `Showing first ${previewLimit.toLocaleString()} of ${finalCode.length.toLocaleString()} chars`;
      } else {
        previewCodeEl.textContent = finalCode;
        previewNoteEl.textContent = `${finalCode.length.toLocaleString()} chars`;
      }

      dlCodeBtn.disabled = false;
      dlCodeBtn.textContent = format === "json" ? "Download .json" : "Download .mjs";
      filenameTagEl.textContent = lastFilename;
      dlDtsBtn.hidden = !lastOutputDts;
      statusEl.textContent = `Built in ${compileMs.toFixed(0)}ms`;
      updateCliCommand();
    } catch (err) {
      errorEl.hidden = false;
      errorEl.textContent = err instanceof Error ? err.message : String(err);
      statusEl.textContent = "Build failed";
    } finally {
      buildBtn.disabled = false;
    }
  }

  container.addEventListener("click", (e) => {
    const quick = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-quick]");
    if (!quick) return;
    const mode = quick.dataset.quick;
    selectedIds.clear();
    if (mode === "minimal") {
      selectWithDeps("JavaScript");
      selectWithDeps("Go");
      selectWithDeps("JSON");
    } else if (mode === "web") {
      selectWithDeps("HTML");
      selectWithDeps("CSS");
      selectWithDeps("JavaScript");
      selectWithDeps("JSON");
    } else if (mode === "all") {
      for (const p of PACKAGES) selectedIds.add(p.id);
    }
    renderPackages();
    scheduleBuild();
  });

  for (const radio of container.querySelectorAll<HTMLInputElement>('input[name="aot-format"]')) {
    radio.addEventListener("change", () => {
      if (!radio.checked) return;
      format = radio.value as OutputFormat;
      dtsRowEl.style.opacity = format === "json" ? "0.45" : "1";
      optDtsEl.disabled = format === "json";
      scheduleBuild();
    });
  }

  featHlEl.addEventListener("change", () => {
    featHighlight = featHlEl.checked;
    scheduleBuild();
  });
  featIdxEl.addEventListener("change", () => {
    featIndex = featIdxEl.checked;
    scheduleBuild();
  });
  optStripEl.addEventListener("change", () => {
    stripNames = optStripEl.checked;
    scheduleBuild();
  });
  optFlattenEl.addEventListener("change", () => {
    flattenIncludes = optFlattenEl.checked;
    scheduleBuild();
  });
  optDtsEl.addEventListener("change", () => {
    emitDts = optDtsEl.checked;
    scheduleBuild();
  });

  fileInput.addEventListener("change", () => {
    void addUploadedFiles(fileInput.files);
    fileInput.value = "";
  });

  dropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropzone.classList.add("drag-over");
  });
  dropzone.addEventListener("dragleave", () => {
    dropzone.classList.remove("drag-over");
  });
  dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropzone.classList.remove("drag-over");
    void addUploadedFiles(e.dataTransfer?.files ?? null);
  });

  buildBtn.addEventListener("click", () => {
    void runBuild();
  });

  dlCodeBtn.addEventListener("click", () => {
    if (!lastOutputCode) return;
    downloadFile(
      lastFilename,
      lastOutputCode,
      format === "json" ? "application/json;charset=utf-8" : "text/javascript;charset=utf-8",
    );
  });

  dlDtsBtn.addEventListener("click", () => {
    if (!lastOutputDts) return;
    const dtsName = lastFilename.replace(/\.mjs$/, ".d.ts");
    downloadFile(dtsName, lastOutputDts, "text/typescript;charset=utf-8");
  });

  renderPackages();
  updateCliCommand();
  void runBuild();

  return {
    destroy() {
      // Nothing persistent to clean up
    },
  };
}
