import type { WishlistSummary, WishlistsState } from "@/entities/wishlist";

import {
  type SwipeContext,
  type SwipeDecision,
  type SwipeResponse,
  createSwipe,
} from "@/shared/api";

// Колода и несколько вишлистов (spec-multi-wishlists §4.3, §4.4). Чистые
// правила — для тестов.

// Сколько вишлистов меню карточки показывает строками; остальные — за «В
// другой вишлист…».
export const CARD_MENU_LISTS = 4;

export type CardMenu = {
  // «Скопировать ссылку на магазин»: у товара есть оффер.
  canCopy: boolean;
  // «В новый вишлист…»: флаг включён и лимит не достигнут.
  canCreate: boolean;
  // За «В другой вишлист…».
  more: WishlistSummary[];
  // Кнопка ⋮ на карточке: есть хоть одна строка.
  shown: boolean;
  // «В „День рождения“» — вишлисты, кроме главного.
  targets: WishlistSummary[];
};

// Меню ⋮ на карточке. С выключенным флагом меню нет совсем: колода как
// раньше (spec §1, главный принцип). С одним вишлистом — «В новый вишлист…»
// и ссылка на магазин (§4.4).
export const cardMenuOf = (
  state: Pick<WishlistsState, "activeId" | "canCreate" | "enabled" | "lists">,
  hasOffers: boolean,
): CardMenu => {
  if (!state.enabled) {
    return {
      canCreate: false,
      canCopy: false,
      more: [],
      shown: false,
      targets: [],
    };
  }
  const others = state.lists.filter((list) => list.id !== state.activeId);
  const targets = others.slice(0, CARD_MENU_LISTS);
  const more = others.slice(CARD_MENU_LISTS);
  return {
    canCreate: state.canCreate,
    canCopy: hasOffers,
    more,
    shown: targets.length > 0 || state.canCreate || hasOffers,
    targets,
  };
};

// Тосты колоды — тексты в одном месте.
export const addedToast = (name: string) => `Добавлено в „${name}“`;
export const activatedToast = (name: string) =>
  `Теперь „Хочу“ попадают в „${name}“`;

// Плашка «куда летят „Хочу“» для скринридера (spec §4.3).
export const targetPillLabel = (name: string) =>
  `„Хочу“ попадают в вишлист „${name}“. Сменить`;

// Первый «Хочу» после смены главного — тост «Добавлено в „Новый год“» один
// раз на этом устройстве (spec §4.3). seen — главный, о котором уже сказали.
// С одним вишлистом тоста нет, но главный запоминаем молча: создал второй
// вишлист, не сделав его главным, — «Хочу» летят туда же, говорить нечего.
export const wishTargetNotice = (
  seen: null | string,
  activeId: string | undefined,
  hasMany: boolean,
): { seen: null | string; show: boolean } => {
  if (!activeId || seen === activeId) return { seen, show: false };
  return { seen: activeId, show: hasMany };
};

// Отметка — localStorage устройства. Хранилища нет — тост может
// повториться, это не страшно.
export const WISH_TARGET_SEEN_KEY = "swipeit:wish-target-seen";

export const readWishTargetSeen = (): null | string => {
  try {
    return window.localStorage.getItem(WISH_TARGET_SEEN_KEY);
  } catch {
    return null;
  }
};

export const writeWishTargetSeen = (id: string) => {
  try {
    window.localStorage.setItem(WISH_TARGET_SEEN_KEY, id);
  } catch {
    // Хранилище недоступно — см. выше.
  }
};

// Свайп колоды на сервер. wishlistId — «В „Для дома“» из меню карточки:
// «Хочу» в этот вишлист, главный не меняется (spec §2.3). Только у «Хочу» и
// только в своей ленте — у «Мимо» и у ссылки-фильтра вишлиста нет.
export const sendDeckSwipe = (input: {
  context: SwipeContext;
  decision: SwipeDecision;
  productId: string;
  variantChoice?: Record<string, string>;
  wishlistId?: string;
}): Promise<SwipeResponse> => {
  const { wishlistId, ...rest } = input;
  const named =
    wishlistId && input.decision !== "pass" && input.context.kind === "self";
  return createSwipe(named ? { ...rest, wishlistId } : rest);
};
