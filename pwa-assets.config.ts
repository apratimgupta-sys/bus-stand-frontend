import { defineConfig, minimal2023Preset } from '@vite-pwa/assets-generator/config';

export default defineConfig({
  preset: {
    ...minimal2023Preset,
    // The source icon already has its own rounded square, so the plain icons are drawn as is.
    transparent: { ...minimal2023Preset.transparent, padding: 0 },
    maskable: { ...minimal2023Preset.maskable, padding: 0.1, resizeOptions: { background: '#0B5CAD' } },
    apple: { ...minimal2023Preset.apple, padding: 0.1, resizeOptions: { background: '#0B5CAD' } },
  },
  images: ['design/app-icon.svg'],
});
