import { lazySheet } from "@/shared/ui";

// Шторки колоды отдельными чанками (T31): до первого «Хочу» или меню карточки
// они не нужны. Колода подтягивает их при простое после фото первой карточки
// или при первом касании (preloadDeckSheets, T32), так что они открываются с
// первого тапа.
export const WishlistCreateSheet = lazySheet(() =>
  import("@/features/wishlist-edit").then(
    (module) => module.WishlistCreateSheet,
  ),
);

export const WishlistReadySheet = lazySheet(() =>
  import("./WishlistReadySheet").then((module) => module.WishlistReadySheet),
);

export const CardMenuSheet = lazySheet(() =>
  import("./CardMenuSheet").then((module) => module.CardMenuSheet),
);

export const WishTargetSheet = lazySheet(() =>
  import("./WishTargetSheet").then((module) => module.WishTargetSheet),
);

export const preloadDeckSheets = () => {
  WishTargetSheet.preload();
  CardMenuSheet.preload();
  WishlistCreateSheet.preload();
  WishlistReadySheet.preload();
};
