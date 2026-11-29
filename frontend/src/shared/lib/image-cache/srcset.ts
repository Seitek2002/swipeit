import { withBasePath } from "../base-path";

// Уменьшенные копии фото подарков (T29): catalog:sync кладёт рядом с
// исходником 1.w240.webp и 1.w480.webp (scripts/catalog-sync.mjs, те же
// ширины). Для мелких бирок браузер берёт копию по размеру показа, а не
// файл 864–1080 px.
export const CATALOG_THUMB_WIDTHS = [240, 480] as const;

const PRODUCT_PHOTO = /^\/catalog\/products\/.+\.(?:webp|jpe?g|png)$/i;

// srcset для фото из каталога; у чужих адресов (фото своего желания, data:)
// копий нет — undefined, остаётся обычный src.
export const catalogSrcSet = (src: string): string | undefined => {
  if (!PRODUCT_PHOTO.test(src)) return undefined;
  const dot = src.lastIndexOf(".");
  return CATALOG_THUMB_WIDTHS.map(
    (width) =>
      `${withBasePath(`${src.slice(0, dot)}.w${width}${src.slice(dot)}`)} ${width}w`,
  ).join(", ");
};
