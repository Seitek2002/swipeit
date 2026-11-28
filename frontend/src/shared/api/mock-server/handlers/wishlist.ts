import {
  CopyItemInputSchema,
  CustomWishInputSchema,
  GivenInputSchema,
  MoveItemInputSchema,
  PatchItemInputSchema,
  ReorderInputSchema,
  RestoreInputSchema,
  UNDELETE_WINDOW_MS,
  WishlistQueryInputSchema,
  WishlistTargetInputSchema,
} from "@swipeit/core/api/wishlist/inputs";
import {
  activeCopiesOf,
  copyItem as copyOf,
  findOwnWishlist,
  findTwin,
  itemKeyOf,
  mergeOnMove,
  planCopy,
  planMove,
} from "@swipeit/core/logic/wishlists";
import { nanoid } from "nanoid";

import {
  type CopyItemResponse,
  type DeleteItemResponse,
  type GivenItemResponse,
  type MoveItemResponse,
  type Wishlist,
  type WishlistItem,
  WishlistItemSchema,
  type WishlistResponse,
} from "../../wishlist/types";
import { type Handler, type HandlerContext, nowIso } from "../context";
import type { Db } from "../db";
import { ApiError, notFound } from "../errors";
import { checkShareUnlock, countActiveWishes } from "../share-threshold";
import {
  defaultListOf,
  ensureLists,
  listIdIn,
  listItemsOf,
  listMetaOf,
  listsOf,
  resolveListOf,
} from "../wishlists";
import { parseInput, requireUser } from "./common";
import { ownerReservationInfo } from "./guest";

const listOf = (db: Db, userId: string) => (db.wishlistItems[userId] ??= []);

const findItem = (db: Db, userId: string, id: string): WishlistItem => {
  const item = listOf(db, userId).find((entry) => entry.id === id);
  if (!item) throw notFound("Желание не найдено");
  return item;
};

// Номер нового желания — «в начало списка» (просьба владельца: новые
// желания первыми), как nextOrderFor сервера: на единицу меньше самого
// верхнего, в пустом — 0. items — строки того вишлиста, куда встаёт
// желание (порядок у каждого вишлиста свой, spec-multi-wishlists §2.4). Его
// же берут свайпы и «Вернуть» из «Подарили».
export const nextOrder = (items: readonly WishlistItem[]) =>
  Math.min(1, ...items.map((item) => item.order)) - 1;

// Строки вишлиста listId — те же объекты, что в базе: правки видны в ней.
export const rowsInList = (
  items: readonly WishlistItem[],
  lists: readonly Wishlist[],
  listId: string,
): WishlistItem[] => items.filter((item) => listIdIn(lists, item) === listId);

const changed = (
  ctx: HandlerContext,
  scope: Array<"reservations" | "wishlist">,
) => ctx.realtime.publish({ type: "db:changed", scope, by: ctx.userId ?? "" });

// GET /wishlist?list — свой вишлист с мета-данными, счётчиком броней и
// подсказкой «Возможно, тебе подарили это». Без list — главный
// (spec-multi-wishlists §2.3); повод, сообщение и подсказка — его.
export const getMyWishlist: Handler = async (ctx, { query }) => {
  const { list: listId } = parseInput(WishlistQueryInputSchema, query ?? {});
  const db = await ctx.db.read();
  const user = requireUser(ctx, db);
  const lists = listsOf(db, user.id);
  const list = resolveListOf(db, lists, user.id, listId);
  const fallback = defaultListOf(lists).id;
  // У старых строк вишлиста нет — в ответе он есть всегда, как у сервера.
  const items = listItemsOf(db, lists, user.id, list)
    .map((item) => ({ ...item, wishlistId: item.wishlistId ?? fallback }))
    .sort((a, b) => a.order - b.order);
  const meta = listMetaOf(db, user.id, list);
  const response: WishlistResponse = {
    items,
    meta,
    wishlist: list,
    wishCount: countActiveWishes(db, user.id),
    ...ownerReservationInfo(db, user.id, ctx.clock.now(), items, meta),
  };
  return response;
};

// POST /wishlist/items — своё желание: название, цена, ссылка, фото.
// Вишлист — wishlistId из тела (открытый на экране), без него — главный.
// Встаёт наверх своего вишлиста.
export const createCustomWish: Handler = async (ctx, { body }) => {
  const custom = parseInput(CustomWishInputSchema, body);
  const { wishlistId } = parseInput(WishlistTargetInputSchema, body);
  const result = await ctx.db.write((db) => {
    const user = requireUser(ctx, db);
    const lists = ensureLists(db, user.id);
    const list = resolveListOf(db, lists, user.id, wishlistId);
    const items = listOf(db, user.id);
    const created: WishlistItem = {
      id: `wi_${nanoid(10)}`,
      ownerId: user.id,
      source: { kind: "custom", custom },
      priority: "normal",
      order: nextOrder(rowsInList(items, lists, list.id)),
      status: "active",
      wishlistId: list.id,
      addedAt: nowIso(ctx.clock),
    };
    items.push(created);
    // Своё желание считается в порог отправки наравне с «Хочу» из ленты.
    const shareJustUnlocked = checkShareUnlock(db, user.id, created.addedAt);
    return {
      ...created,
      wishCount: countActiveWishes(db, user.id),
      shareJustUnlocked,
    };
  });
  changed(ctx, ["wishlist"]);
  return result;
};

// PATCH /wishlist/items/:id — вариант, заметка, «Очень хочу». Только эта
// строка: у копии в другом вишлисте всё своё (§2.4).
export const updateItem: Handler = async (ctx, { params, body }) => {
  const patch = parseInput(PatchItemInputSchema, body);
  const item = await ctx.db.write((db) => {
    const user = requireUser(ctx, db);
    const target = findItem(db, user.id, params.id ?? "");
    if (patch.priority) target.priority = patch.priority;
    if (patch.variantChoice) target.variantChoice = patch.variantChoice;
    if (patch.note !== undefined) target.note = patch.note.trim() || undefined;
    return target;
  });
  changed(ctx, ["wishlist"]);
  return item;
};

const imageKeyOf = (item: WishlistItem) =>
  item.source.kind === "custom" ? item.source.custom.imageKey : undefined;

// DELETE /wishlist/items/:id — только эта строка (копия). Ответ — желание
// целиком, чтобы «Отменить» в тосте вернуло его на то же место, и
// imageOrphaned: фото своего желания больше не нужно ни одной строке
// человека — клиент может его удалить (§2.6).
export const deleteItem: Handler = async (ctx, { params }) => {
  const removed = await ctx.db.write((db): DeleteItemResponse => {
    const user = requireUser(ctx, db);
    const target = findItem(db, user.id, params.id ?? "");
    const rest = listOf(db, user.id).filter((item) => item.id !== target.id);
    db.wishlistItems[user.id] = rest;
    const imageKey = imageKeyOf(target);
    const imageOrphaned =
      Boolean(imageKey) && !rest.some((item) => imageKeyOf(item) === imageKey);
    return { ...target, imageOrphaned };
  });
  changed(ctx, ["wishlist"]);
  return removed;
};

// POST /wishlist/items/:id/undelete — «Отменить» удаление из тоста. Своё
// расширение контракта: в TECH_SPEC отмена удаления есть, маршрута нет.
// Желание встаёт на прежнее место своего вишлиста (вишлист удалили — в
// «Общий»). Пока оно лежало удалённым, тот же подарок снова попал в этот
// вишлист — второе живое желание не нужно, остаётся новое (как сервер).
export const undeleteItem: Handler = async (ctx, { params, body }) => {
  const item = parseInput(WishlistItemSchema, body);
  if (item.id !== params.id)
    throw new ApiError(400, "VALIDATION", "Не то желание");
  const result = await ctx.db.write((db) => {
    const user = requireUser(ctx, db);
    if (item.ownerId !== user.id)
      throw new ApiError(403, "FORBIDDEN", "Чужое желание");
    const items = listOf(db, user.id);
    const existing = items.find((entry) => entry.id === item.id);
    if (existing) return existing;
    const lists = ensureLists(db, user.id);
    const listId = listIdIn(lists, item);
    const restored: WishlistItem = { ...item, wishlistId: listId };
    const listRows = rowsInList(items, lists, listId);
    if (restored.status === "active") {
      const twin = findTwin(listRows, itemKeyOf(restored));
      if (twin) return twin;
    }
    // На его место: тех, кто встал на этот номер позже, сдвигаем вниз.
    listRows.forEach((entry) => {
      if (entry.order >= restored.order) entry.order += 1;
    });
    items.push(restored);
    checkShareUnlock(db, user.id, nowIso(ctx.clock));
    return restored;
  });
  changed(ctx, ["wishlist"]);
  return result;
};

// POST /wishlist/reorder { ids, wishlistId? } — новый ручной порядок
// вишлиста (без wishlistId — главного): ids — его желания в нужном порядке,
// не упомянутые встают в конец в своём порядке. Другие вишлисты не
// трогаются. Номера новых желаний бывают отрицательными — сравниваем парой
// ключей.
export const reorderItems: Handler = async (ctx, { body }) => {
  const { ids, wishlistId } = parseInput(ReorderInputSchema, body);
  await ctx.db.write((db) => {
    const user = requireUser(ctx, db);
    const lists = ensureLists(db, user.id);
    const list = resolveListOf(db, lists, user.id, wishlistId);
    const items = rowsInList(listOf(db, user.id), lists, list.id);
    const position = new Map(ids.map((id, index) => [id, index]));
    const rank = (item: WishlistItem) => position.get(item.id) ?? ids.length;
    [...items]
      .sort((a, b) => rank(a) - rank(b) || a.order - b.order)
      .forEach((item, index) => {
        item.order = index;
      });
  });
  changed(ctx, ["wishlist"]);
  return { ok: true };
};

// POST /wishlist/items/:id/move { wishlistId, order? } — переместить: та же
// строка (id, приоритет, вариант, заметка, статус, addedAt) встаёт наверх
// вишлиста-цели; order — «Отменить», вернуть на прежнее место. В цели
// подарок уже есть — слияние (mergeOnMove), перемещаемая строка
// удаляется. Брони не трогаем: ключ тот же (§2.4).
export const moveItem: Handler = async (ctx, { params, body }) => {
  const input = parseInput(MoveItemInputSchema, body);
  const response = await ctx.db.write((db): MoveItemResponse => {
    const user = requireUser(ctx, db);
    const item = findItem(db, user.id, params.id ?? "");
    const lists = ensureLists(db, user.id);
    const target = findOwnWishlist(lists, input.wishlistId);
    const items = listOf(db, user.id);
    const fromId = listIdIn(lists, item);
    const from = { wishlistId: fromId, order: item.order };
    const targetRows = rowsInList(items, lists, target.id);
    const plan = planMove(
      { ...item, wishlistId: fromId },
      target.id,
      targetRows,
      defaultListOf(lists).id,
    );
    if (plan.kind === "stay") {
      return { item: { ...item, wishlistId: fromId }, from, merged: false };
    }
    if (plan.kind === "merge") {
      Object.assign(plan.target, mergeOnMove(plan.target, item));
      db.wishlistItems[user.id] = items.filter((entry) => entry !== item);
      return { item: plan.target, from, merged: true };
    }
    const { order } = input;
    if (order === undefined) item.order = nextOrder(targetRows);
    else {
      targetRows.forEach((entry) => {
        if (entry.order >= order) entry.order += 1;
      });
      item.order = order;
    }
    item.wishlistId = target.id;
    return { item, from, merged: false };
  });
  changed(ctx, ["wishlist"]);
  return response;
};

// POST /wishlist/items/:id/copy { wishlistId } — копия: новая строка
// наверху вишлиста-цели, активная, с вариантом, заметкой и «Очень хочу»;
// у своего желания — originId, бронь одна на все копии (§2.4). В цели
// подарок уже есть — ничего не меняем, alreadyThere.
export const copyItem: Handler = async (ctx, { params, body }) => {
  const input = parseInput(CopyItemInputSchema, body);
  const response = await ctx.db.write((db): CopyItemResponse => {
    const user = requireUser(ctx, db);
    const item = findItem(db, user.id, params.id ?? "");
    const lists = ensureLists(db, user.id);
    const target = findOwnWishlist(lists, input.wishlistId);
    const items = listOf(db, user.id);
    const targetRows = rowsInList(items, lists, target.id);
    const plan = planCopy(item, targetRows);
    if (plan.kind === "alreadyThere") {
      return { item: plan.existing, alreadyThere: true };
    }
    const copy = copyOf(item, {
      id: `wi_${nanoid(10)}`,
      addedAt: nowIso(ctx.clock),
      order: nextOrder(targetRows),
      wishlistId: target.id,
    });
    items.push(copy);
    // Копия подаренного снова в «Хочу» — разных желаний стало больше.
    checkShareUnlock(db, user.id, copy.addedAt);
    return { item: copy, alreadyThere: false };
  });
  changed(ctx, ["wishlist"]);
  return response;
};

// itemKey брони: productId или "custom:<title>" (TECH_SPEC §5 Reservation).
// Ключ брони — общий с сервером (core): у копии своего желания — ключ оригинала.
export { itemKeyOf };

// Одно и то же «подарили»: копии, отмеченные одним действием, несут
// одинаковую запись given (служебной метки закрытия, как у сервера, в моке
// нет).
const sameGiven = (a: WishlistItem["given"], b: WishlistItem["given"]) =>
  Boolean(a && b) &&
  a?.at === b?.at &&
  a?.fromUserId === b?.fromUserId &&
  a?.fromName === b?.fromName;

// POST /wishlist/items/:id/given — «Мне это подарили»: желание и все его
// активные копии в других вишлистах уходят во вкладку «Подарили» (решение
// В3, §2.5), брони на подарок закрываются (гость видит «Уже подарено»).
// alsoGiven — другие отмеченные строки, для тоста.
export const markGiven: Handler = async (ctx, { params, body }) => {
  const given = parseInput(GivenInputSchema, body);
  const item = await ctx.db.write((db): GivenItemResponse => {
    const user = requireUser(ctx, db);
    const lists = ensureLists(db, user.id);
    const target = findItem(db, user.id, params.id ?? "");
    const key = itemKeyOf(target);
    const copies = activeCopiesOf(listOf(db, user.id), key).filter(
      (entry) => entry !== target,
    );
    for (const row of [target, ...copies]) {
      row.status = "given";
      row.given = {
        fromUserId: given.fromUserId,
        fromName: given.fromName || undefined,
        at: given.at,
      };
    }
    const closedAt = nowIso(ctx.clock);
    db.reservations.forEach((reservation) => {
      if (
        reservation.ownerId === user.id &&
        reservation.itemKey === key &&
        !reservation.closedAt
      ) {
        reservation.closedAt = closedAt;
      }
    });
    return {
      ...target,
      alsoGiven: copies.map((entry) => ({
        id: entry.id,
        wishlistId: listIdIn(lists, entry),
      })),
    };
  });
  changed(ctx, ["wishlist", "reservations"]);
  return item;
};

// POST /wishlist/items/:id/restore — вернуть из «Подарили» в начало своего
// вишлиста, как новое желание; брони не восстанавливаются (TECH_SPEC §6).
// Только эта строка. { undo: true } — «Отменить» в тосте сразу после «Мне
// это подарили»: все строки, отмеченные тем «подарили», встают на прежние
// места, а закрытые им брони снова открыты — будто ничего не было. Тот же
// подарок, пока он был в «Подарили», снова попал в этот вишлист — живое
// желание уже есть, подаренную строку убираем (как сервер).
export const restoreItem: Handler = async (ctx, { params, body }) => {
  const { undo = false } = parseInput(RestoreInputSchema, body ?? {});
  const item = await ctx.db.write((db) => {
    const user = requireUser(ctx, db);
    const target = findItem(db, user.id, params.id ?? "");
    if (target.status !== "given") return target;
    const lists = ensureLists(db, user.id);
    const items = listOf(db, user.id);
    const key = itemKeyOf(target);
    const rows = undo
      ? items.filter(
          (entry) =>
            entry === target ||
            (entry.status === "given" &&
              itemKeyOf(entry) === key &&
              sameGiven(entry.given, target.given)),
        )
      : [target];
    if (undo) {
      // Брони, закрытые этим «подарили» (только что, а не давно).
      const closedAfter = new Date(
        ctx.clock.now() - UNDELETE_WINDOW_MS,
      ).toISOString();
      db.reservations.forEach((reservation) => {
        if (
          reservation.ownerId === user.id &&
          reservation.itemKey === key &&
          reservation.closedAt &&
          reservation.closedAt >= closedAfter
        ) {
          delete reservation.closedAt;
        }
      });
    }
    let result: WishlistItem = target;
    const removed = new Set<WishlistItem>();
    for (const row of rows) {
      const listRows = rowsInList(items, lists, listIdIn(lists, row)).filter(
        (entry) => !removed.has(entry),
      );
      const twin = findTwin(listRows, key, row.id);
      if (twin) {
        removed.add(row);
        if (row === target) result = twin;
        continue;
      }
      if (!undo) row.order = nextOrder(listRows);
      row.status = "active";
      delete row.given;
    }
    db.wishlistItems[user.id] = items.filter((entry) => !removed.has(entry));
    checkShareUnlock(db, user.id, nowIso(ctx.clock));
    return result;
  });
  changed(ctx, ["wishlist", "reservations"]);
  return item;
};
