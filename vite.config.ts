import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import { VitePWA } from "vite-plugin-pwa";
import path from "path";

// Anti-clickjacking. `frame-ancestors` only works as an HTTP header, so it cannot
// live in the <meta> CSP of index.html; X-Frame-Options covers older browsers.
// Production is served by nginx — the same headers are in docs/DEPLOIEMENT.md.
const securityHeaders = {
  "Content-Security-Policy": "frame-ancestors 'none'",
  "X-Frame-Options": "DENY",
};

/**
 * Lot B — CSP : `connect-src` n'autorise que l'**origine** de l'API (`VITE_API_URL`, lue au
 * build), jamais `http://localhost:4000` en production. Une source CSP avec un chemin sans
 * « / » final ne couvre que ce chemin exact : on n'y met donc que l'origine. Sans
 * `VITE_API_URL`, le client vise http://localhost:4000/api (`src/lib/api.ts`) : seul le
 * serveur de dev l'autorise alors ; un build sans `VITE_API_URL` est refusé (Lot AE).
 */
export function cspApiOrigin(apiUrl: string | undefined, command: "serve" | "build"): string {
  if (apiUrl) {
    try {
      return new URL(apiUrl).origin;
    } catch {
      throw new Error(`VITE_API_URL invalide : ${apiUrl}`);
    }
  }
  if (command === "serve") return "http://localhost:4000";
  // Lot AE (E9) : un build sans VITE_API_URL passait, et livrait une application dont la CSP
  // bloque toute requête vers l'API (page blanche en production). Il échoue désormais.
  throw new Error(
    "VITE_API_URL est requis pour un build (URL publique de l'API, ex. https://api.example.com/api)",
  );
}

function cspPlugin(apiUrl: string | undefined, command: "serve" | "build"): Plugin {
  return {
    name: "csp-api-origin",
    transformIndexHtml: (html) => {
      const out = html.replaceAll("%CSP_API_ORIGIN%", cspApiOrigin(apiUrl, command));
      // Un marqueur oublié laisserait la CSP sans l'origine de l'API (toutes les requêtes bloquées).
      if (out.includes("%CSP_API_ORIGIN%")) throw new Error("index.html : %CSP_API_ORIGIN% non remplacé");
      return out;
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode, command }) => ({
  server: {
    host: "::",
    port: 8080,
    headers: securityHeaders,
  },
  preview: {
    headers: securityHeaders,
  },
  plugins: [
    react(),
    cspPlugin(loadEnv(mode, process.cwd(), "VITE_").VITE_API_URL, command),
    // Installable PWA: web manifest + service worker (Workbox). The SW is only
    // generated for production builds (not `vite dev`), precaches the static app
    // shell and falls back to index.html for SPA deep links, and runtime-caches
    // images. API/SSE traffic lives on a different origin and is never intercepted,
    // so authenticated data is always fetched live.
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: "auto",
      includeAssets: ["favicon.ico", "favicon.svg", "robots.txt", "apple-touch-icon-180x180.png"],
      manifest: {
        name: "BikeConciergerie",
        short_name: "BikeConcierge",
        description:
          "Conciergerie vélo : trouvez et réservez un stationnement sécurisé chez nos commerçants partenaires.",
        lang: "fr",
        dir: "ltr",
        // Couleurs de la DA : nuit-atelier pour la barre système, trottoir pour
        // l'écran de lancement. Elles ne sont pas dans le CSS et se laissent donc
        // oublier — une application installée resterait à l'ancienne charte verte
        // alors que le reste du produit a changé. `theme_color` doit rester égal au
        // <meta name="theme-color"> de index.html.
        theme_color: "#16302A",
        background_color: "#F3F1EA",
        display: "standalone",
        orientation: "portrait",
        scope: "/",
        start_url: "/",
        categories: ["travel", "lifestyle", "utilities"],
        icons: [
          { src: "pwa-192x192.png", sizes: "192x192", type: "image/png" },
          { src: "pwa-512x512.png", sizes: "512x512", type: "image/png" },
          {
            src: "maskable-icon-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
        // Long-press / right-click the installed app icon to jump straight to a task.
        shortcuts: [
          {
            name: "Mes réservations",
            short_name: "Réservations",
            description: "Voir mes réservations",
            url: "/reservations",
            icons: [{ src: "shortcut-reservations-96.png", sizes: "96x96", type: "image/png" }],
          },
          {
            name: "Rechercher une conciergerie",
            short_name: "Rechercher",
            description: "Trouver un stationnement sécurisé",
            url: "/",
            icons: [{ src: "shortcut-search-96.png", sizes: "96x96", type: "image/png" }],
          },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,ico,png,svg,woff2}"],
        // Adds Web Push (push + notificationclick) handlers to the generated SW.
        importScripts: ["/push-listener.js"],
        // SPA deep links resolve to the cached app shell when offline…
        navigateFallback: "/index.html",
        // …except API and SSE routes, which must always hit the network.
        navigateFallbackDenylist: [/^\/api\//, /^\/uploads\//],
        // mapbox-gl is large; allow it into the precache.
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        runtimeCaching: [
          {
            // Concierge photos (same-origin /uploads or a remote CDN) — serve fast
            // from cache and refresh in the background.
            urlPattern: ({ request }) => request.destination === "image",
            handler: "StaleWhileRevalidate",
            options: {
              cacheName: "images",
              expiration: { maxEntries: 120, maxAgeSeconds: 30 * 24 * 60 * 60 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
      // No service worker in `vite dev`; it only ships in the production build.
      devOptions: { enabled: false },
    }),
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    // Heavy libraries (mapbox-gl ~1.6 MB, recharts) are code-split via dynamic
    // imports (lazy Map + lazy route pages), so they never load on first paint.
    // mapbox-gl is inherently large; keep the warning meaningful for the rest.
    chunkSizeWarningLimit: 1700,
  },
}));
