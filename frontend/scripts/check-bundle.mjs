// Тест размера первого экрана (T32) — после `next build`, по папке out/.
//
// Первый экран /gifts/ на Pages (режим local) — это скрипты из
// out/gifts/index.html (кроме noModule: его берут только старые браузеры)
// и мок-сервер: transport.ts импортирует его при запуске, отдельной группой
// чанков. Шторки, тост и демо-панель сюда не входят — они грузятся при
// простое после первого экрана (usePreloadWhenIdle).
//
// Падает, если:
// - JS первого экрана больше LIMIT_KB (gzip);
// - в чанках первого экрана есть полный motion — значит, alias
//   "motion/react" → "framer-motion" в next.config.ts перестал работать;
// - в чанках первого экрана нет модуля полифилов Next — он нужен iOS Safari
//   16.4–17 (TECH_SPEC, раздел про Pages, «Браузеры»).
//
// Маркеры подобраны по сборкам (T32): с alias и без, с полифилами и без.
// Если после обновления Next или motion тест упал на «не нашёл …» — найди
// новый маркер, а не выключай проверку.
//
// Запуск: npm run check:bundle (в CI — после build, до деплоя).
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.resolve(ROOT, process.argv[2] ?? "out");
const PAGE = "gifts";
// Цель PM — 390 КБ gzip с полифилами и запасом (T32).
const LIMIT_KB = 390;

// Внутренности полного motion, которых нет в m + domAnimation (LazyMotion):
// перетаскивание (VisualElementDragControls) и layout-анимации
// (MeasureLayout). Пропсы вроде dragConstraints не годятся — они есть в JSX
// самих экранов.
const FULL_MOTION = ["openDragLock", "layoutDependency"];
// Модуль полифилов Next (next/dist/build/polyfills/polyfill-module).
const POLYFILLS = [
  /["']canParse["']\s*in\s*URL\s*\|\|/,
  /String\.prototype\.trimStart\s*=\s*String\.prototype\.trimLeft/,
];
// Мок-сервер — по ключу его базы в localStorage (mock-server/db.ts).
const MOCK_MARKER = "swipeit:db:v1";

const errors = [];
const kb = (bytes) => (bytes / 1024).toFixed(1);

// "/swipeit/_next/static/chunks/a.js" из HTML и "static/chunks/a.js" из
// загрузчика Turbopack → файл в out/_next/static/chunks/.
const chunkFile = (src) => {
  const at = src.indexOf("static/chunks/");
  if (at < 0) throw new Error(`Непонятный путь скрипта: ${src}`);
  return path.join(OUT, "_next", src.slice(at));
};

const htmlFile = path.join(OUT, PAGE, "index.html");
if (!existsSync(htmlFile)) {
  console.error(`check:bundle — нет ${htmlFile}: сначала npm run build`);
  process.exit(1);
}
const html = readFileSync(htmlFile, "utf8");

const files = new Set();
for (const [, attrs] of html.matchAll(/<script\b([^>]*)>/g)) {
  const src = /\bsrc="([^"]+\.js)"/.exec(attrs)?.[1];
  if (!src || /\bnomodule\b/i.test(attrs)) continue;
  files.add(chunkFile(src));
}
if (files.size === 0) errors.push(`В ${PAGE}/index.html не нашёл скриптов`);

const read = (file) => readFileSync(file, "utf8");

// Группа чанков мока: загрузчики динамических импортов Turbopack в чанках
// страницы — массивы ["static/chunks/a.js","static/chunks/b.js"].
const mockGroup = [];
for (const file of files) {
  for (const [list] of read(file).matchAll(
    /\[(?:"static\/chunks\/[^"]+\.js",?)+\]/g,
  )) {
    const group = JSON.parse(list).map((src) => chunkFile(src));
    if (group.some((chunk) => read(chunk).includes(MOCK_MARKER))) {
      mockGroup.push(...group);
    }
  }
}
if (mockGroup.length === 0) {
  errors.push(
    `Не нашёл группу чанков мок-сервера (маркер ${MOCK_MARKER}) среди динамических импортов первого экрана`,
  );
}
mockGroup.forEach((file) => files.add(file));

let total = 0;
const rows = [];
let polyfills = false;
for (const file of files) {
  const text = read(file);
  const size = gzipSync(text).length;
  total += size;
  rows.push([size, path.basename(file)]);
  const motion = FULL_MOTION.filter((marker) => text.includes(marker));
  if (motion.length > 0) {
    errors.push(
      `Полный motion в чанке первого экрана ${path.basename(file)} (${motion.join(", ")}): alias "motion/react" в next.config.ts не сработал?`,
    );
  }
  if (POLYFILLS.some((marker) => marker.test(text))) polyfills = true;
}
if (!polyfills) {
  errors.push(
    "Нет модуля полифилов Next в чанках первого экрана: без него не работают iOS Safari 16.4–17",
  );
}
if (total / 1024 > LIMIT_KB) {
  errors.push(
    `JS первого экрана /${PAGE}/ — ${kb(total)} КБ gzip, больше ${LIMIT_KB} КБ`,
  );
}

console.log(
  `check:bundle — /${PAGE}/: ${files.size} чанков, ${kb(total)} КБ gzip (предел ${LIMIT_KB}), полифилы: ${polyfills ? "есть" : "нет"}`,
);
if (process.env.VERBOSE) {
  for (const [size, name] of rows.sort((a, b) => b[0] - a[0])) {
    console.log(`  ${kb(size).padStart(6)} КБ  ${name}`);
  }
}
if (errors.length > 0) {
  errors.forEach((error) => console.error(`✗ ${error}`));
  process.exit(1);
}
