import type { NextConfig } from "next";

import path from "node:path";

// Конфиг — ровно из TECH_SPEC §3. Статическая сборка (`output: "export"`):
// никакого серверного кода, `next build` выдаёт папку `out/`, которую можно
// положить на GitHub Pages, в Capacitor или раздать LAN-сервером (§7a).
const nextConfig: NextConfig = {
  output: "export",
  // /wishlist/ → wishlist/index.html: статический хостинг и Capacitor отдают
  // папку с index.html, а не «файл без расширения».
  trailingSlash: true,
  images: { unoptimized: true },
  reactCompiler: true,
  // Общий контракт и чистая логика (BACKEND.md B02) — исходники TypeScript из
  // рабочего пространства, собираются вместе с фронтом.
  transpilePackages: ["@swipeit/core"],
  // На GitHub Pages сайт живёт в подпапке /swipeit (TECH_SPEC §13). Локально и
  // в режиме «Локальная сеть» — пустой basePath.
  basePath: process.env.NEXT_PUBLIC_BASE_PATH ?? "",
  // Корень — рабочее пространство npm (BACKEND.md §2.3): зависимости лежат в
  // ../node_modules, а позже и пакет packages/core. Явно, а не поиском
  // lockfile вверх по дереву: иначе корнем могла стать домашняя папка (так
  // было в imbir-nextjs).
  turbopack: {
    root: path.join(__dirname, ".."),
    resolveAlias: {
      // Полифилы Next для старых браузеров (T31) не нужны браузерам из
      // browserslist (package.json) — подробности в src/app/no-polyfills.ts.
      // Next подключает их относительным путём из next/dist/client
      // (app-globals.js), поэтому и ключ — относительный.
      "../build/polyfills/polyfill-module": "./src/app/no-polyfills.ts",
      // motion/react — это framer-motion плюс m и motion, но через import * и
      // обращение fm.motion: из-за этого сборщик не может выкинуть полный
      // motion (перетаскивание, layout-анимации, ~15 КБ gzip) даже там, где
      // нужен только m (T31). API у них одно и то же, версии motion и
      // framer-motion выходят вместе — берём сразу framer-motion.
      "motion/react": "framer-motion",
    },
  },
  // Значок Next в режиме разработки лежит в левом нижнем углу прямо поверх
  // таб-бара и мешает проверять экраны на ширине телефона.
  devIndicators: false,
};

export default nextConfig;
