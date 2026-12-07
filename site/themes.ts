import { extendTheme, mariana, type ColorScheme } from "../src/core.ts";

export interface SiteThemeEntry {
  readonly id: string;
  readonly label: string;
  readonly isLight?: boolean;
  readonly scheme: ColorScheme;
}

const monokaiPro: ColorScheme = {
  name: "Monokai Pro",
  background: "#2d2a2e",
  foreground: "#fcfcfa",
  rules: [
    { selector: "comment, punctuation.definition.comment", color: "#727072", fontStyle: "italic" },
    { selector: "string, punctuation.definition.string", color: "#ffd866" },
    { selector: "constant.numeric, constant.language, constant.character", color: "#ab9df2" },
    { selector: "constant.character.escape", color: "#ab9df2" },
    { selector: "keyword, storage.type, storage.modifier, keyword.operator", color: "#ff6188" },
    { selector: "entity.name.function, support.function, variable.function", color: "#a9dc76" },
    { selector: "entity.name.class, entity.name.struct, entity.name.type, entity.name.interface, support.type, support.class", color: "#78dce8", fontStyle: "italic" },
    { selector: "variable.parameter", color: "#fc9867", fontStyle: "italic" },
    { selector: "entity.name.tag", color: "#ff6188" },
    { selector: "entity.other.attribute-name", color: "#78dce8", fontStyle: "italic" },
    { selector: "meta.mapping.key string, support.type.property-name", color: "#78dce8" },
    { selector: "punctuation", color: "#939293" },
    { selector: "invalid", color: "#fcfcfa", background: "#ff6188" },
  ],
};

const githubDark: ColorScheme = {
  name: "GitHub Dark",
  background: "#0d1117",
  foreground: "#e6edf3",
  rules: [
    { selector: "comment, punctuation.definition.comment", color: "#8b949e", fontStyle: "italic" },
    { selector: "string, punctuation.definition.string", color: "#a5d6ff" },
    { selector: "constant.numeric, constant.language, constant.character, support.constant", color: "#79c0ff" },
    { selector: "keyword, storage.type, storage.modifier", color: "#ff7b72" },
    { selector: "keyword.operator", color: "#ff7b72" },
    { selector: "entity.name.function, support.function, variable.function", color: "#d2a8ff" },
    { selector: "entity.name.class, entity.name.struct, entity.name.type, entity.name.interface, support.type, support.class", color: "#ffa657" },
    { selector: "variable.parameter", color: "#ffa657" },
    { selector: "entity.name.tag", color: "#7ee787" },
    { selector: "entity.other.attribute-name, support.type.property-name", color: "#79c0ff" },
    { selector: "meta.mapping.key string", color: "#7ee787" },
    { selector: "punctuation", color: "#8b949e" },
    { selector: "invalid", color: "#f85149" },
  ],
};

const oneLight: ColorScheme = {
  name: "One Light",
  background: "#fafafa",
  foreground: "#383a42",
  rules: [
    { selector: "comment, punctuation.definition.comment", color: "#a0a1a7", fontStyle: "italic" },
    { selector: "string, punctuation.definition.string", color: "#50a14f" },
    { selector: "constant.numeric, constant.language, constant.character", color: "#986801" },
    { selector: "constant.character.escape", color: "#0184bc" },
    { selector: "keyword, storage.type, storage.modifier", color: "#a626a4" },
    { selector: "keyword.operator", color: "#0184bc" },
    { selector: "entity.name.function, support.function, variable.function", color: "#4078f2" },
    { selector: "entity.name.class, entity.name.struct, entity.name.type, entity.name.interface, support.type, support.class", color: "#c18401" },
    { selector: "variable.parameter", color: "#e45649" },
    { selector: "entity.name.tag", color: "#e45649" },
    { selector: "entity.other.attribute-name", color: "#986801" },
    { selector: "meta.mapping.key string, support.type.property-name", color: "#e45649" },
    { selector: "punctuation", color: "#696c77" },
    { selector: "invalid", color: "#ffffff", background: "#e45649" },
  ],
};

// Demonstrate extendTheme(mariana, ...) as well
const marianaSoft = extendTheme(mariana, {
  comment: { color: "#8d99a6", fontStyle: "italic" },
});

export const SITE_THEMES: readonly SiteThemeEntry[] = [
  { id: "mariana", label: "Mariana", scheme: marianaSoft },
  { id: "monokai", label: "Monokai Pro", scheme: monokaiPro },
  { id: "github-dark", label: "GitHub Dark", scheme: githubDark },
  { id: "one-light", label: "One Light", isLight: true, scheme: oneLight },
];

export function getSiteTheme(id: string): SiteThemeEntry {
  return SITE_THEMES.find((t) => t.id === id) ?? SITE_THEMES[0]!;
}
