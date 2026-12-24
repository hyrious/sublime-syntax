import type { EditorInspectInfo } from "./cm-sublime.ts";

export function renderInspect(inspector: HTMLElement, info: EditorInspectInfo | null): void {
  inspector.replaceChildren();
  if (!info) {
    inspector.textContent = "No token information";
    return;
  }

  const addSection = (label: string, content: HTMLElement): void => {
    const section = document.createElement("div");
    section.className = "sc-inspect-section";
    const title = document.createElement("strong");
    title.textContent = label;
    section.append(title, content);
    inspector.appendChild(section);
  };

  // 1. Token (or ^$ / $ boundary marker)
  const tokenEl = document.createElement("div");
  tokenEl.className = "sc-inspect-token";
  if (info.boundary) {
    const badge = document.createElement("span");
    badge.className = "sc-inspect-boundary";
    badge.textContent = info.boundary;
    tokenEl.appendChild(badge);
  } else if (info.token) {
    const code = document.createElement("code");
    code.textContent = info.token.text;
    tokenEl.appendChild(code);
  }
  addSection("Token", tokenEl);

  // 2. Scopes (with scopes matched by the winning selector highlighted)
  const matchedIndices = new Set(info.themeMatch?.matchedIndices ?? []);
  const scopesEl = document.createElement("ul");
  scopesEl.className = "sc-inspect-scopes";
  if (info.scopes.length === 0) {
    const li = document.createElement("li");
    li.className = "sc-inspect-muted";
    li.textContent = "(none)";
    scopesEl.appendChild(li);
  } else {
    for (let i = 0; i < info.scopes.length; i++) {
      const li = document.createElement("li");
      li.textContent = info.scopes[i]!;
      if (matchedIndices.has(i)) li.className = "is-matched";
      scopesEl.appendChild(li);
    }
  }
  addSection("Scopes", scopesEl);

  // 3. Style summary with color swatches
  const style = info.themeMatch?.style ?? null;
  const styleEl = document.createElement("div");
  styleEl.className = "sc-inspect-style";

  const addColorChip = (color: string, label?: string): void => {
    const chip = document.createElement("span");
    chip.className = "sc-style-chip";
    const swatch = document.createElement("span");
    swatch.className = "sc-swatch";
    swatch.style.backgroundColor = color;
    const text = document.createElement("span");
    text.textContent = label ? `${label} ${color}` : color;
    chip.append(swatch, text);
    styleEl.appendChild(chip);
  };

  const fg = style?.color ?? info.themeForeground;
  if (fg) {
    addColorChip(fg, style?.color ? undefined : "default");
  }
  if (style?.background) {
    addColorChip(style.background, "bg");
  }
  if (style?.fontStyle) {
    for (const flag of style.fontStyle.split(/\s+/).filter(Boolean)) {
      const tag = document.createElement("span");
      tag.className = "sc-style-chip";
      tag.textContent = flag;
      if (flag === "italic") tag.style.fontStyle = "italic";
      if (flag === "bold") tag.style.fontWeight = "600";
      if (flag === "underline") tag.style.textDecoration = "underline";
      styleEl.appendChild(tag);
    }
  }
  if (styleEl.childElementCount === 0) {
    const fallback = document.createElement("span");
    fallback.className = "sc-inspect-muted";
    fallback.textContent = "(theme default)";
    styleEl.appendChild(fallback);
  }
  addSection("Style", styleEl);
}
