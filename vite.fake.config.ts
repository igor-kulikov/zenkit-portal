import { defineConfig } from "vite";

/** Портал на вымышленных данных для просмотра экранов: `npm run dev:fake`. В сборку не входит. */
export default defineConfig({
  root: "tests/fake",
  server: { port: 5174, strictPort: true, fs: { allow: ["../.."] } },
});
