import { parseSelector } from "../selector/index.ts";
import type { SymbolRule, SymbolTransformation } from "./index.ts";

function unescapeXml(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

// Parse Sublime/TextMate `symbolTransformation` syntax: `s/pattern/replacement/flags; ...`.
export function parseSymbolTransformations(raw: string): SymbolTransformation[] {
  const result: SymbolTransformation[] = [];
  let i = 0;
  const len = raw.length;

  while (i < len) {
    while (
      i < len &&
      (raw[i] == " " || raw[i] == "\t" || raw[i] == "\n" || raw[i] == "\r" || raw[i] == ";")
    ) {
      i++;
    }
    if (i >= len) break;

    if (raw[i] != "s" || i + 1 >= len) {
      while (i < len && raw[i] != ";" && raw[i] != "\n") i++;
      continue;
    }

    const delim = raw[i + 1];
    i += 2;

    const readPart = (): string => {
      let buf = "";
      while (i < len) {
        if (raw[i] == "\\" && i + 1 < len && raw[i + 1] == delim) {
          buf += delim;
          i += 2;
          continue;
        }
        if (raw[i] == delim) {
          i++;
          break;
        }
        buf += raw[i++];
      }
      return buf;
    };

    const patternStr = readPart();
    const replacementStr = readPart();

    let flags = "";
    while (i < len && /[gimsuy]/.test(raw[i])) {
      flags += raw[i++];
    }

    if (patternStr.length > 0) {
      const jsReplacement = replacementStr.replace(/\\([1-9])/g, "$$$1");
      result.push({
        pattern: new RegExp(patternStr, flags),
        replacement: jsReplacement,
      });
    }
  }

  return result;
}

// Lightweight parser for Sublime Text `.tmPreferences` XML plists.
export function parseTmPreferences(xml: string, kind?: string): SymbolRule | null {
  const getStringKey = (key: string): string | undefined => {
    const re = new RegExp(`<key>${key}<\\/key>\\s*<string>([\\s\\S]*?)<\\/string>`);
    const m = re.exec(xml);
    return m != null ? unescapeXml(m[1]).trim() : undefined;
  };

  const getBoolKey = (key: string): boolean => {
    const re = new RegExp(
      `<key>${key}<\\/key>\\s*(?:<integer>(\\d+)<\\/integer>|<string>(\\d+)<\\/string>|<(true|false)\\s*\\/>)`,
    );
    const m = re.exec(xml);
    if (m == null) return false;
    if (m[1] != null) return Number(m[1]) != 0;
    if (m[2] != null) return Number(m[2]) != 0;
    return m[3] == "true";
  };

  const scope = getStringKey("scope");
  if (!scope) return null;

  const showInSymbolList = getBoolKey("showInSymbolList");
  const showInIndexedSymbolList = getBoolKey("showInIndexedSymbolList");
  if (!showInSymbolList && !showInIndexedSymbolList) {
    return null;
  }

  const transformRaw =
    getStringKey("symbolIndexTransformation") ?? getStringKey("symbolTransformation");
  const parsedTransforms = transformRaw ? parseSymbolTransformations(transformRaw) : undefined;
  const transformations =
    parsedTransforms != null && parsedTransforms.length > 0 ? parsedTransforms : undefined;

  return {
    selector: parseSelector(scope),
    kind,
    transformations,
  };
}
