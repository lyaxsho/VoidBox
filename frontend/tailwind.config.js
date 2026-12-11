/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        'serif': ['Playfair Display', 'serif'],
        'sans': ['Inter', 'system-ui', 'sans-serif'],
      },
      transitionTimingFunction: { vb: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      // Mockup tints that sit between Tailwind's 5-step opacity scale.
      opacity: { 12: '0.12', 14: '0.14', 52: '0.52' },
      colors: { danger: 'var(--vb-danger)' },
      animation: {
        'fade-in': 'fadeIn 0.26s cubic-bezier(0.22, 1, 0.36, 1)',
        'slide-up': 'slideUp 0.26s cubic-bezier(0.22, 1, 0.36, 1)',
        'scale-in': 'scaleIn 0.16s cubic-bezier(0.22, 1, 0.36, 1)',
      },
      keyframes: {
        fadeIn: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        slideUp: {
          '0%': { transform: 'translateY(10px)', opacity: '0' },
          '100%': { transform: 'translateY(0)', opacity: '1' },
        },
        scaleIn: {
          '0%': { transform: 'scale(0.95)', opacity: '0' },
          '100%': { transform: 'scale(1)', opacity: '1' },
        },
      },
    },
  },
  plugins: [],
};