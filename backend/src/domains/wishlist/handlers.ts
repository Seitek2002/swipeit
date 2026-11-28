import {
  CopyItemInputSchema,
  CustomWishInputSchema,
  GivenInputSchema,
  MetaPatchInputSchema,
  MoveItemInputSchema,
  PatchItemInputSchema,
  ReorderInputSchema,
  RestoreInputSchema,
  UNDELETE_WINDOW_MS,
  WishlistQueryInputSchema,
  WishlistTargetInputSchema,
} from "@swipeit/core/api/wishlist/inputs";
import type {
  CopyItemResponse,
  CustomWish,
  DeleteItemResponse,
  GivenItemResponse,
  MoveItemResponse,
  WishlistItem,
  WishlistResponse,
} from "@swipeit/core/api/wishlist/types";
import { notFound, validation } from "@swipeit/core/errors";
import { normalizeOccasionFrom } from "@swipeit/core/logic/occasion";
import {
  activeCopiesOf,
  copyItem as makeCopy,
  findOwnWishlist,
  findTwin,
  listIdOf,
  mergeOnMove,
  ordersOnTop,
  planCopy,
  planMove,
} from "@swipeit/core/logic/wishlists";
import type { RealtimeScope } from "@swipeit/core/realtime/types";
import { parseInput } from "@swipeit/core/parse-input";
import { and, eq, gte, inArray, isNull, ne, sql } from "drizzle-orm";
import { nanoid } from "nanoid";

import type { ServerContext, ServerHandler, Tx } from "../../context";
import { datesOf } from "../dates/handlers";
import {
  reservations,
  uploads,
  wishlistItems,
  wishlistMeta,
  wishlists,
} from "../../db/schema";
import { areFriends } from "../friends/handlers";
import { lockMe, readMe, rowToUser } from "../users/queries";
import {
  checkShareUnlock,
  countActiveWishes,
  type ItemRow,
  itemKeyOf,
  itemsOf,
  listItemsOf,
  nextOrderInList,
  ownerReservationInfo,
  readMeta,
  rowToItem,
} from "./queries";
import {
  defaultOf,
  inList,
  listMetaOf,
  ownListsOf,
  resolveList,
  rowToWishlist,
  type WishlistRow,
} from "../wishlists/queries";
import { checkSantaMemberWishlist, reachStep } from "../funnel/steps";

// Свой вишлист (BACKEND.md B07) — логика мока (handlers/wishlist.ts и
// повод из handlers/guest.ts). Каждая запись — под блокировкой строки users
// владельца (§2.6): правки, порядок и свайпы одного человека идут по очереди.

// Своё — себе; «Мне это подарили» и «Вернуть» — ещё и авторам броней на это
// желание (§5).
const changed = (
  ctx: ServerContext,
  scope: RealtimeScope[],
  reservers: readonly string[] = [],
) =>
  ctx.events.publish({ type: "db:changed", scope, id: ctx.userId ?? "" }, [
    ctx.userId ?? "",
    ...reservers,
  ]);

// Своё живое (не удалённое) желание; чужое — как несуществующее (§4.5).
const findItem = async (tx: Tx, ownerId: string, id: string | undefined) => {
  const [row] = await tx
    .select()
    .from(wishlistItems)
    .where(
      and(
        eq(wishlistItems.id, id ?? ""),
        eq(wishlistItems.ownerId, ownerId),
        isNull(wishlistItems.deletedAt),
      ),
    )
    .limit(1);
  if (!row) throw notFound("Желание не найдено");
  return row;
};

// GET /wishlist?list — свой вишлист с мета-данными, счётчиком броней и
// подсказкой «Возможно, тебе подарили это». Без list — главный
// (spec-multi-wishlists §2.3); повод, сообщение и подсказка — его.
export const getMyWishlist: ServerHandler = async (ctx, { query }) => {
  const { list: listId } = parseInput(WishlistQueryInputSchema, query ?? {});
  const me = await readMe(ctx);
  const list = await resolveList(ctx.tx, me, listId);
  const items = await listItemsOf(ctx.tx, me.id, list);
  const meta = listMetaOf(me.id, await readMeta(ctx.tx, me.id), list);
  const response: WishlistResponse = {
    items,
    meta,
    wishlist: rowToWishlist(list),
    wishCount: await countActiveWishes(ctx.tx, me.id),
    ...(await ownerReservationInfo(
      ctx.tx,
      me.id,
      items,
      meta,
      ctx.clock.now(),
    )),
  };
  return response;
};

// Вишлист строки: без wishlist_id — «Общий» (как inList и listIdOf мока).
const listOfRow = (
  lists: readonly WishlistRow[],
  row: Pick<ItemRow, "wishlistId">,
): WishlistRow =>
  lists.find((list) => list.id === row.wishlistId) ?? defaultOf(lists);

// Свой вишлист из тела запроса; чужой — NOT_FOUND «Вишлист не найден».
const ownList = async (tx: Tx, ownerId: string, id: string) =>
  findOwnWishlist(await ownListsOf(tx, ownerId), id);

// POST /wishlist/items — своё желание. Фото — только свой загруженный файл.
// Вишлист — wishlistId из тела (открытый на экране), без него — главный.
// Встаёт наверх своего вишлиста (spec-multi-wishlists §2.4).
export const createCustomWish: ServerHandler = async (ctx, { body }) => {
  const custom = parseInput(CustomWishInputSchema, body);
  const { wishlistId } = parseInput(WishlistTargetInputSchema, body);
  const me = await lockMe(ctx);
  const list = await resolveList(ctx.tx, me, wishlistId);
  if (custom.imageKey) {
    const [file] = await ctx.tx
      .select({ key: uploads.key })
      .from(uploads)
      .where(and(eq(uploads.key, custom.imageKey), eq(uploads.ownerId, me.id)))
      .limit(1);
    if (!file) throw validation("Фото не найдено — загрузи его ещё раз");
  }
  const at = new Date(ctx.clock.now());
  const [row] = await ctx.tx
    .insert(wishlistItems)
    .values({
      id: `wi_${nanoid(10)}`,
      ownerId: me.id,
      sourceKind: "custom",
      custom,
      sortOrder: nextOrderInList(me.id, list),
      wishlistId: list.id,
      addedAt: at,
    })
    .returning();
  if (!row) throw new Error("Желание не записалось");
  // Своё желание считается в порог отправки наравне с «Хочу» из ленты.
  const { shareJustUnlocked } = await checkShareUnlock(ctx.tx, me.id, at);
  await checkSantaMemberWishlist(ctx.tx, me.id, at.getTime());
  changed(ctx, ["wishlist"]);
  return {
    ...rowToItem(row),
    wishCount: await countActiveWishes(ctx.tx, me.id),
    shareJustUnlocked,
  };
};

// PATCH /wishlist/items/:id — вариант, заметка, «Очень хочу». Только эта
// строка: у копии в другом вишлисте всё своё (§2.4).
export const updateItem: ServerHandler = async (ctx, { params, body }) => {
  const patch = parseInput(PatchItemInputSchema, body);
  const me = await lockMe(ctx);
  const target = await findItem(ctx.tx, me.id, params.id);
  const [row] = await ctx.tx
    .update(wishlistItems)
    .set({
      ...(patch.priority ? { priority: patch.priority } : {}),
      ...(patch.variantChoice ? { variantChoice: patch.variantChoice } : {}),
      ...(patch.note !== undefined ? { note: patch.note.trim() || null } : {}),
    })
    .where(eq(wishlistItems.id, target.id))
    .returning();
  changed(ctx, ["wishlist"]);
  return rowToItem(row ?? target);
};

// DELETE /wishlist/items/:id — только эта строка (копия): 10 минут лежит с
// deleted_at, так «Отменить» вернёт её без тела (§4.4). Ответ — желание
// целиком, как в моке, и imageOrphaned: фото своего желания больше не
// нужно ни одной неудалённой строке человека — клиент может его удалить
// (spec §2.6: у копии фото общее с оригиналом).
export const deleteItem: ServerHandler = async (ctx, { params }) => {
  const me = await lockMe(ctx);
  const target = await findItem(ctx.tx, me.id, params.id);
  await ctx.tx
    .update(wishlistItems)
    .set({ deletedAt: new Date(ctx.clock.now()) })
    .where(eq(wishlistItems.id, target.id));
  const imageKey =
    target.sourceKind === "custom"
      ? (target.custom as CustomWish | null)?.imageKey
      : undefined;
  let imageOrphaned = false;
  if (imageKey) {
    const [other] = await ctx.tx
      .select({ id: wishlistItems.id })
      .from(wishlistItems)
      .where(
        and(
          eq(wishlistItems.ownerId, me.id),
          ne(wishlistItems.id, target.id),
          isNull(wishlistItems.deletedAt),
          sql`${wishlistItems.custom}->>'imageKey' = ${imageKey}`,
        ),
      )
      .limit(1);
    imageOrphaned = !other;
  }
  changed(ctx, ["wishlist"]);
  const response: DeleteItemResponse = { ...rowToItem(target), imageOrphaned };
  return response;
};

// Активный двойник строки в её вишлисте (тот же ключ брони): один подарок
// живёт в вишлисте один раз (§2.4).
const twinInList = async (
  tx: Tx,
  ownerId: string,
  list: WishlistRow,
  row: ItemRow,
) =>
  findTwin(
    await listItemsOf(tx, ownerId, list),
    itemKeyOf(rowToItem(row)),
    row.id,
  );

// POST /wishlist/items/:id/undelete — «Отменить» удаление. Тело (желание
// целиком, его шлёт мок-клиент) сервер не читает: верить клиенту нельзя.
// Желание встаёт на прежнее место своего вишлиста, вставшие на его номер
// позже — ниже.
export const undeleteItem: ServerHandler = async (ctx, { params }) => {
  const me = await lockMe(ctx);
  const [row] = await ctx.tx
    .select()
    .from(wishlistItems)
    .where(
      and(
        eq(wishlistItems.id, params.id ?? ""),
        eq(wishlistItems.ownerId, me.id),
      ),
    )
    .limit(1);
  if (!row) throw notFound("Желание не найдено");
  // Уже на месте — повтор ничего не меняет.
  if (!row.deletedAt) return rowToItem(row);
  if (row.deletedAt.getTime() < ctx.clock.now() - UNDELETE_WINDOW_MS) {
    throw notFound("Желание уже не вернуть");
  }
  const list = listOfRow(await ownListsOf(ctx.tx, me.id), row);
  // Пока оно лежало удалённым, тот же подарок снова попал в этот вишлист:
  // второе живое желание не нужно — остаётся новое.
  if (row.status === "active") {
    const twin = await twinInList(ctx.tx, me.id, list, row);
    if (twin) {
      await ctx.tx.delete(wishlistItems).where(eq(wishlistItems.id, row.id));
      return twin;
    }
  }
  await ctx.tx
    .update(wishlistItems)
    .set({ sortOrder: sql`${wishlistItems.sortOrder} + 1` })
    .where(
      and(
        eq(wishlistItems.ownerId, me.id),
        inList(list),
        isNull(wishlistItems.deletedAt),
        gte(wishlistItems.sortOrder, row.sortOrder),
      ),
    );
  const [restored] = await ctx.tx
    .update(wishlistItems)
    .set({ deletedAt: null, wishlistId: list.id })
    .where(eq(wishlistItems.id, row.id))
    .returning();
  await checkShareUnlock(ctx.tx, me.id, new Date(ctx.clock.now()));
  changed(ctx, ["wishlist"]);
  return rowToItem(restored ?? row);
};

// POST /wishlist/reorder { ids, wishlistId? } — новый ручной порядок
// вишлиста (без wishlistId — главного): ids — его желания в нужном порядке,
// не упомянутые встают в конец, сохраняя свой порядок (номера новых желаний
// бывают отрицательными — сравниваем парой ключей). Другие вишлисты не
// трогаются.
export const reorderItems: ServerHandler = async (ctx, { body }) => {
  const { ids, wishlistId } = parseInput(ReorderInputSchema, body);
  const me = await lockMe(ctx);
  const list = await resolveList(ctx.tx, me, wishlistId);
  const items = await listItemsOf(ctx.tx, me.id, list);
  const position = new Map(ids.map((id, index) => [id, index]));
  const rank = (item: WishlistItem) => position.get(item.id) ?? ids.length;
  const ordered = [...items].sort(
    (a, b) => rank(a) - rank(b) || a.order - b.order,
  );
  for (const [index, item] of ordered.entries()) {
    if (item.order === index) continue;
    await ctx.tx
      .update(wishlistItems)
      .set({ sortOrder: index })
      .where(eq(wishlistItems.id, item.id));
  }
  changed(ctx, ["wishlist"]);
  return { ok: true };
};

// POST /wishlist/items/:id/move { wishlistId, order? } — переместить: та же
// строка (id, приоритет, вариант, заметка, статус, addedAt) встаёт наверх
// вишлиста-цели; order — «Отменить», вернуть на прежнее место. В цели
// подарок уже есть — слияние (mergeOnMove): остаётся строка цели,
// перемещаемая удаляется. Брони не трогаем: ключ тот же (§2.4). Одна
// транзакция под lockMe.
export const moveItem: ServerHandler = async (ctx, { params, body }) => {
  const input = parseInput(MoveItemInputSchema, body);
  const me = await lockMe(ctx);
  const row = await findItem(ctx.tx, me.id, params.id);
  const lists = await ownListsOf(ctx.tx, me.id);
  const target = findOwnWishlist(lists, input.wishlistId);
  const fromList = listOfRow(lists, row);
  const item = { ...rowToItem(row), wishlistId: fromList.id };
  const from = { wishlistId: fromList.id, order: item.order };
  const targetItems = await listItemsOf(ctx.tx, me.id, target);
  const plan = planMove(item, target.id, targetItems, defaultOf(lists).id);
  let response: MoveItemResponse;
  if (plan.kind === "stay") {
    response = { item, from, merged: false };
  } else if (plan.kind === "merge") {
    const merged = mergeOnMove(plan.target, item);
    await ctx.tx.delete(wishlistItems).where(eq(wishlistItems.id, row.id));
    const [updated] = await ctx.tx
      .update(wishlistItems)
      .set({
        priority: merged.priority,
        note: merged.note ?? null,
        variantChoice: merged.variantChoice ?? null,
      })
      .where(eq(wishlistItems.id, plan.target.id))
      .returning();
    response = {
      item: updated ? rowToItem(updated) : merged,
      from,
      merged: true,
    };
  } else {
    let sortOrder: number;
    if (input.order === undefined) {
      [sortOrder = 0] = ordersOnTop(
        targetItems.map((entry) => entry.order),
        1,
      );
    } else {
      sortOrder = Math.round(input.order);
      await ctx.tx
        .update(wishlistItems)
        .set({ sortOrder: sql`${wishlistItems.sortOrder} + 1` })
        .where(
          and(
            eq(wishlistItems.ownerId, me.id),
            inList(target),
            isNull(wishlistItems.deletedAt),
            gte(wishlistItems.sortOrder, sortOrder),
          ),
        );
    }
    const [updated] = await ctx.tx
      .update(wishlistItems)
      .set({ wishlistId: target.id, sortOrder })
      .where(eq(wishlistItems.id, row.id))
      .returning();
    response = {
      item: rowToItem(updated ?? row),
      from,
      merged: false,
    };
  }
  if (plan.kind !== "stay") {
    // Первое перемещение или копия (§5.5); «Отменить» — тоже перемещение,
    // но шаг у человека уже есть.
    await reachStep(ctx.tx, me.id, "wishlist_item_moved", ctx.clock.now());
    // Желание могло переехать в вишлист, выбранный в Санте.
    await checkSantaMemberWishlist(ctx.tx, me.id, ctx.clock.now());
    changed(ctx, ["wishlist"]);
  }
  return response;
};

// POST /wishlist/items/:id/copy { wishlistId } — копия: новая строка
// наверху вишлиста-цели, активная, с вариантом, заметкой и «Очень хочу»;
// у своего желания — origin_id, бронь одна на все копии (§2.4). В цели
// подарок уже есть — ничего не меняем, alreadyThere.
export const copyItem: ServerHandler = async (ctx, { params, body }) => {
  const input = parseInput(CopyItemInputSchema, body);
  const me = await lockMe(ctx);
  const row = await findItem(ctx.tx, me.id, params.id);
  const target = await ownList(ctx.tx, me.id, input.wishlistId);
  const targetItems = await listItemsOf(ctx.tx, me.id, target);
  const item = rowToItem(row);
  const plan = planCopy(item, targetItems);
  if (plan.kind === "alreadyThere") {
    const response: CopyItemResponse = {
      item: plan.existing,
      alreadyThere: true,
    };
    return response;
  }
  const at = new Date(ctx.clock.now());
  const [order = 0] = ordersOnTop(
    targetItems.map((entry) => entry.order),
    1,
  );
  const copy = makeCopy(item, {
    id: `wi_${nanoid(10)}`,
    addedAt: at.toISOString(),
    order,
    wishlistId: target.id,
  });
  const [inserted] = await ctx.tx
    .insert(wishlistItems)
    .values({
      id: copy.id,
      ownerId: me.id,
      sourceKind: copy.source.kind,
      productId: copy.source.kind === "product" ? copy.source.productId : null,
      custom: copy.source.kind === "custom" ? copy.source.custom : null,
      priority: copy.priority,
      sortOrder: copy.order,
      variantChoice: copy.variantChoice ?? null,
      note: copy.note ?? null,
      status: "active",
      wishlistId: target.id,
      originId: copy.originId ?? null,
      addedAt: at,
    })
    .returning();
  if (!inserted) throw new Error("Копия не записалась");
  // Копия подаренного снова в «Хочу» — разных желаний стало больше.
  await checkShareUnlock(ctx.tx, me.id, at);
  await reachStep(ctx.tx, me.id, "wishlist_item_moved", at.getTime());
  // Копия могла лечь в вишлист, выбранный в Санте.
  await checkSantaMemberWishlist(ctx.tx, me.id, at.getTime());
  changed(ctx, ["wishlist"]);
  const response: CopyItemResponse = {
    item: rowToItem(inserted),
    alreadyThere: false,
  };
  return response;
};

// POST /wishlist/items/:id/given — «Мне это подарили»: желание и все его
// активные копии в других вишлистах уходят во вкладку «Подарили» (решение
// В3, §2.5) с одной записью given и одной меткой closedAt; брони на подарок
// закрываются. Отметить дарителя можно только друга (§4.4). alsoGiven —
// другие отмеченные строки, для тоста «…— и в „Новый год“».
export const markGiven: ServerHandler = async (ctx, { params, body }) => {
  const input = parseInput(GivenInputSchema, body);
  const me = await lockMe(ctx);
  const target = await findItem(ctx.tx, me.id, params.id);
  if (
    input.fromUserId &&
    !(await areFriends(ctx.tx, me.id, input.fromUserId))
  ) {
    throw validation("Подарить мог только друг");
  }
  const key = itemKeyOf(rowToItem(target));
  const lists = await ownListsOf(ctx.tx, me.id);
  const fallback = defaultOf(lists).id;
  const copies = activeCopiesOf(await itemsOf(ctx.tx, me.id), key).filter(
    (item) => item.id !== target.id,
  );
  // Метка закрытия броней этим «подарили» — «Отменить» откроет ровно их и
  // вернёт ровно эти строки (ревью R6): иначе открылись бы и брони прошлого
  // «подарили», и уникальный индекс открытой брони уронил бы запрос в 500.
  const closedAt = new Date(ctx.clock.now());
  const given: NonNullable<WishlistItem["given"]> & { closedAt: string } = {
    ...(input.fromUserId ? { fromUserId: input.fromUserId } : {}),
    ...(input.fromName ? { fromName: input.fromName } : {}),
    at: input.at,
    closedAt: closedAt.toISOString(),
  };
  const rows = await ctx.tx
    .update(wishlistItems)
    .set({ status: "given", given })
    .where(
      inArray(wishlistItems.id, [target.id, ...copies.map((item) => item.id)]),
    )
    .returning();
  const row = rows.find((entry) => entry.id === target.id);
  const closed = await ctx.tx
    .update(reservations)
    .set({ closedAt })
    .where(
      and(
        eq(reservations.ownerRef, me.id),
        eq(reservations.itemKey, key),
        isNull(reservations.closedAt),
      ),
    )
    .returning({ id: reservations.id, reserverId: reservations.reserverId });
  // Исход вишлиста (Q02): подарили то, что бронировали.
  if (closed.length > 0) {
    await reachStep(ctx.tx, me.id, "gift_given_reserved", ctx.clock.now());
  }
  changed(
    ctx,
    ["wishlist", "reservations"],
    closed.map((entry) => entry.reserverId),
  );
  const response: GivenItemResponse = {
    ...rowToItem(row ?? target),
    alsoGiven: copies.map((item) => ({
      id: item.id,
      wishlistId: listIdOf(item, fallback),
    })),
  };
  return response;
};

// POST /wishlist/items/:id/restore — вернуть из «Подарили» в начало своего
// вишлиста, как новое желание; брони не восстанавливаются. Только эта
// строка. { undo: true } — «Отменить» сразу после «Мне это подарили»: все
// строки с меткой того «подарили» встают на прежние места, закрытые им
// брони снова открыты. Тот же подарок, пока он был в «Подарили», снова
// попал в этот вишлист — живое желание уже есть, подаренную строку убираем.
export const restoreItem: ServerHandler = async (ctx, { params, body }) => {
  const { undo = false } = parseInput(RestoreInputSchema, body ?? {});
  const me = await lockMe(ctx);
  const target = await findItem(ctx.tx, me.id, params.id);
  if (target.status !== "given") return rowToItem(target);
  const now = ctx.clock.now();
  const key = itemKeyOf(rowToItem(target));
  const lists = await ownListsOf(ctx.tx, me.id);

  const closedByGiven = (target.given as null | { closedAt?: string })
    ?.closedAt;
  // Копии, отмеченные тем же «подарили»: та же метка и тот же ключ.
  const siblings =
    undo && closedByGiven
      ? (
          await ctx.tx
            .select()
            .from(wishlistItems)
            .where(
              and(
                eq(wishlistItems.ownerId, me.id),
                ne(wishlistItems.id, target.id),
                eq(wishlistItems.status, "given"),
                isNull(wishlistItems.deletedAt),
                sql`${wishlistItems.given}->>'closedAt' = ${closedByGiven}`,
              ),
            )
        ).filter((row) => itemKeyOf(rowToItem(row)) === key)
      : [];
  if (
    undo &&
    closedByGiven &&
    Date.parse(closedByGiven) >= now - UNDELETE_WINDOW_MS
  ) {
    await ctx.tx
      .update(reservations)
      .set({ closedAt: null })
      .where(
        and(
          eq(reservations.ownerRef, me.id),
          eq(reservations.itemKey, key),
          eq(reservations.closedAt, new Date(closedByGiven)),
        ),
      );
  }

  let result: WishlistItem | undefined;
  for (const row of [target, ...siblings]) {
    const list = listOfRow(lists, row);
    const twin = await twinInList(ctx.tx, me.id, list, row);
    if (twin) {
      await ctx.tx.delete(wishlistItems).where(eq(wishlistItems.id, row.id));
      if (row.id === target.id) result = twin;
      continue;
    }
    const [restored] = await ctx.tx
      .update(wishlistItems)
      .set({
        status: "active",
        given: null,
        ...(undo ? {} : { sortOrder: nextOrderInList(me.id, list) }),
      })
      .where(eq(wishlistItems.id, row.id))
      .returning();
    if (row.id === target.id) result = rowToItem(restored ?? row);
  }
  await checkShareUnlock(ctx.tx, me.id, new Date(now));
  changed(ctx, ["wishlist", "reservations"]);
  return result ?? rowToItem(target);
};

// PATCH /wishlist/meta — повод, сообщение, «Не показывать мне даже это».
// Повод дополняет сервер: дату и готовый повод — по своим датам и профилю.
// Повод и сообщение — вишлиста wishlistId (без него — главного),
// «Не показывать мне даже это» — человека (spec §2.1).
export const updateMeta: ServerHandler = async (ctx, { body }) => {
  const patch = parseInput(MetaPatchInputSchema, body);
  const row = await lockMe(ctx);
  const me = rowToUser(row);
  const list = await resolveList(ctx.tx, row, patch.wishlistId);
  const current = listMetaOf(me.id, await readMeta(ctx.tx, me.id), list);
  const next = { ...current };
  if (patch.occasion === null) delete next.occasion;
  else if (patch.occasion) {
    const dates = await datesOf(ctx.tx, me.id);
    next.occasion = normalizeOccasionFrom(
      { birthday: me.birthday, dates },
      patch.occasion,
      ctx.clock.now(),
    );
  }
  if (patch.message !== undefined) {
    const message = patch.message.trim();
    if (message) next.message = message;
    else delete next.message;
  }
  if (patch.hideReservationCount !== undefined) {
    next.hideReservationCount = patch.hideReservationCount;
  }
  await ctx.tx
    .update(wishlists)
    .set({ occasion: next.occasion ?? null, message: next.message ?? null })
    .where(eq(wishlists.id, list.id));
  const values = { hideReservationCount: next.hideReservationCount };
  await ctx.tx
    .insert(wishlistMeta)
    .values({ ownerId: me.id, ...values })
    .onConflictDoUpdate({ target: wishlistMeta.ownerId, set: values });
  changed(ctx, ["wishlist"]);
  return next;
};

// POST /wishlist/given-hint/dismiss { wishlistId? } — «Скрыть» подсказку
// «Возможно, тебе подарили это» для текущего повода этого вишлиста (без
// wishlistId — главного).
export const dismissGivenHint: ServerHandler = async (ctx, { body }) => {
  const { wishlistId } = parseInput(WishlistTargetInputSchema, body ?? {});
  const me = await lockMe(ctx);
  const list = await resolveList(ctx.tx, me, wishlistId);
  const date = rowToWishlist(list).occasion?.date;
  if (date) {
    await ctx.tx
      .update(wishlists)
      .set({ dismissedGivenHintFor: date })
      .where(eq(wishlists.id, list.id));
  }
  changed(ctx, ["wishlist"]);
  return { ok: true };
};
