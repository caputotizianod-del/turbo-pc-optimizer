/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './index.html',
    './src/**/*.{js,ts,jsx,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        obsidian: {
          950: '#05070c',
          900: '#090d16',
          850: '#0e1422',
          800: '#131b2e',
          700: '#1c2742',
        },
        electric: {
          400: '#38bdf8',
          500: '#00d4ff',
          600: '#0284c7',
        },
        neon: {
          400: '#c084fc',
          500: '#a855f7',
          600: '#7e22ce',
        },
      },
      boxShadow: {
        'electric': '0 0 25px -4px rgba(0, 212, 255, 0.45)',
        'neon': '0 0 30px -4px rgba(168, 85, 247, 0.5)',
        'turbo': '0 0 50px -5px rgba(0, 212, 255, 0.55), 0 0 80px -10px rgba(168, 85, 247, 0.45)',
      },
      animation: {
        'pulse-slow': 'pulse 3.5s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'spin-slow': 'spin 8s linear infinite',
      },
    },
  },
  plugins: [],
};
