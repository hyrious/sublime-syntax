// Move past one code point, or past the end of the string to terminate a search.
export function advanceCodePoint(text: string, offset: number): number {
  const cp = text.codePointAt(offset);
  return offset + (cp != null && cp > 0xffff ? 2 : 1);
}
