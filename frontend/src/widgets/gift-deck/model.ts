import {
  WISH_TARGET_CHANGED,
  type WishlistSummary,
  type WishlistsState,
} from "@/entities/wishlist";

import {
  type SwipeContext,
  type SwipeDecision,
  type SwipeResponse,
  createSwipe,
  restartSwipes,
} from "@/shared/api";
import { ROUTES } from "@/shared/config";
import { pluralize } from "@/shared/lib/format";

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
  // За «В другой вишлист…» — в порядке ряда.
  more: WishlistSummary[];
  // Кнопка ⋮ на карточке: есть хоть одна строка.
  shown: boolean;
  // «В „День рождения“» — вишлисты, кроме главного.
  targets: WishlistSummary[];
};

// Свежие (recent — id, свежий первым) — первыми, остальные — в порядке ряда.
const byRecent = (
  lists: readonly WishlistSummary[],
  recent: readonly string[],
): WishlistSummary[] => {
  const rank = (id: string) => {
    const index = recent.indexOf(id);
    return index < 0 ? recent.length : index;
  };
  return lists
    .map((list, index) => ({ index, list }))
    .sort((a, b) => rank(a.list.id) - rank(b.list.id) || a.index - b.index)
    .map(({ list }) => list);
};

// Меню ⋮ на карточке. С выключенным флагом меню нет совсем: колода как
// раньше (spec §1, главный принцип). С одним вишлистом — «В новый вишлист…»
// и ссылка на магазин (§4.4). Строками — четыре вишлиста, куда человек
// клал недавно (recent, UX-аудит WL16), без пустых; «Общий», если он не
// главный, — всегда среди них. Остальные — за «В другой вишлист…».
export const cardMenuOf = (
  state: Pick<WishlistsState, "activeId" | "canCreate" | "enabled" | "lists">,
  hasOffers: boolean,
  recent: readonly string[] = [],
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
  const ranked = byRecent(
    others.filter((list) => list.isDefault || list.activeCount > 0),
    recent,
  );
  const fallback = ranked.find((list) => list.isDefault);
  const top = ranked.slice(0, CARD_MENU_LISTS);
  const targets =
    fallback && !top.includes(fallback)
      ? [...top.slice(0, CARD_MENU_LISTS - 1), fallback]
      : top;
  const more = others.filter((list) => !targets.includes(list));
  return {
    canCreate: state.canCreate,
    canCopy: hasOffers,
    more,
    shown:
      targets.length > 0 || more.length > 0 || state.canCreate || hasOffers,
    targets,
  };
};

// Тосты колоды — тексты в одном месте.
export const addedToast = (name: string) => `Добавлено в «${name}»`;
export const activatedToast = (name: string) =>
  `Теперь «Хочу» попадают в «${name}»`;

// Плашка «куда летят «Хочу»» для скринридера (spec §4.3).
export const targetPillLabel = (name: string) =>
  `«Хочу» попадают в вишлист «${name}». Сменить`;

// Первый «Хочу» после смены главного — тост «Добавлено в „Новый год“» один
// раз на этом устройстве (spec §4.3). seen — главный, о котором уже сказали.
// С одним вишлистом тоста нет, но главный запоминаем молча: создал второй
// вишлист, не сделав его главным, — «Хочу» летят туда же, говорить нечего.
// Главный удалили (seen — WISH_TARGET_CHANGED, UX-аудит WL02) — тост есть
// и с одним оставшимся вишлистом: «Хочу» теперь летят в другое место.
export const wishTargetNotice = (
  seen: null | string,
  activeId: string | undefined,
  hasMany: boolean,
): { seen: null | string; show: boolean } => {
  if (!activeId || seen === activeId) return { seen, show: false };
  return { seen: activeId, show: hasMany || seen === WISH_TARGET_CHANGED };
};

const WISHES = ["желание", "желания", "желаний"] as const;

export type ReadySheet = {
  action: string;
  href: string;
  text: string;
};

const SEND_HINT =
  "Отправь его тем, кто будет дарить: они увидят, что ты хочешь, и не повторятся.";

// Шторка «Вишлист готов» (DESIGN.md §6, UX-аудит WL04). Порог — по
// человеку (wishCount, разные подарки), а уйдёт главный (listCount — его
// «Хочу»). С одним вишлистом — как раньше. С несколькими — называем, какой
// уйдёт; главный пуст — отправлять нечего, ведём выбрать вишлист.
export const readySheetOf = ({
  hasMany,
  listCount,
  listName,
  wishCount,
}: {
  hasMany: boolean;
  listCount: number;
  listName?: string;
  wishCount: number;
}): ReadySheet => {
  const share = `${ROUTES.WISHLIST}?share=1`;
  if (!hasMany || !listName) {
    return {
      action: "Отправить вишлист",
      href: share,
      text: `${pluralize(listCount, WISHES)} уже в списке. ${SEND_HINT}`,
    };
  }
  if (listCount === 0) {
    return {
      action: "Выбрать вишлист",
      href: ROUTES.WISHLIST,
      text: `Вишлист готов: ${pluralize(wishCount, WISHES)}. Выбери, какой отправить.`,
    };
  }
  return {
    action: `Отправить «${listName}»`,
    href: share,
    text: `В «${listName}» уже ${pluralize(listCount, WISHES)}. ${SEND_HINT}`,
  };
};

// Тост «Подстроили ленту…» и шторка «Вишлист готов» в одну секунду делили
// главный момент новичка (NG08): тост ждёт, пока шторку закроют. Так же он
// не перебивает тост «Добавлено в «…»» того же свайпа (T30, 3.17): тост
// один, а отметка «уже сказали» к ответу сервера записана — второго шанса
// у тоста вишлиста нет.
//   now — показать сразу; after-sheet — после шторки (она открыта или
//   откроется после банта); after-toast — когда закроется тост вишлиста;
//   none — показывать нечего.
export const tasteToastTiming = ({
  listToastShowing = false,
  sheetOpen,
  tasteJustFormed,
  unlocking,
}: {
  // Тост «Добавлено в «…»» ещё на экране.
  listToastShowing?: boolean;
  sheetOpen: boolean;
  tasteJustFormed: boolean;
  unlocking: boolean;
}): "after-sheet" | "after-toast" | "none" | "now" => {
  if (!tasteJustFormed) return "none";
  if (sheetOpen || unlocking) return "after-sheet";
  return listToastShowing ? "after-toast" : "now";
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

// «Начать заново» колоды. unpick — «Выбрать заново» на пределе ссылки-фильтра
// (ux-9 NJ02): рестарт возвращает только «Мимо», а «Хочу» остаются — и колода
// снова стояла бы на «Выбрано N из N». Поэтому сначала «Мимо» по каждому
// выбранному (повторный свайп той же карточки заменяет прошлый — и в моке, и
// на сервере), потом рестарт. Запросы — по одному, по порядку: так же, как
// свайпы колоды.
export const restartDeckSwipes = async (
  context: SwipeContext,
  unpick: readonly string[] = [],
) => {
  await unpick.reduce<Promise<unknown>>(
    (chain, productId) =>
      chain.then(() => createSwipe({ productId, decision: "pass", context })),
    Promise.resolve(),
  );
  return restartSwipes(context);
};
