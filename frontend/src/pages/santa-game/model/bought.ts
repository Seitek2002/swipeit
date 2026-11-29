import type { SantaView, SantaWardItem } from "@/entities/santa-game";

// Выбор в «Что купил?»: ключ желания или null — «Другое — не из вишлиста».
// ideaId — идея из письма (T30, 3.15; T32): тоже без брони, но сервер
// помнит, какая (ideaProductId), — письмо пишет «Твоя покупка: …».
export type BoughtChoice = {
  ideaId?: string;
  itemKey: null | string;
  title: null | string;
};

// Тексты шторки покупки (T30, 3.15; T32). Есть идеи из письма — «Что
// подаришь?»: выбрать можно не только желание. Вишлист пуст — без подписи
// про желание. Без идей — «Какой подарок?», как раньше.
export const boughtSheetCopy = ({
  ideas,
  wishes,
}: {
  ideas: boolean;
  wishes: boolean;
}) => {
  if (!ideas) {
    return {
      title: "Какой подарок?",
      caption:
        "Отметим это желание выбранным — друзья подопечного не купят второе такое же",
      other: "Другое — не из вишлиста",
    };
  }
  return {
    title: "Что подаришь?",
    caption: wishes
      ? "Желание из вишлиста отметим выбранным — друзья подопечного не купят второе такое же"
      : null,
    other: "Другое",
  };
};

// Какая идея отмечена (T32): сервер хранит её при «Купил» без брони.
export const currentIdea = (
  me: { bought: boolean; ideaProductId?: string } | null,
): null | string => (me?.bought ? (me.ideaProductId ?? null) : null);

// Отметка, которую шлём на сервер (POST /santa/:id/bought). ideaId — идея
// из письма (только при itemKey: null).
export type BoughtState = {
  bought: boolean;
  ideaId: null | string;
  itemKey: null | string;
};

// Что отмечено сейчас (Y05): ключ своей брони на вишлисте подопечного, null
// — «Другое» (отметка без брони), undefined — ещё не отмечено.
export const currentBought = (
  me: {
    bought: boolean;
    ward: {
      wishlist: readonly Pick<SantaWardItem, "key" | "reservedByMe">[];
    } | null;
  } | null,
): null | string | undefined => {
  if (!me?.bought) return undefined;
  return me.ward?.wishlist.find((item) => item.reservedByMe)?.key ?? null;
};

export const boughtStateOf = (
  current: null | string | undefined,
  idea: null | string = null,
): BoughtState =>
  current === undefined
    ? { bought: false, itemKey: null, ideaId: null }
    : {
        bought: true,
        itemKey: current,
        ideaId: current === null ? idea : null,
      };

// Тот же выбор, что сейчас на сервере, — запрос не нужен.
export const sameBought = (a: BoughtState, b: BoughtState) =>
  a.bought === b.bought && a.itemKey === b.itemKey && a.ideaId === b.ideaId;

// Тост после выбора (Y05): что именно отметили — промах по строке видно
// сразу, «Отменить» вернёт прежнее.
export const boughtToast = (
  next: Pick<BoughtState, "bought" | "itemKey">,
  title: null | string,
) => {
  if (!next.bought) return "Отметка снята";
  return title ? `Отмечено: ${title}` : "Отмечено: подарок куплен";
};

// Прежнюю покупку сервер вернуть не сможет (auto-tasks-ux-8 OS06): она не
// из вишлиста, который подопечный выбрал сейчас (outsideList, OR07), а
// купить можно только из него. Такую смену шлём не сразу, а через 7 с —
// «Отменить» тогда просто ничего не шлёт, и покупка с бронью остаются.
export const needsDeferredBought = (
  items: readonly Pick<SantaWardItem, "key" | "outsideList">[],
  before: Pick<BoughtState, "bought" | "itemKey">,
): boolean =>
  before.bought &&
  before.itemKey !== null &&
  items.some((item) => item.key === before.itemKey && item.outsideList);

// Экран, пока смена ждёт «Отменить» (OS06): как после ответа сервера —
// отметка, «Подарок купили: N», своя бронь на новом желании; прежняя
// покупка не из вишлиста уходит из письма.
export const withPendingBought = (
  view: SantaView,
  pending: BoughtState | null,
): SantaView => {
  const me = view.me;
  if (!pending || !me) return view;
  const keep = pending.bought ? pending.itemKey : null;
  const idea = pending.bought && keep === null ? pending.ideaId : null;
  const ward = me.ward && {
    ...me.ward,
    wishlist: me.ward.wishlist
      .filter((item) => !item.outsideList || item.key === keep)
      .map((item) => ({ ...item, reservedByMe: item.key === keep })),
  };
  // Идея — как ответит сервер: только при «Купил» без брони.
  const nextMe: typeof me = { ...me, bought: pending.bought, ward };
  delete nextMe.ideaProductId;
  if (idea) nextMe.ideaProductId = idea;
  return {
    ...view,
    boughtCount: view.boughtCount + Number(pending.bought) - Number(me.bought),
    me: nextMe,
  };
};
