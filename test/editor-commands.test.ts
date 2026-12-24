import { describe, expect, it } from "vitest";
import { editorCommand, searchEditor, symbolKindLabel } from "../site/editor-commands.ts";
import { createProjectIndex } from "../src/index.ts";

const modifiers = { code: "", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };

describe("editor commands", () => {
  it.each([true, false])("maps Sublime and VS Code symbol shortcuts (mac = %s)", (mac) => {
    const primary = { ...modifiers, metaKey: mac, ctrlKey: !mac };
    expect(editorCommand({ ...primary, key: "r" }, mac)).toBe("local");
    expect(editorCommand({ ...primary, key: "R", shiftKey: true }, mac)).toBe("global");
    expect(editorCommand({ ...primary, key: "O", shiftKey: true }, mac)).toBe("local");
    expect(editorCommand({ ...primary, key: "t" }, mac)).toBe("global");
    expect(editorCommand({ ...primary, key: "p" }, mac)).toBe("files");
    expect(editorCommand({ ...modifiers, key: "r" }, mac)).toBeUndefined();
  });

  it.each([true, false])("maps format and save to the same command (mac = %s)", (mac) => {
    const primary = { ...modifiers, metaKey: mac, ctrlKey: !mac, key: "s" };
    expect(editorCommand(primary, mac)).toBe("format");
    expect(editorCommand({ ...primary, shiftKey: true }, mac)).toBeUndefined();
    const format = { ...modifiers, shiftKey: true, altKey: true, key: mac ? "Ï" : "F", code: "KeyF" };
    expect(editorCommand(format, mac)).toBe("format");
    expect(editorCommand({ ...format, altKey: false }, mac)).toBeUndefined();
  });

  it("leaves Shift+Command+F to the macOS browser", () => {
    expect(editorCommand({ ...modifiers, shiftKey: true, metaKey: true, key: "F", code: "KeyF" }, true)).toBeUndefined();
  });

  it("recognizes the scope bindings even when Option changes the typed character", () => {
    const ctrlShiftP = { ...modifiers, ctrlKey: true, shiftKey: true, key: "P" };
    expect(editorCommand({ ...modifiers, metaKey: true, altKey: true, key: "π", code: "KeyP" }, true)).toBe("inspect");
    expect(editorCommand(ctrlShiftP, true)).toBe("inspect");
    expect(editorCommand(ctrlShiftP, false)).toBeUndefined();
    expect(editorCommand({ ...ctrlShiftP, altKey: true }, false)).toBe("inspect");
  });

  it("shortens preference names while preserving semantic symbol kinds", () => {
    expect(symbolKindLabel("Symbol List")).toBe("symbol");
    expect(symbolKindLabel("Symbol List - Methods")).toBe("symbol");
    expect(symbolKindLabel("function")).toBe("function");
  });

  it("keeps duplicate names distinct and follows edits and closed tabs", () => {
    const project = createProjectIndex();
    const a = { name: "web.ts", symbols: project.add("web.ts", "function parseInput() {}") };
    const b = { name: "main.go", symbols: project.add("main.go", "package main\nfunc parseInput() {}") };
    const files = [a, b];
    expect(searchEditor(files, a, "local", "pI").map((t) => t.file)).toEqual([a]);
    expect(searchEditor(files, a, "global", "pI").map((t) => t.symbol?.line)).toEqual([1, 2]);
    a.symbols = project.edit(a.name, { from: 0, to: 1, lines: ["function render() {}"] });
    expect(searchEditor(files, a, "global", "pI").map((t) => t.file)).toEqual([b]);
    b.name = "lib.go";
    expect(searchEditor(files, a, "files", "lib")[0]?.file).toBe(b);
    files.pop();
    expect(searchEditor(files, a, "global", "pI")).toEqual([]);
  });
});
