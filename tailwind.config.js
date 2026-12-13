/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: { cairo: ['Cairo', 'sans-serif'] },
      colors: {
        teal: { 25: '#f5fbfa' },
      },
      boxShadow: {
        soft: '0 12px 40px rgba(15, 23, 42, .06)',
      },
    },
  },
  plugins: [],
};
