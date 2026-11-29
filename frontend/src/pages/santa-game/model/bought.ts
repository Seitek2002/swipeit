import type { SantaView, SantaWardItem } from "@/entities/santa-game";

// Выбор в «Что купил?»: ключ желания или null — «Другое — не из вишлиста».
// ideaId — идея из письма (T30, 3.15): на сервер уходит как «Другое»
// (отметка без брони), название — в тост.
export type BoughtChoice = {
  ideaId?: string;
  itemKey: null | string;
  title: null | string;
};

// Тексты шторки покупки (T30, 3.15). Вишлист подопечного пуст — желаний
// нет, и «Какой подарок?» со словами про желание врёт: спрашиваем «Что
// подаришь?», выбрать можно идею из письма или «Другое».
export const boughtSheetCopy = (wardListEmpty: boolean) =>
  wardListEmpty
    ? { title: "Что подаришь?", caption: null, other: "Другое" }
    : {
        title: "Какой подарок?",
        caption:
          "Отметим это желание выбранным — друзья подопечного не купят второе такое же",
        other: "Другое — не из вишлиста",
      };

// Идеи в шторке — только при пустом вишлисте подопечного: купленное не из
// нового вишлиста (outsideList, OR07) вишлистом не считаем.
export const wardListEmpty = (
  items: readonly Pick<SantaWardItem, "outsideList">[],
) => items.every((item) => item.outsideList);

// Какая идея отмечена (T30, 3.15): сервер идею не хранит — для него это
// «Другое», поэтому помним выбранную на экране, пока отметка — «Другое».
export const currentIdea = (
  current: null | string | undefined,
  ideaId: null | string,
): null | string => (current === null ? ideaId : null);

// Отметка, которую шлём на сервер (POST /santa/:id/bought).
export type BoughtState = { bought: boolean; itemKey: null | string };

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
): BoughtState =>
  current === undefined
    ? { bought: false, itemKey: null }
    : { bought: true, itemKey: current };

// Тост после выбора (Y05): что именно отметили — промах по строке видно
// сразу, «Отменить» вернёт прежнее.
export const boughtToast = (next: BoughtState, title: null | string) => {
  if (!next.bought) return "Отметка снята";
  return title ? `Отмечено: ${title}` : "Отмечено: подарок куплен";
};

// Прежнюю покупку сервер вернуть не сможет (auto-tasks-ux-8 OS06): она не
// из вишлиста, который подопечный выбрал сейчас (outsideList, OR07), а
// купить можно только из него. Такую смену шлём не сразу, а через 7 с —
// «Отменить» тогда просто ничего не шлёт, и покупка с бронью остаются.
export const needsDeferredBought = (
  items: readonly Pick<SantaWardItem, "key" | "outsideList">[],
  before: BoughtState,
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
  const ward = me.ward && {
    ...me.ward,
    wishlist: me.ward.wishlist
      .filter((item) => !item.outsideList || item.key === keep)
      .map((item) => ({ ...item, reservedByMe: item.key === keep })),
  };
  return {
    ...view,
    boughtCount: view.boughtCount + Number(pending.bought) - Number(me.bought),
    me: { ...me, bought: pending.bought, ward },
  };
};
