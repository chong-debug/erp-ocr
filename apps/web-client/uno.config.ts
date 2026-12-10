import { defineConfig, presetIcons, presetWind4 } from 'unocss';

// Maps UnoCSS's theme namespace onto the --ds-* tokens in src/tokens.css, so
// [data-theme] keeps driving light/dark — no class swap, no second palette.
// The --ds- prefix matters: wind4 owns --radius-*, --font-*, --shadow-* and
// --ease-*, and unprefixed names would emit `--radius-lg: var(--radius-lg)`.
const v = (name: string) => `var(--ds-${name})`;

// Headings tighten, body stays at the normal leading.
const size = (fs: string, lh = 'lh-normal') => ({ fontSize: v(fs), lineHeight: v(lh) });

export default defineConfig({
  // Include plain TypeScript files as well as TSX and HTML when extracting classes.
  content: { pipeline: { include: [/\.(tsx?|html)($|\?)/] } },
  presets: [
    // The design switches on [data-theme], not `.dark`.
    presetWind4({ dark: { light: '[data-theme="light"]', dark: '[data-theme="dark"]' } }),
    presetIcons({ scale: 1.2, extraProperties: { 'vertical-align': 'middle' } }),
  ],
  theme: {
    colors: {
      bg: { DEFAULT: v('bg'), subtle: v('bg-subtle'), hover: v('bg-hover'), active: v('bg-active') },
      surface: { DEFAULT: v('surface'), raised: v('surface-raised') },
      fg: {
        DEFAULT: v('fg'),
        muted: v('fg-muted'),
        subtle: v('fg-subtle'),
        disabled: v('fg-disabled'),
        'on-accent': v('fg-on-accent'),
        'on-danger': v('fg-on-danger'),
      },
      border: { DEFAULT: v('border'), strong: v('border-strong') },
      accent: { DEFAULT: v('accent'), hover: v('accent-hover'), active: v('accent-active'), soft: v('accent-soft') },
      success: { DEFAULT: v('success'), soft: v('success-soft') },
      danger: { DEFAULT: v('danger'), soft: v('danger-soft') },
      warning: { DEFAULT: v('warning'), soft: v('warning-soft') },
      blue: { DEFAULT: v('blue'), soft: v('blue-soft') },
      pink: { DEFAULT: v('pink'), soft: v('pink-soft') },
      chrome: v('chrome-bg'),
    },
    text: {
      xs: size('fs-xs'),
      sm: size('fs-sm'),
      base: size('fs-base'),
      md: size('fs-md'),
      lg: size('fs-lg', 'lh-snug'),
      xl: size('fs-xl', 'lh-snug'),
      '2xl': size('fs-2xl', 'lh-tight'),
      '3xl': size('fs-3xl', 'lh-tight'),
      '4xl': size('fs-4xl', 'lh-tight'),
      display: size('fs-display', 'lh-tight'),
    },
    radius: { sm: v('radius-sm'), md: v('radius-md'), lg: v('radius-lg'), pill: v('radius-pill') },
    font: { sans: v('font-sans'), mono: v('font-mono'), cjk: v('font-cjk') },
    shadow: { sm: v('shadow-sm'), md: v('shadow-md') },
    duration: { instant: v('dur-instant'), fast: v('dur-fast'), base: v('dur-base'), slow: v('dur-slow') },
    ease: { out: v('ease-out'), 'in-out': v('ease-in-out') },
  },
});
