/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./new.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        serif: ['"Noto Serif TC"', 'Songti SC', 'SimSun', 'serif'],
        sans: ['"Noto Serif TC"', 'Songti SC', 'SimSun', 'serif'],
      }
    },
  },
  plugins: [],
}
