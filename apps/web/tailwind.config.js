import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

function studioColor(cssVar) {
  return ({ opacityValue }) => {
    if (opacityValue === undefined) {
      return `var(${cssVar})`;
    }
    return `color-mix(in srgb, var(${cssVar}) calc(${opacityValue} * 100%), transparent)`;
  };
}

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: [
    join(__dirname, "index.html").replaceAll("\\", "/"),
    join(__dirname, "src/**/*.{js,ts,jsx,tsx}").replaceAll("\\", "/"),
  ],
  theme: {
    extend: {
      colors: {
        studio: {
          frame: studioColor("--studio-bg-frame"),
          "native-canvas": studioColor("--studio-bg-native-canvas"),
          canvas: studioColor("--studio-bg-canvas"),
          surface: studioColor("--studio-bg-surface"),
          raised: studioColor("--studio-bg-surface-raised"),
          control: studioColor("--studio-bg-control"),
          "control-hover": studioColor("--studio-bg-control-hover"),
          "control-active": studioColor("--studio-bg-control-active"),
          inset: studioColor("--studio-bg-sheet-inset"),
          notch: studioColor("--studio-bg-notch"),
          overlay: studioColor("--studio-bg-overlay"),
          light: studioColor("--studio-surface-light"),
          "light-hover": studioColor("--studio-surface-light-hover"),
          accent: studioColor("--studio-accent"),
          unread: studioColor("--studio-unread-surface"),
          info: studioColor("--studio-info"),
          success: studioColor("--studio-success"),
          warning: studioColor("--studio-warning"),
          danger: studioColor("--studio-danger"),
        },
        cockpit: {
          bg: "#0B0F17",
          surface: "#161E2E",
          border: "#1F2937",
          accent: "#6366F1",
          text: "#F8FAFC",
          muted: "#94A3B8",
          success: "#10B981",
          warning: "#F59E0B",
          danger: "#EF4444",
        },
      },
      textColor: {
        "studio-primary": studioColor("--studio-text-primary"),
        "studio-secondary": studioColor("--studio-text-secondary"),
        "studio-muted": studioColor("--studio-text-muted"),
        "studio-dim": studioColor("--studio-text-dim"),
        "studio-on-light": studioColor("--studio-text-on-light"),
        "studio-on-accent": studioColor("--studio-text-on-accent"),
        "studio-accent": studioColor("--studio-accent-text"),
        "studio-info": studioColor("--studio-info-text"),
        "studio-success": studioColor("--studio-success-text"),
        "studio-warning": studioColor("--studio-warning-text"),
        "studio-danger": studioColor("--studio-danger-text"),
      },
      borderColor: {
        studio: {
          DEFAULT: studioColor("--studio-border"),
          strong: studioColor("--studio-border-strong"),
          grouped: studioColor("--studio-border-grouped"),
          accent: studioColor("--studio-accent"),
          info: studioColor("--studio-info"),
          success: studioColor("--studio-success"),
          warning: studioColor("--studio-warning"),
          danger: studioColor("--studio-danger"),
          surface: studioColor("--studio-bg-surface"),
          raised: studioColor("--studio-bg-surface-raised"),
          control: studioColor("--studio-bg-control"),
        },
      },
      boxShadow: {
        "studio-popover": "var(--studio-shadow-popover)",
        "studio-dialog": "var(--studio-shadow-dialog)",
        "studio-island": "var(--studio-shadow-dynamic-island)",
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "sans-serif"],
        mono: ['"JetBrains Mono"', "ui-monospace", "monospace"],
      },
    },
  },
  plugins: [],
};
