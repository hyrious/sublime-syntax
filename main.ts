import { mountShowcase } from "./site/showcase.ts";

type TabId = "editor" | "showcase" | "playground" | "aot";

const navEl = document.getElementById("site-nav")!;
const viewShowcase = document.getElementById("view-showcase")!;
const viewEditor = document.getElementById("view-editor")!;
const viewPlayground = document.getElementById("view-playground")!;
const viewAot = document.getElementById("view-aot")!;

let activeThemeId = "mariana";
let editor: ReturnType<typeof import("./site/editor.ts").mountEditor> | undefined;
let playgroundLoaded = false;
let playgroundHandle: { setTheme(id: string): void; destroy(): void } | null = null;
let aotLoaded = false;

const showcaseHandle = mountShowcase(viewShowcase, {
  onThemeChange: (themeId) => {
    activeThemeId = themeId;
    playgroundHandle?.setTheme(themeId);
  },
});

function parseHashTab(): TabId {
  const raw = window.location.hash.replace(/^#\/?/, "").trim().toLowerCase();
  if (raw === "editor") return "editor";
  if (raw === "playground") return "playground";
  if (raw === "aot" || raw === "build") return "aot";
  return "showcase";
}

async function showEditor(): Promise<void> {
  if (!editor) {
    const loading = document.createElement("div");
    loading.className = "view-loading";
    loading.textContent = "Loading editor...";
    viewEditor.replaceChildren(loading);
    try {
      const { mountEditor } = await import("./site/editor.ts");
      editor ??= mountEditor(viewEditor);
    } catch (err) {
      loading.classList.add("error");
      loading.textContent = `Failed to load Editor: ${err instanceof Error ? err.message : String(err)}`;
      viewEditor.replaceChildren(loading);
      return;
    }
  }
  if (!viewEditor.hidden) editor.show(activeThemeId);
}

async function ensurePlayground(): Promise<void> {
  if (playgroundLoaded) return;
  playgroundLoaded = true;
  viewPlayground.innerHTML = `<div class="view-loading">Loading grammar editor...</div>`;
  try {
    const mod = await import("./site/playground.ts");
    playgroundHandle = mod.mountPlayground(viewPlayground, activeThemeId, (themeId) => {
      activeThemeId = themeId;
      showcaseHandle.setTheme(themeId);
    });
  } catch (err) {
    playgroundLoaded = false;
    viewPlayground.innerHTML = `<div class="view-loading error">Failed to load Playground: ${
      err instanceof Error ? err.message : String(err)
    }</div>`;
  }
}

async function ensureAot(): Promise<void> {
  if (aotLoaded) return;
  aotLoaded = true;
  viewAot.innerHTML = `<div class="view-loading">Loading grammar sources and compiler...</div>`;
  try {
    const mod = await import("./site/aot-builder.ts");
    mod.mountAotBuilder(viewAot);
  } catch (err) {
    aotLoaded = false;
    viewAot.innerHTML = `<div class="view-loading error">Failed to load AOT Builder: ${
      err instanceof Error ? err.message : String(err)
    }</div>`;
  }
}

function switchTab(tab: TabId, updateHash: boolean): void {
  if (updateHash) {
    const nextHash = tab === "showcase" ? "#showcase" : `#${tab}`;
    if (window.location.hash !== nextHash) {
      window.history.pushState(null, "", nextHash);
    }
  }

  document.body.dataset.tab = tab;
  viewShowcase.hidden = tab !== "showcase";
  if (tab !== "editor" && !viewEditor.hidden) editor?.hide();
  viewEditor.hidden = tab !== "editor";
  viewPlayground.hidden = tab !== "playground";
  viewAot.hidden = tab !== "aot";

  for (const btn of navEl.querySelectorAll<HTMLButtonElement>("button[data-tab]")) {
    const isActive = btn.dataset.tab === tab;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-current", isActive ? "page" : "false");
  }

  if (tab === "editor") {
    void showEditor();
  } else if (tab === "playground") {
    void ensurePlayground();
  } else if (tab === "aot") {
    void ensureAot();
  }
}

navEl.addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-tab]");
  if (!btn) return;
  switchTab(btn.dataset.tab as TabId, true);
});

window.addEventListener("hashchange", () => {
  switchTab(parseHashTab(), false);
});

switchTab(parseHashTab(), false);
