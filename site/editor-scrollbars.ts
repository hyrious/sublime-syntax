import { ViewPlugin } from "@codemirror/view";

export function thumbGeometry(visible: number, total: number, offset: number, track: number) {
  const range = total - visible;
  if (visible <= 0 || range <= 0 || track <= 24) return null;
  const size = Math.max(24, track * visible / total);
  const scale = (track - size) / range;
  return { size, scale, position: Math.max(0, Math.min(offset, range)) * scale };
}

function createTrack(host: HTMLElement, viewport: HTMLElement, vertical: boolean) {
  const track = document.createElement("div");
  track.className = vertical ? "ed-scroll-y" : "ed-scroll-x";
  track.hidden = true;
  track.setAttribute("aria-hidden", "true");
  const thumb = document.createElement("div");
  track.append(thumb);
  host.append(track);
  let geometry: ReturnType<typeof thumbGeometry> = null;
  let grip = 0;

  function drag(event: PointerEvent) {
    if (!geometry || !track.hasPointerCapture(event.pointerId)) return;
    const rect = track.getBoundingClientRect();
    const pointer = vertical ? event.clientY - rect.top : event.clientX - rect.left;
    viewport[vertical ? "scrollTop" : "scrollLeft"] = (pointer - grip * geometry.size) / geometry.scale;
  }

  track.onpointerdown = (event) => {
    if (event.button !== 0 || !geometry || !event.isPrimary) return;
    event.preventDefault();
    track.setPointerCapture(event.pointerId);
    track.classList.add("dragging");
    const rect = thumb.getBoundingClientRect();
    const offset = vertical ? event.clientY - rect.top : event.clientX - rect.left;
    grip = event.target === thumb ? offset / geometry.size : 0.5;
    drag(event);
  };
  track.onpointermove = drag;
  track.onlostpointercapture = () => track.classList.remove("dragging");
  track.onwheel = (event) => {
    if (event.ctrlKey) return;
    const line = event.deltaMode === 1 ? parseFloat(getComputedStyle(viewport).lineHeight) : 1;
    const horizontal = event.shiftKey && !event.deltaX;
    viewport.scrollBy({
      left: (horizontal ? event.deltaY : event.deltaX) * (event.deltaMode === 2 ? viewport.clientWidth : line),
      top: horizontal ? 0 : event.deltaY * (event.deltaMode === 2 ? viewport.clientHeight : line),
    });
    event.preventDefault();
  };

  return {
    track,
    paint(next: typeof geometry, length: number) {
      geometry = next;
      track.hidden = !next;
      if (!next) return;
      const dimension = vertical ? "height" : "width";
      track.style[dimension] = `${length}px`;
      thumb.style[dimension] = `${next.size}px`;
      thumb.style.transform = `translate${vertical ? "Y" : "X"}(${next.position}px)`;
    },
  };
}

export const editorScrollbars = ViewPlugin.define((view) => {
  const viewport = view.scrollDOM;
  const x = createTrack(view.dom, viewport, false);
  const y = createTrack(view.dom, viewport, true);
  function read() {
    const { clientWidth: w, clientHeight: h, scrollWidth, scrollHeight, scrollLeft, scrollTop } = viewport;
    // Leave two pixels on each end and reserve the shared corner.
    const width = w - 4 - (scrollHeight > h ? 10 : 0);
    const height = h - 4 - (scrollWidth > w ? 10 : 0);
    return {
      width, height,
      horizontal: thumbGeometry(w, scrollWidth, scrollLeft, width),
      vertical: thumbGeometry(h, scrollHeight, scrollTop, height),
    };
  }
  const measure = {
    key: viewport,
    read,
    write(layout: ReturnType<typeof read>) {
      x.paint(layout.horizontal, layout.width);
      y.paint(layout.vertical, layout.height);
    },
  };
  const schedule = () => view.requestMeasure(measure);
  viewport.addEventListener("scroll", schedule, { passive: true });
  schedule();
  return {
    update(update) {
      if (update.geometryChanged || update.viewportChanged) schedule();
    },
    destroy() {
      viewport.removeEventListener("scroll", schedule);
      x.track.remove();
      y.track.remove();
    },
  };
});
