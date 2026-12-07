import type { LanguageQuery, SyntaxEngine } from "../runtime/bundle.ts";
import { compileTheme, type CompiledTheme, type ThemeInput, type ThemeStyle } from "../theme/index.ts";
import { mariana } from "../theme/mariana.ts";

export interface ThemedToken {
  readonly content: string;
  readonly start: number;
  readonly end: number;
  readonly scopes: readonly string[];
  readonly color?: string;
  readonly background?: string;
  readonly fontStyle?: string;
  readonly className?: string;
}

export interface HighlightOptions {
  // Language id, name, scope, file extension (e.g. "ts", "go", "json"), or LanguageQuery.
  readonly lang: string | LanguageQuery;
  // Color scheme, compiled theme, or shorthand `selector -> class / #color` map. Defaults to `mariana`.
  readonly theme?: ThemeInput;
  // Custom SyntaxEngine instance (defaults to the prebuilt core engine in high-level wrappers).
  readonly engine?: SyntaxEngine;
}

export interface CodeToHtmlOptions extends HighlightOptions {
  // Optional CSS class on the outer `<pre>` element (default: "sublime-syntax").
  readonly preClass?: string;
  // Optional CSS class on each line `<span class="...">` (default: "line").
  readonly lineClass?: string;
  // Whether to wrap output in `<pre><code>...</code></pre>` (default: true).
  readonly wrap?: boolean;
  // Whether to emit inline `style="..."` attributes (default: true when color/fontStyle are present).
  readonly inlineStyle?: boolean;
}

let cachedDefaultTheme: CompiledTheme | null = null;
function getDefaultTheme(): CompiledTheme {
  if (cachedDefaultTheme == null) {
    cachedDefaultTheme = compileTheme(mariana);
  }
  return cachedDefaultTheme;
}

function resolveTheme(theme?: ThemeInput): CompiledTheme {
  return theme != null ? compileTheme(theme) : getDefaultTheme();
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function parseHexRgb(hex: string): [number, number, number] | null {
  const h = hex.trim();
  if (!h.startsWith("#")) return null;
  if (h.length == 4) {
    const r = parseInt(h[1] + h[1], 16);
    const g = parseInt(h[2] + h[2], 16);
    const b = parseInt(h[3] + h[3], 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
    return [r, g, b];
  }
  if (h.length == 7 || h.length == 9) {
    const r = parseInt(h.slice(1, 3), 16);
    const g = parseInt(h.slice(3, 5), 16);
    const b = parseInt(h.slice(5, 7), 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
    return [r, g, b];
  }
  return null;
}

function styleToCss(style: ThemeStyle): string {
  const parts: string[] = [];
  if (style.color) parts.push(`color:${style.color}`);
  if (style.background) parts.push(`background-color:${style.background}`);
  if (style.fontStyle) {
    const fs = style.fontStyle;
    if (fs.includes("italic")) parts.push("font-style:italic");
    if (fs.includes("bold")) parts.push("font-weight:bold");
    if (fs.includes("underline")) parts.push("text-decoration:underline");
  }
  return parts.join(";");
}

function styleToAnsiOpen(style: ThemeStyle): string {
  const codes: string[] = [];
  if (style.fontStyle) {
    if (style.fontStyle.includes("bold")) codes.push("1");
    if (style.fontStyle.includes("italic")) codes.push("3");
    if (style.fontStyle.includes("underline")) codes.push("4");
  }
  if (style.color) {
    const rgb = parseHexRgb(style.color);
    if (rgb != null) codes.push(`38;2;${rgb[0]};${rgb[1]};${rgb[2]}`);
  }
  if (style.background) {
    const rgb = parseHexRgb(style.background);
    if (rgb != null) codes.push(`48;2;${rgb[0]};${rgb[1]};${rgb[2]}`);
  }
  return codes.length > 0 ? `\x1b[${codes.join(";")}m` : "";
}

// Tokenize `code` with resolved theme styles on every token.
export function renderCodeToTokens(
  engine: SyntaxEngine,
  code: string,
  options: HighlightOptions,
): ThemedToken[][] {
  const theme = resolveTheme(options.theme);
  const rawLines = code.split("\n");
  const tokenLines = engine.tokenizeDocument(options.lang, code);
  const scopeTable = engine.scopes;

  const result: ThemedToken[][] = new Array(rawLines.length);
  for (let i = 0; i < rawLines.length; i++) {
    const lineText = rawLines[i];
    const lineTokens = tokenLines[i] ?? [];
    const out: ThemedToken[] = [];

    for (let j = 0; j < lineTokens.length; j++) {
      const tok = lineTokens[j];
      const clampedStart = Math.min(tok.start, lineText.length);
      const clampedEnd = Math.min(tok.end, lineText.length);
      if (clampedEnd <= clampedStart) continue;

      const content = lineText.slice(clampedStart, clampedEnd);
      const scopes = tok.scopes.map((id) => scopeTable[id]);
      const style = theme.resolve(scopes);

      out.push({
        content,
        start: clampedStart,
        end: clampedEnd,
        scopes,
        color: style?.color,
        background: style?.background,
        fontStyle: style?.fontStyle,
        className: style?.className,
      });
    }
    result[i] = out;
  }

  return result;
}

// Render highlighted HTML (Shiki-compatible `<pre><code>` structure, supporting both
// inline Mariana styles and custom `selector -> className` themes).
export function renderCodeToHtml(
  engine: SyntaxEngine,
  code: string,
  options: CodeToHtmlOptions,
): string {
  const theme = resolveTheme(options.theme);
  const lines = renderCodeToTokens(engine, code, options);
  const preClass = options.preClass ?? "sublime-syntax";
  const lineClass = options.lineClass ?? "line";
  const wrap = options.wrap ?? true;
  const inlineStyle = options.inlineStyle ?? true;

  const htmlLines: string[] = new Array(lines.length);
  for (let i = 0; i < lines.length; i++) {
    const toks = lines[i];
    let buf = "";
    for (let j = 0; j < toks.length; j++) {
      const tok = toks[j];
      const escaped = escapeHtml(tok.content);
      const attrs: string[] = [];
      if (tok.className) {
        attrs.push(`class="${escapeHtml(tok.className)}"`);
      }
      if (inlineStyle) {
        const css = styleToCss(tok);
        if (css) attrs.push(`style="${css}"`);
      }
      buf += attrs.length > 0 ? `<span ${attrs.join(" ")}>${escaped}</span>` : escaped;
    }
    htmlLines[i] = lineClass ? `<span class="${escapeHtml(lineClass)}">${buf}</span>` : buf;
  }

  const inner = htmlLines.join("\n");
  if (!wrap) return inner;

  const preAttrs: string[] = [];
  if (preClass) preAttrs.push(`class="${escapeHtml(preClass)}"`);
  if (inlineStyle && (theme.background || theme.foreground)) {
    const preCss: string[] = [];
    if (theme.background) preCss.push(`background-color:${theme.background}`);
    if (theme.foreground) preCss.push(`color:${theme.foreground}`);
    preAttrs.push(`style="${preCss.join(";")}"`);
  }
  const attrStr = preAttrs.length > 0 ? ` ${preAttrs.join(" ")}` : "";
  return `<pre${attrStr}><code>${inner}</code></pre>`;
}

// Render 24-bit TrueColor ANSI escape codes for terminal output.
export function renderCodeToAnsi(
  engine: SyntaxEngine,
  code: string,
  options: HighlightOptions,
): string {
  const theme = resolveTheme(options.theme);
  const lines = renderCodeToTokens(engine, code, options);
  const defaultFgRgb = theme.foreground ? parseHexRgb(theme.foreground) : null;
  const defaultOpen =
    defaultFgRgb != null ? `\x1b[38;2;${defaultFgRgb[0]};${defaultFgRgb[1]};${defaultFgRgb[2]}m` : "";

  const outLines: string[] = new Array(lines.length);
  for (let i = 0; i < lines.length; i++) {
    const toks = lines[i];
    let buf = "";
    for (let j = 0; j < toks.length; j++) {
      const tok = toks[j];
      const open = styleToAnsiOpen(tok) || defaultOpen;
      buf += open ? `${open}${tok.content}\x1b[0m` : tok.content;
    }
    outLines[i] = buf;
  }
  return outLines.join("\n");
}
