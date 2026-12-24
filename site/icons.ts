// Lucide via @iconify-json/lucide 1.2.169. See public/lucide-license.txt.
const paths = {
  "command": "M15 6v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3",
  "option": "M14 3h7M3 3h5.28a1 1 0 0 1 .948.684l5.544 16.632a1 1 0 0 0 .949.684H21",
  "arrow-big-up": "M9 19a1 1 0 0 0 1 1h4a1 1 0 0 0 1-1v-6a1 1 0 0 1 1-1h3.293a.707.707 0 0 0 .5-1.207l-7.086-7.086a1 1 0 0 0-1.414 0l-7.086 7.086a.707.707 0 0 0 .5 1.207H8a1 1 0 0 1 1 1z",
  "arrow-up": "m5 12l7-7l7 7m-7 7V5",
  "arrow-down": "M12 5v14m7-7l-7 7l-7-7",
  "arrow-right": "M5 12h14m-7-7l7 7l-7 7",
  "corner-down-left": "M20 4v7a4 4 0 0 1-4 4H4M9 10l-5 5l5 5",
  "x": "M18 6L6 18M6 6l12 12",
  "plus": "M5 12h14m-7-7v14",
};

export function icon(name: keyof typeof paths): string {
  return `<svg class="ui-icon" aria-hidden="true" focusable="false" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="${paths[name]}"/>
  </svg>`;
}
