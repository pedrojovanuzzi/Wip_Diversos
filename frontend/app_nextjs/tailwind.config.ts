import type { Config } from "tailwindcss";
import { temaEscuro } from "./tailwind.tema-escuro";

const config: Config = {
  // Tema escuro: classe "dark" no <html> (ver components/Tema.tsx).
  darkMode: "class",
  content: [
    "./app/**/*.{js,ts,jsx,tsx}",
    "./components/**/*.{js,ts,jsx,tsx}",
    "./lib/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        Gummy: ["Sour Gummy"],
        Park: ["Parkinsans"],
        Atkinson: ["Atkinson Hyperlegible Next"],
      },
    },
  },
  plugins: [require("tailwind-scrollbar"), temaEscuro],
};

export default config;
