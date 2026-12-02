/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      boxShadow: {
        // Tailwind v3.4 does not ship shadow-xs; define the minimal elevation
        // used across surfaces ("shadow-xs" per the design system).
        xs: '0 1px 2px 0 rgb(0 0 0 / 0.04)',
      },
    },
  },
  plugins: [],
}
