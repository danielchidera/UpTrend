import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),

    VitePWA({
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.js",

      registerType: "prompt",

      injectManifest: {
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        globPatterns: [
          "**/*.{js,css,html,ico,png,svg,woff2}",
        ],
      },

      includeAssets: [
        "favicon.svg",
      ],

      manifest: {
        name: "UpTrend — Business Management",
        short_name: "UpTrend",
        description: "UpTrend — Business Management",
        theme_color: "#050806",
        background_color: "#050806",
        display: "standalone",
        orientation: "any",
        start_url: "/",
        scope: "/",

        icons: [
          {
            src: "/favicon.svg",
            sizes: "any",
            type: "image/svg+xml",
            purpose: "any",
          },
        ],
      },
    }),
  ],
});
