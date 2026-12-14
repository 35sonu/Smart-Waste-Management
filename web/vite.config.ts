/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // Dev only: forward API calls to the local gateway when VITE_API_URL is empty.
    proxy: { "/api": "http://localhost:4000", "/health": "http://localhost:4000" },
  },
  test: { environment: "jsdom", setupFiles: ["./src/test-setup.ts"] },
});
