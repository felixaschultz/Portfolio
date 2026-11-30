import { reactRouter } from "@react-router/dev/vite";
import { vercelPreset } from "@vercel/react-router/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type PluginOption } from "vite";

export default defineConfig(async () => {
  const plugins: PluginOption[] = [tailwindcss(), reactRouter(), vercelPreset()];

  if (process.env.ANALYZE === "true") {
    const { visualizer } = await import("rollup-plugin-visualizer");
    plugins.push(
      visualizer({
        filename: "build/bundle-stats.html",
        title: "Portfolio bundle",
        template: "treemap",
        gzipSize: true,
        brotliSize: true,
        open: true,
      }),
    );
  }

  return {
    plugins,
    resolve: {
      tsconfigPaths: true,
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
          // Keep React in its own chunks — do not group with @stripe (was preloading
          // Payment Element on every page via a misnamed "stripe-*.js" shared bundle).
            if (id.includes("node_modules/react-dom")) {
              return "react-dom";
            }
            if (/node_modules\/react\//.test(id)) {
              return "react";
            }
            if (id.includes("node_modules/@stripe/")) {
              return "stripe-vendor";
            }
            // Server SDK only (never imported from client components).
            if (/node_modules\/stripe\//.test(id)) {
              return "stripe-server";
            }
            if (id.includes("node_modules/match-sorter")) {
              return "search";
            }
          },
        },
      },
    },
    server: {
      headers: {
        "Cache-Control": "no-store",
      },
    },
    optimizeDeps: {
      // Only reached on /account, so dev discovered it late and pre-bundled it in a separate
      // pass from React — two React copies, "Cannot read properties of null (reading 'useState')".
      include: ["@intastellar/signin-sdk-react"],
    },
    ssr: {
      // Bundle react-router for Vercel — otherwise runtime resolves missing dist files.
      // satori/@resvg/resvg-js/sharp (native binaries) must stay external, not transformed by Vite.
      external: ["sanitize-html", "satori", "@resvg/resvg-js", "sharp"],
      noExternal: ["react-router", "@react-router/node"],
    },
  };
});
