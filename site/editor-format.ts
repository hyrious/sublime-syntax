import { diff } from "@codemirror/merge";
import { isolateHistory } from "@codemirror/commands";
import type { EditorState } from "@codemirror/state";

export function formatFilename(lang: string) {
  switch (lang) {
    case "javascript": return "input.js";
    case "typescript": return "input.ts";
    case "jsx": return "input.jsx";
    case "tsx": return "input.tsx";
  }
}

export function formatTransaction(state: EditorState, output: string) {
  const input = state.doc.toString();
  if (input === output) return;
  // Let CodeMirror map the current selections through the edits.
  return state.update({
    changes: diff(input, output, { timeout: 100 }).map(({ fromA, toA, fromB, toB }) => ({
      from: fromA, to: toA, insert: output.slice(fromB, toB),
    })),
    annotations: isolateHistory.of("full"),
    userEvent: "format",
  });
}

interface Result {
  id: number;
  output: string;
  error: string;
}

let worker: Worker | undefined;
let ready = false;
let nextId = 0;
const pending = new Map<number, {
  send(): void;
  resolve(output: string): void;
  reject(error: Error): void;
}>();

export function formatSource(filename: string, input: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!worker) {
      worker = new Worker(import.meta.env.BASE_URL + "format-worker.js", { type: "module" });
      worker.onmessage = ({ data }: MessageEvent<Result | "ready">) => {
        if (data === "ready") {
          ready = true;
          for (const request of pending.values()) request.send();
          return;
        }
        const request = pending.get(data.id);
        pending.delete(data.id);
        if (data.error) request?.reject(new Error(data.error));
        else request?.resolve(data.output);
      };
      worker.onerror = () => {
        worker?.terminate();
        worker = undefined;
        ready = false;
        for (const request of pending.values()) request.reject(new Error("Could not load formatter"));
        pending.clear();
      };
    }
    const id = ++nextId;
    const send = () => worker!.postMessage({ id, filename, input, tabSize: 2 });
    pending.set(id, { send, resolve, reject });
    if (ready) send();
  });
}
