// Пустая замена next/dist/build/polyfills/polyfill-module (T31, next.config.ts).
// Next кладёт этот модуль в стартовый бандл всегда, независимо от
// browserslist: trimStart/trimEnd, Symbol.description, Array.flat/flatMap/at,
// Promise.finally, Object.fromEntries/hasOwn, URL.canParse. Всё это есть во
// всех браузерах из browserslist (Chrome/Edge 131+, Safari и iOS 18+,
// Firefox 133+, Samsung 27+), поэтому подменяем его пустым модулем.
export {};
