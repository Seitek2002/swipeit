import {
  ExternalWishlistInputSchema,
  ReservationsQueryInputSchema,
  ReserveInputSchema,
  ShareLinkInputSchema,
  ShareWishlistInputSchema,
  WishlistQueryInputSchema,
} from "@swipeit/core/api/wishlist/inputs";
import type {
  ExternalWishlist,
  FriendWishlistsResponse,
  FriendWishlistSummary,
  GuestWishlist,
  MyReservation,
  Occasion,
  OpenedWishlist,
  Reservation,
  ReservationsView,
  WishlistItem,
} from "@swipeit/core/api/wishlist/types";
import { toDateKey } from "@swipeit/core/format";
import {
  ApiError,
  conflict,
  forbidden,
  nameRequired,
  notFound,
} from "@swipeit/core/errors";
import { visibleMyReservations } from "@swipeit/core/logic/my-reservations";
import { occasionForOthersFrom } from "@swipeit/core/logic/occasion";
import { hashString } from "@swipeit/core/logic/random";
import {
  activeKeysOf,
  assertCanShareWishlist,
  guestListName,
  pickFriendWishlist,
  reservationListOf,
  showListName,
  wishlistDeleted,
  wishlistNotFound,
} from "@swipeit/core/logic/wishlists";
import { parseInput } from "@swipeit/core/parse-input";
import type { RealtimeScope } from "@swipeit/core/realtime/types";
import { decodeWishlist, sharedItemKey } from "@swipeit/core/share-codec";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { nanoid } from "nanoid";

import type { ServerContext, ServerHandler, Tx } from "../../context";
import {
  planParticipants,
  plans,
  reservations,
  santaGames,
  santaMembers,
  users,
  wishlistItems,
  wishlistViews,
} from "../../db/schema";
import { datesOf } from "../dates/handlers";
import { pickShare } from "../pick/handlers";
import { countAnonymous, hasStep, reachStep } from "../funnel/steps";
import { areFriends, makeFriends } from "../friends/handlers";
import { lockMe, readMe, readUser, type UserRow } from "../users/queries";
import {
  itemKeyOf,
  itemsOf,
  listItemsOf,
  ownerReservationInfo,
  readMeta,
} from "../wishlist/queries";
import {
  ensureDefaultList,
  inList,
  metaOf,
  ownListsOf,
  resolveList,
  type WishlistRow,
} from "../wishlists/queries";
import {
  ensureShareLink,
  ensureWishlistLink,
  liveWishlistLinksOf,
  resolveShareLink,
  wishlistOfCode,
  wishlistOfLink,
} from "../share/links";

// Отправка вишлиста короткой ссылкой, гостевой вид, брони и старые длинные
// ссылки (BACKEND.md B08, §4.4, §6). Владелец не узнаёт, кто бронировал
// (§4.6, п. 1): reserver_* не уходит ни в один ответ владельцу, а в событиях
// нет поля by.

// Бронь и снятие — владельцу вишлиста и автору брони (§5). Владелец старой
// длинной ссылки (ext:…) на сервере не живёт — ему некуда.
const changed = (ctx: ServerContext, scope: RealtimeScope[], id: string) =>
  ctx.events.publish({ type: "db:changed", scope, id }, [
    ...(id.startsWith("ext:") ? [] : [id]),
    ctx.userId ?? "",
  ]);

// ── Гостевой вид ─────────────────────────────────────────────────────────

// Желания, которые видят друзья: только активные, «Очень хочу» сверху, без
// повторов по ключу брони (как guestItems мока). Вишлист list, без него —
// «Общий» (spec-multi-wishlists: друзья, Санта и брони пока видят его).
export const guestItemsOf = async (
  tx: Tx,
  ownerId: string,
  list?: WishlistRow,
) => {
  const seen = new Set<string>();
  return (
    await listItemsOf(
      tx,
      ownerId,
      list ?? (await ensureDefaultList(tx, ownerId)),
    )
  )
    .filter((item) => item.status === "active")
    .sort((a, b) =>
      a.priority === b.priority
        ? a.order - b.order
        : a.priority === "top"
          ? -1
          : 1,
    )
    .filter((item) => {
      const key = itemKeyOf(item);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
};

// Повод вишлиста глазами других — только дата и готовый повод: своё
// название значимой даты личное (§4.6, п. 3).
const occasionOfList = async (
  ctx: ServerContext,
  ownerId: string,
  list: WishlistRow,
): Promise<Occasion | undefined> =>
  occasionForOthersFrom(
    await datesOf(ctx.tx, ownerId),
    (await metaOf(ctx.tx, ownerId, list)).occasion,
    ctx.clock.now(),
  );

// Вишлист глазами друга — как GET /users/:id/wishlist мока, плюс фото своих
// желаний (imageKey: ссылка живая, а не снимок). Только этот вишлист:
// желаний других вишлистов здесь нет (spec §3.5). list — какой: название
// гостю показываем, только если showName (у «Общего» — нет, §4.7).
const guestView = async (
  ctx: ServerContext,
  owner: UserRow,
  list?: WishlistRow,
): Promise<GuestWishlist> => {
  const shown = list ?? (await ensureDefaultList(ctx.tx, owner.id));
  const meta = await metaOf(ctx.tx, owner.id, shown);
  const occasion = await occasionOfList(ctx, owner.id, shown);
  return {
    owner: {
      name: owner.name ?? "",
      avatarColor: owner.avatarColor as GuestWishlist["owner"]["avatarColor"],
      userId: owner.id,
      // Пола нет (ux-8 NH02): «для неё / для него» — фильтр ленты, а не пол.
    },
    meta: {
      ...(occasion ? { occasion } : {}),
      ...(meta.message ? { message: meta.message } : {}),
    },
    items: (await guestItemsOf(ctx.tx, owner.id, shown)).map((item) => ({
      key: itemKeyOf(item),
      ...(item.source.kind === "product"
        ? { productId: item.source.productId }
        : { custom: item.source.custom }),
      priority: item.priority,
      ...(item.variantChoice ? { variantChoice: item.variantChoice } : {}),
      ...(item.note ? { note: item.note } : {}),
    })),
    list: { id: shown.id, name: shown.name, showName: showListName(shown) },
  };
};

// Владелец, чей вишлист смотрит друг. Остальным — NOT_FOUND (§4.6, п. 5):
// не говорим даже, что профиль есть.
const friendOwner = async (ctx: ServerContext, id: string | undefined) => {
  const me = await readMe(ctx);
  const owner = await readUser(ctx.tx, id ?? "");
  if (!owner || !(await areFriends(ctx.tx, me.id, owner.id))) {
    throw notFound("Профиль не найден");
  }
  return owner;
};

type ShownList = { count: number; list: WishlistRow };

// Вишлисты владельца, которые видит друг (§2.10, решение владельца В1): с
// хотя бы одним желанием в «Хочу». Пустые — его личное: их названий другу
// не отдаём. Число — как друг их видит (без повторов по ключу брони).
const friendListsOf = async (
  ctx: ServerContext,
  ownerId: string,
): Promise<ShownList[]> => {
  const shown: ShownList[] = [];
  for (const list of await ownListsOf(ctx.tx, ownerId)) {
    const count = (await guestItemsOf(ctx.tx, ownerId, list)).length;
    if (count > 0) shown.push({ list, count });
  }
  return shown;
};

// Какой вишлист друга открыть первым (§2.10): с ближайшей датой повода;
// без дат — «Общий». Даты — как их видит друг (occasionForOthers). Нет
// непустых — null.
const friendOpenList = async (
  ctx: ServerContext,
  ownerId: string,
  shown: readonly ShownList[],
): Promise<null | WishlistRow> => {
  const dated: Array<{
    id: string;
    isDefault: boolean;
    occasion?: Occasion;
    row: WishlistRow;
  }> = [];
  for (const { list } of shown) {
    const occasion = await occasionOfList(ctx, ownerId, list);
    dated.push({
      id: list.id,
      isDefault: list.isDefault,
      ...(occasion ? { occasion } : {}),
      row: list,
    });
  }
  return pickFriendWishlist(dated, toDateKey(ctx.clock.now()))?.row ?? null;
};

// GET /users/:id/wishlist?list= — вишлист друга. Без list — по правилу
// §2.10 (ближайшая дата, иначе «Общий»). Чужой или пустой вишлист —
// NOT_FOUND «Вишлист не найден», как с чужим желанием; «Общий» открывается
// и пустым (как раньше).
export const getUserWishlist: ServerHandler = async (
  ctx,
  { params, query },
) => {
  const { list: listId } = parseInput(WishlistQueryInputSchema, query ?? {});
  const owner = await friendOwner(ctx, params.id);
  const shown = await friendListsOf(ctx, owner.id);
  if (!listId) {
    const open = await friendOpenList(ctx, owner.id, shown);
    return guestView(ctx, owner, open ?? undefined);
  }
  const found =
    shown.find((entry) => entry.list.id === listId)?.list ??
    (await ownListsOf(ctx.tx, owner.id)).find(
      (list) => list.id === listId && list.isDefault,
    );
  if (!found) throw wishlistNotFound();
  return guestView(ctx, owner, found);
};

// GET /users/:id/wishlists — непустые вишлисты друга для ряда в профиле
// (§2.10, §4.9) и какой открыть первым. Какой у друга главный — не
// говорим.
export const getUserWishlists: ServerHandler = async (ctx, { params }) => {
  const owner = await friendOwner(ctx, params.id);
  const shown = await friendListsOf(ctx, owner.id);
  const lists: FriendWishlistSummary[] = [];
  for (const { list, count } of shown) {
    const occasion = await occasionOfList(ctx, owner.id, list);
    lists.push({
      id: list.id,
      name: list.name,
      isDefault: list.isDefault,
      activeCount: count,
      ...(occasion ? { occasion } : {}),
    });
  }
  const open = await friendOpenList(ctx, owner.id, shown);
  const response: FriendWishlistsResponse = {
    lists,
    openId: open?.id ?? null,
  };
  return response;
};

// ── Короткие ссылки ──────────────────────────────────────────────────────

// POST /wishlist/share { wishlistId? } — короткая живая ссылка (§6.2): одна
// на вишлист, повторная отправка даёт её же («Общий», отправленный до 0015,
// — старый код «u_…»). Без wishlistId — «Общий» (старый клиент). Сначала
// порог (он один на человека), потом вишлист — свой и не пустой, потом имя:
// до 5 «Хочу» спрашивать его рано (как в моке).
export const shareWishlist: ServerHandler = async (ctx, { body }) => {
  const input = parseInput(ShareWishlistInputSchema, body ?? {});
  const me = await lockMe(ctx);
  const meta = await readMeta(ctx.tx, me.id);
  if (!meta?.shareUnlockedAt) {
    throw forbidden("Отправить можно после 5 «Хочу»");
  }
  const list = input.wishlistId
    ? await resolveList(ctx.tx, me, input.wishlistId)
    : await ensureDefaultList(ctx.tx, me.id);
  assertCanShareWishlist((await guestItemsOf(ctx.tx, me.id, list)).length);
  if (!me.name) throw nameRequired();
  // Живой ссылки ещё нет — этот вишлист отправляют впервые («Общий» мог
  // уйти и старой ссылкой «u_…»).
  const links = await liveWishlistLinksOf(ctx.tx, me.id);
  const firstOfList =
    !links.has(list.id) && !(list.isDefault && links.has(me.id));
  const link = await ensureWishlistLink(ctx, list);
  const firstShare = await reachStep(
    ctx.tx,
    me.id,
    "wishlist_shared",
    ctx.clock.now(),
  );
  // «Назовут день рождения при отправке» (PRD §7.4; Q03): при первой
  // отправке в профиле есть день рождения; или при первой отправке
  // вишлиста у его повода есть дата (metrics-2 M18: «День рождения» после
  // «Общего» без даты). Шаг — раз на человека.
  const occasion = (await metaOf(ctx.tx, me.id, list)).occasion;
  if ((firstShare && me.birthday) || (firstOfList && occasion?.date)) {
    await reachStep(ctx.tx, me.id, "share_with_birthday", ctx.clock.now());
  }
  // Отправил не «Общий» (spec-multi-wishlists §5.5).
  if (!list.isDefault) {
    await reachStep(ctx.tx, me.id, "wishlist_list_shared", ctx.clock.now());
  }
  // Коэффициент петли (Q01): гость отправил уже свой вишлист.
  if (await hasStep(ctx.tx, me.id, "guest_opened")) {
    await reachStep(ctx.tx, me.id, "guest_shared", ctx.clock.now());
  }
  return link;
};

// Участник плана или игры (организатор — тоже участник).
const isPlanMember = async (tx: Tx, planId: string, userId: string) => {
  const { rows } = await tx.execute<{ found: boolean }>(sql`
    select exists (
      select 1 from ${plans} where id = ${planId} and owner_id = ${userId}
    ) or exists (
      select 1 from ${planParticipants}
      where plan_id = ${planId} and user_id = ${userId}
    ) as found
  `);
  return Boolean(rows[0]?.found);
};

const isSantaMember = async (tx: Tx, gameId: string, userId: string) => {
  const { rows } = await tx.execute<{ found: boolean }>(sql`
    select exists (
      select 1 from ${santaGames} where id = ${gameId} and owner_id = ${userId}
    ) or exists (
      select 1 from ${santaMembers}
      where game_id = ${gameId} and user_id = ${userId}
    ) as found
  `);
  return Boolean(rows[0]?.found);
};

// POST /share-links { kind: plan | santa, targetId } — приглашение короткой
// ссылкой. Звать может участник; остальным — как будто плана нет.
export const createShareLink: ServerHandler = async (ctx, { body }) => {
  const input = parseInput(ShareLinkInputSchema, body);
  const me = await readMe(ctx);
  const member =
    input.kind === "plan"
      ? await isPlanMember(ctx.tx, input.targetId, me.id)
      : await isSantaMember(ctx.tx, input.targetId, me.id);
  if (!member) {
    throw notFound(
      input.kind === "plan" ? "План не найден" : "Игра не найдена",
    );
  }
  return ensureShareLink(ctx, input.kind, input.targetId, me.id);
};

// Бронь посетителя на вишлист владельца за последние сутки (Q07), в том
// числе закрытая «подарили». Снятая бронь удаляется из базы — её не видно.
const FRIEND_AFTER_RESERVATION_MS = 24 * 3600_000;
const reservedRecently = async (
  ctx: ServerContext,
  ownerId: string,
  visitorId: string,
) => {
  const [row] = await ctx.tx
    .select({ id: reservations.id })
    .from(reservations)
    .where(
      and(
        eq(reservations.ownerRef, ownerId),
        eq(reservations.reserverId, visitorId),
        gt(
          reservations.at,
          new Date(ctx.clock.now() - FRIEND_AFTER_RESERVATION_MS),
        ),
      ),
    )
    .limit(1);
  return Boolean(row);
};

// Открыли приглашение в игру (auto-tasks-metrics-3 M22): после OR04 все
// приходят по ссылке, и «вступили из позванных» всегда 100%. Здесь — кто
// открыл и мог не вступить. С профилем — строка «игра × человек» (первое
// открытие) и шаг воронки; организатор своей ссылки не в счёт. Без профиля —
// только число у игры и счётчик дня: id нет. Фоновое перечитывание и
// репетиция открытий не добавляют.
const recordSantaInviteOpen = async (ctx: ServerContext, gameId: string) => {
  if (ctx.isRefetch) return;
  const now = ctx.clock.now();
  if (!ctx.userId) {
    if (ctx.rehearsal) return;
    const opened = await ctx.tx
      .update(santaGames)
      .set({ inviteOpensAnon: sql`${santaGames.inviteOpensAnon} + 1` })
      .where(eq(santaGames.id, gameId))
      .returning({ id: santaGames.id });
    if (opened.length > 0) {
      await countAnonymous(ctx.tx, "santa_invite_opened_anon", now);
    }
    return;
  }
  const visitor = await readUser(ctx.tx, ctx.userId);
  if (!visitor) return;
  const { rows } = await ctx.tx.execute<{ id: string }>(sql`
    insert into santa_invite_opens (game_id, user_id, opened_at)
    select g.id, ${visitor.id}, ${new Date(now)} from santa_games g
    where g.id = ${gameId} and g.owner_id <> ${visitor.id}
    on conflict do nothing
    returning game_id as id
  `);
  if (rows.length > 0) {
    await reachStep(ctx.tx, visitor.id, "santa_invite_opened", now);
  }
};

// GET /share/:code — по виду ссылки (§6.2). Вишлист: открывший с профилем
// становится другом владельцу (§4.3) — в момент открытия, а не брони, чтобы
// новый друг не подсказал владельцу, кто бронировал.
export const getShare: ServerHandler = async (ctx, { params }) => {
  const link = await resolveShareLink(ctx.tx, params.code);
  switch (link.kind) {
    case "wishlist": {
      // «u_…» — «Общий» владельца (ссылки до 0015), «wl_…» — сам вишлист.
      const owner = await readUser(ctx.tx, link.ownerId);
      if (!owner) throw notFound("Ссылка больше не работает");
      // Живая ссылка «wl_…» без вишлиста — его удалили в обход
      // revokeWishlistLinks: как закрытая (§5.2).
      const list = await wishlistOfLink(ctx.tx, link);
      if (!list) throw wishlistDeleted();
      if (ctx.userId && ctx.userId !== owner.id) {
        const visitor = await readUser(ctx.tx, ctx.userId);
        // Воронка: профиль открыл чужой вишлист по ссылке (P09).
        if (visitor) {
          // «Открывал по ссылке» (X03): последнее открытие ссылки этого
          // владельца — и какой это вишлист (spec §3.5).
          const openedAt = new Date(ctx.clock.now());
          await ctx.tx
            .insert(wishlistViews)
            .values({
              viewerId: visitor.id,
              ownerId: owner.id,
              code: params.code ?? "",
              openedAt,
              wishlistId: list.id,
            })
            .onConflictDoUpdate({
              target: [wishlistViews.viewerId, wishlistViews.ownerId],
              set: { code: params.code ?? "", openedAt, wishlistId: list.id },
            });
          await reachStep(ctx.tx, visitor.id, "guest_opened", ctx.clock.now());
          // Ссылка дошла до другого профиля (Q01).
          await reachStep(ctx.tx, owner.id, "share_reached", ctx.clock.now(), {
            skipLocked: true,
          });
        }
        // Только посетитель с именем (ревью R1): безымянного в «Друзьях» не
        // видно, а имя он вписывает в форме брони — и «новый друг»
        // появлялся бы у владельца ровно в момент брони, выдавая, кто
        // бронировал. Безымянному хватает доступа по коду ссылки; другом
        // он станет, открыв ссылку уже с именем.
        // Q07: дружба не выдаёт, кто бронировал. Фоновое перечитывание
        // дружбу не ставит, и бронь на этот вишлист меньше суток назад —
        // тоже: иначе гость без имени бронирует (имя попадает в профиль), а
        // через 30 с перечитывание делало бы его «новым другом» владельца
        // ровно рядом с «+1 бронь».
        if (
          visitor?.name &&
          !ctx.isRefetch &&
          !(await reservedRecently(ctx, owner.id, visitor.id))
        ) {
          await makeFriends(
            ctx.tx,
            owner.id,
            visitor.id,
            "wishlist_link",
            ctx.clock,
          );
        }
      }
      return {
        kind: "wishlist",
        ownerId: owner.id,
        wishlist: await guestView(ctx, owner, list),
      };
    }
    case "plan":
      return { kind: "plan", planId: link.targetId };
    case "santa":
      await recordSantaInviteOpen(ctx, link.targetId);
      return { kind: "santa", gameId: link.targetId };
    default: {
      // «Выбери подарок сам» — ссылка-фильтр и ответ (B09).
      const view = await pickShare(ctx, link);
      if (!view) throw notFound("Ссылка больше не работает");
      return view;
    }
  }
};

// ── Брони ────────────────────────────────────────────────────────────────

// Чей вишлист бронируют. Обычно — id пользователя сервера. Снимок старой
// длинной ссылки без владельца на сервере (id снимка «ew_…» или неизвестный
// серверу userId) — «ext:<id>» (§6.4): такие брони видят гости той же
// ссылки, владелец — нет.
type OwnerRef =
  | { kind: "ext"; ref: string }
  | { kind: "missing" }
  | { kind: "user"; owner: UserRow; ref: string };

// Снимок старой ссылки — только «ew_…» (id снимка) или «ext:…». Любой «u_…»
// — пользователь: нет его на сервере — ответ тот же, что у чужого без
// доступа (ревью R5): иначе по 200 и 403 можно проверять, есть ли такой id.
const ownerRefOf = async (tx: Tx, ownerId: string): Promise<OwnerRef> => {
  if (ownerId.startsWith("ext:")) return { kind: "ext", ref: ownerId };
  if (!ownerId.startsWith("u_")) {
    return { kind: "ext", ref: `ext:${ownerId}` };
  }
  const owner = await readUser(tx, ownerId);
  return owner ? { kind: "user", owner, ref: owner.id } : { kind: "missing" };
};

// Доступ к броням настоящего вишлиста (§4.4, spec §3.5):
// - верный код ссылки — только этот вишлист: по ответу /reservations и по
//   бронированию нельзя узнать, что лежит в других вишлистах владельца;
// - иначе друг — все вишлисты (друг и так видит их в профиле, §2.10);
// - иначе доступа нет.
type ReserveAccess =
  { kind: "friend" } | { kind: "list"; list: WishlistRow } | { kind: "none" };

const reserveAccess = async (
  tx: Tx,
  meId: null | string,
  ownerId: string,
  share: string | undefined,
): Promise<ReserveAccess> => {
  const list = await wishlistOfCode(tx, share, ownerId);
  if (list) return { kind: "list", list };
  if (meId && (await areFriends(tx, meId, ownerId))) return { kind: "friend" };
  return { kind: "none" };
};

// GET /reservations?ownerId&share? — владельцу только количество (сюрприз),
// гостю — какие желания заняты, какое его и что уже подарено, без имён.
// Без доступа — пустой список: не говорим, есть ли такой вишлист.
export const getReservations: ServerHandler = async (ctx, { query }) => {
  const input = parseInput(ReservationsQueryInputSchema, query);
  // Без профиля — гость по короткой ссылке (B15): видит занятое по коду.
  const me = ctx.userId ? await readMe(ctx) : null;
  const target = await ownerRefOf(ctx.tx, input.ownerId);
  if (target.kind === "missing") {
    const view: ReservationsView = { role: "guest", items: [] };
    return view;
  }

  let activeKeys = new Set<string>();
  // Гость по коду — только брони по ключам этого вишлиста; null — все.
  let shownKeys: null | Set<string> = null;
  if (target.kind === "user") {
    if (me && target.owner.id === me.id) {
      // Владельцу — счётчик главного вишлиста, как GET /wishlist без list.
      const list = await resolveList(ctx.tx, me);
      const items = await listItemsOf(ctx.tx, me.id, list);
      const meta = await metaOf(ctx.tx, me.id, list);
      const info = await ownerReservationInfo(
        ctx.tx,
        me.id,
        items,
        meta,
        ctx.clock.now(),
      );
      const view: ReservationsView = {
        role: "owner",
        count: info.reservationCount ?? 0,
      };
      return view;
    }
    const access = await reserveAccess(
      ctx.tx,
      me?.id ?? null,
      target.owner.id,
      input.share,
    );
    if (access.kind === "none") {
      const view: ReservationsView = { role: "guest", items: [] };
      return view;
    }
    if (access.kind === "list") {
      // И «Хочу», и «Подарили» этого вишлиста: «Уже подарено» тому, кто
      // бронировал.
      const items = await listItemsOf(ctx.tx, target.owner.id, access.list);
      shownKeys = new Set(items.map(itemKeyOf));
      activeKeys = activeKeysOf(items);
    } else {
      activeKeys = activeKeysOf(await itemsOf(ctx.tx, target.owner.id));
    }
  }

  const rows = await ctx.tx
    .select({
      id: reservations.id,
      itemKey: reservations.itemKey,
      reserverId: reservations.reserverId,
      closedAt: reservations.closedAt,
    })
    .from(reservations)
    .where(eq(reservations.ownerRef, target.ref));
  // Желание вернули из «Подарили» — закрытая бронь больше не значит «Уже
  // подарено»: желание снова свободно.
  const view: ReservationsView = {
    role: "guest",
    items: rows
      .filter((row) => !shownKeys || shownKeys.has(row.itemKey))
      .filter((row) => !(row.closedAt && activeKeys.has(row.itemKey)))
      .map((row) => ({
        id: row.id,
        itemKey: row.itemKey,
        mine: row.reserverId === me?.id,
        closed: Boolean(row.closedAt),
      })),
  };
  return view;
};

// Ошибка уникального индекса PostgreSQL (23505) — в том числе обёрнутая
// Drizzle.
const isUniqueViolation = (error: unknown): boolean => {
  const value = error as { cause?: unknown; code?: string };
  return (
    value?.code === "23505" ||
    (value?.cause ? isUniqueViolation(value.cause) : false)
  );
};

// POST /reservations — «Забронирую я». Гонку двух броней одного желания
// решает уникальный индекс (§2.6): вторая — CONFLICT. Безымянному профилю
// имя из тела сохраняется и в профиль (§3.1). guestId сервер не принимает:
// автор брони — профиль с токеном.
export const createReservation: ServerHandler = async (ctx, { body }) => {
  const input = parseInput(ReserveInputSchema, body);
  const me = await lockMe(ctx);
  if (input.ownerId === me.id) {
    throw forbidden("Это твой вишлист — бронируют друзья");
  }
  const target = await ownerRefOf(ctx.tx, input.ownerId);
  if (target.kind === "missing") {
    throw forbidden("Бронировать могут только друзья по ссылке");
  }

  if (target.kind === "user") {
    // Подделанная старая ссылка с id настоящего владельца не трогает его
    // вишлист: бронирует только друг или гость по коду (§6.4).
    const access = await reserveAccess(
      ctx.tx,
      me.id,
      target.owner.id,
      input.share,
    );
    if (access.kind === "none") {
      throw forbidden("Бронировать могут только друзья по ссылке");
    }
    // Гость по коду бронирует только желания этого вишлиста: чужой ключ —
    // «Такого желания нет», как будто его нет вовсе (spec §3.5).
    const list = access.kind === "list" ? access.list : null;
    // Живое желание — под FOR SHARE (ревью R2): одновременное «Мне это
    // подарили» дождётся конца брони и закроет её, а бронь, начатая после
    // «подарили», увидит статус given. Без блокировки оставалась открытая
    // бронь на подаренном желании. Ключ своего желания — id исходного: у
    // копии это origin_id (spec §2.4).
    const key = input.itemKey;
    const [active] = await ctx.tx
      .select({ id: wishlistItems.id })
      .from(wishlistItems)
      .where(
        and(
          eq(wishlistItems.ownerId, target.owner.id),
          ...(list ? [inList(list)] : []),
          isNull(wishlistItems.deletedAt),
          eq(wishlistItems.status, "active"),
          key.startsWith("custom:")
            ? sql`coalesce(${wishlistItems.originId}, ${wishlistItems.id}) = ${key.slice("custom:".length)}`
            : eq(wishlistItems.productId, key),
        ),
      )
      .limit(1)
      .for("share");
    if (!active) {
      const items = list
        ? await listItemsOf(ctx.tx, target.owner.id, list)
        : await itemsOf(ctx.tx, target.owner.id);
      if (items.some((entry: WishlistItem) => itemKeyOf(entry) === key)) {
        throw conflict("Это уже подарили");
      }
      throw notFound(list ? "Такого желания нет" : "Желание не найдено");
    }
  }

  // Имя брони — из профиля; безымянный называется в форме брони, и имя
  // остаётся в профиле.
  let name = me.name;
  if (!name) {
    const typed = input.name?.trim();
    if (!typed) throw nameRequired();
    name = typed;
    await ctx.tx.update(users).set({ name }).where(eq(users.id, me.id));
    ctx.events.publish({ type: "db:changed", scope: ["users"], id: me.id }, [
      me.id,
    ]);
  }

  const [taken] = await ctx.tx
    .select()
    .from(reservations)
    .where(
      and(
        eq(reservations.ownerRef, target.ref),
        eq(reservations.itemKey, input.itemKey),
        isNull(reservations.closedAt),
      ),
    )
    .limit(1);
  const toReservation = (
    row: typeof reservations.$inferSelect,
  ): Reservation => ({
    id: row.id,
    ownerId: input.ownerId,
    itemKey: row.itemKey,
    reserver: { userId: row.reserverId, name: row.reserverName },
    at: row.at.toISOString(),
  });
  if (taken?.reserverId === me.id) return toReservation(taken);
  if (taken) throw conflict("Кто-то уже выбрал этот подарок");

  let created: typeof reservations.$inferSelect | undefined;
  try {
    [created] = await ctx.tx
      .insert(reservations)
      .values({
        id: `rs_${nanoid(10)}`,
        ownerRef: target.ref,
        itemKey: input.itemKey,
        reserverId: me.id,
        reserverName: name,
        at: new Date(ctx.clock.now()),
      })
      .returning();
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw conflict("Кто-то уже выбрал этот подарок");
    }
    throw error;
  }
  if (!created) throw new Error("Бронь не записалась");
  await reachStep(ctx.tx, me.id, "reservation_created", ctx.clock.now());
  if (target.kind === "user") {
    await reachStep(
      ctx.tx,
      target.owner.id,
      "reservation_received",
      ctx.clock.now(),
      { skipLocked: true },
    );
  }
  changed(ctx, ["reservations", "wishlist"], target.ref);
  return toReservation(created);
};

// DELETE /reservations/:id — снять свою бронь.
export const deleteReservation: ServerHandler = async (ctx, { params }) => {
  const me = await readMe(ctx);
  const [row] = await ctx.tx
    .select({
      id: reservations.id,
      ownerRef: reservations.ownerRef,
      reserverId: reservations.reserverId,
    })
    .from(reservations)
    .where(eq(reservations.id, params.id ?? ""))
    .limit(1);
  if (!row) throw notFound("Бронь не найдена");
  if (row.reserverId !== me.id) throw forbidden("Это не твоя бронь");
  await ctx.tx.delete(reservations).where(eq(reservations.id, row.id));
  changed(ctx, ["reservations", "wishlist"], row.ownerRef);
  return { ok: true };
};

// ── Старые длинные ссылки (§6.4) ─────────────────────────────────────────

// POST /external-wishlists — разобрать снимок из ссылки и вернуть его. В
// базу не пишем: снимки старых ссылок сервер не хранит.
export const importExternalWishlist: ServerHandler = async (ctx, { body }) => {
  const { encoded } = parseInput(ExternalWishlistInputSchema, body);
  const shared = decodeWishlist(encoded);
  if (!shared) throw new ApiError(400, "VALIDATION", "Ссылка повреждена");
  const external: ExternalWishlist = {
    id: `ew_${hashString(encoded).toString(36)}`,
    owner: shared.owner,
    meta: {
      occasion: shared.occasion,
      message: shared.message,
      // Название и id вишлиста из ссылки-снимка (spec §3.7).
      ...(shared.listName ? { listName: shared.listName } : {}),
      ...(shared.listId ? { listId: shared.listId } : {}),
    },
    items: shared.items.map((item) => ({
      key: sharedItemKey(item),
      productId: item.productId,
      custom: item.custom,
      priority: item.priority,
      variantChoice: item.variantChoice,
      note: item.note,
    })),
    openedAt: new Date(ctx.clock.now()).toISOString(),
  };
  return external;
};

// ── «Я дарю» ─────────────────────────────────────────────────────────────

// GET /me/reservations — свои брони (auto-tasks P02). Брони по старым
// ссылкам (ext:) сервер показать не может: снимков он не хранит — их нет.
// Других бронирующих в ответе нет; повод — как его видят гости.
// GET /me/opened-wishlists — «Открывал по ссылке» (X03): вишлисты не
// друзей, открытые по короткой ссылке, свежие сверху.
// Вишлист, который человек последним открыл по ссылке этого владельца
// (wishlist_views.wishlist_id). Удалили — null. Строка до L06 без
// wishlist_id — «Общий»: тогда отправляли только его.
const viewedListOf = async (
  tx: Tx,
  row: Pick<typeof wishlistViews.$inferSelect, "ownerId" | "wishlistId">,
): Promise<null | WishlistRow> => {
  if (!row.wishlistId) return ensureDefaultList(tx, row.ownerId);
  const lists = await ownListsOf(tx, row.ownerId);
  return lists.find((list) => list.id === row.wishlistId) ?? null;
};

export const getOpenedWishlists: ServerHandler = async (ctx) => {
  const me = await readMe(ctx);
  const rows = await ctx.tx
    .select()
    .from(wishlistViews)
    .where(eq(wishlistViews.viewerId, me.id))
    .orderBy(desc(wishlistViews.openedAt));
  const result: OpenedWishlist[] = [];
  for (const row of rows) {
    if (await areFriends(ctx.tx, me.id, row.ownerId)) continue;
    const owner = await readUser(ctx.tx, row.ownerId);
    if (!owner) continue;
    // «Вишлист Даны — День рождения» (spec §3.5); удалили — строка ведёт
    // на «Этот вишлист удалили» (ссылка закрыта, GET /share — причина
    // WISHLIST_DELETED).
    const list = await viewedListOf(ctx.tx, row);
    const occasion = list ? await occasionOfList(ctx, owner.id, list) : null;
    const listName = list ? guestListName(list) : undefined;
    result.push({
      id: row.code,
      owner: {
        name: owner.name ?? "",
        avatarColor:
          owner.avatarColor as OpenedWishlist["owner"]["avatarColor"],
        userId: owner.id,
      },
      ...(occasion ? { occasion } : {}),
      openedAt: row.openedAt.toISOString(),
      url: `/s/${row.code}`,
      ...(listName ? { listName } : {}),
      ...(list ? {} : { deleted: true }),
    });
  }
  return result;
};

export const getMyReservations: ServerHandler = async (ctx) => {
  const me = await readMe(ctx);
  const now = ctx.clock.now();
  const rows = await ctx.tx
    .select()
    .from(reservations)
    .where(eq(reservations.reserverId, me.id));
  const list: MyReservation[] = [];
  for (const row of rows) {
    if (row.ownerRef.startsWith("ext:")) continue;
    const owner = await readUser(ctx.tx, row.ownerRef);
    if (!owner) continue;
    const ownerItems = await itemsOf(ctx.tx, owner.id);
    const item = ownerItems.find((entry) => itemKeyOf(entry) === row.itemKey);
    if (!item) continue;
    // Не друг — пришёл по ссылке (X03): подпись «по ссылке».
    const byLink = !(await areFriends(ctx.tx, me.id, owner.id));
    // «Вернуться к вишлисту» (spec §3.5): последний открытый по ссылке
    // вишлист владельца ещё жив и в нём есть это желание — его код. Иначе
    // у друга — профиль, у не-друга — строка без ссылки. Ссылку на
    // вишлист, который человеку не отправляли, не выдаём.
    const [view] = await ctx.tx
      .select()
      .from(wishlistViews)
      .where(
        and(
          eq(wishlistViews.viewerId, me.id),
          eq(wishlistViews.ownerId, owner.id),
        ),
      )
      .limit(1);
    const viewed = view ? await viewedListOf(ctx.tx, view) : null;
    const backTo =
      view &&
      viewed &&
      (await listItemsOf(ctx.tx, owner.id, viewed)).some(
        (entry) => itemKeyOf(entry) === row.itemKey,
      )
        ? viewed
        : null;
    // «из вишлиста „День рождения“» (§3.5): вишлист открытой ссылки, иначе
    // у друга — его непустой вишлист с этим желанием. Не-другу других
    // вишлистов не называем.
    let friendLists: null | Array<{
      items: Awaited<ReturnType<typeof listItemsOf>>;
      list: WishlistRow;
    }> = null;
    if (!byLink) {
      friendLists = [];
      for (const { list: shown } of await friendListsOf(ctx, owner.id)) {
        friendLists.push({
          list: shown,
          items: await listItemsOf(ctx.tx, owner.id, shown),
        });
      }
    }
    const from = reservationListOf({
      back: backTo,
      friendLists,
      itemKey: row.itemKey,
    });
    // Повод — того вишлиста, который строка называет; у друга без него —
    // того, где лежит желание (у старых строк без вишлиста — «Общий»).
    // Не-другу без ссылки с этим желанием повода нет: повод чужого ему
    // вишлиста — тоже его содержимое.
    const occasionList =
      backTo ??
      friendLists?.find((entry) => entry.list.id === from?.wishlistId)?.list ??
      (byLink
        ? null
        : ((await ownListsOf(ctx.tx, owner.id)).find(
            (entry) => entry.id === item.wishlistId,
          ) ?? (await ensureDefaultList(ctx.tx, owner.id))));
    const occasion = occasionList
      ? await occasionOfList(ctx, owner.id, occasionList)
      : null;
    list.push({
      id: row.id,
      itemKey: row.itemKey,
      ...(byLink ? { byLink: true } : {}),
      ...(backTo && view ? { wishlistUrl: `/s/${view.code}` } : {}),
      ...from,
      closed: Boolean(row.closedAt),
      ...(row.closedAt ? { closedAt: row.closedAt.toISOString() } : {}),
      at: row.at.toISOString(),
      owner: {
        id: owner.id,
        name: owner.name ?? "",
        avatarColor: owner.avatarColor as MyReservation["owner"]["avatarColor"],
      },
      item:
        item.source.kind === "product"
          ? { productId: item.source.productId }
          : {
              custom: {
                title: item.source.custom.title,
                ...(item.source.custom.priceMin !== undefined
                  ? { priceMin: item.source.custom.priceMin }
                  : {}),
                ...(item.source.custom.priceMax !== undefined
                  ? { priceMax: item.source.custom.priceMax }
                  : {}),
                ...(item.source.custom.url
                  ? { url: item.source.custom.url }
                  : {}),
              },
            },
      ...(occasion ? { occasion } : {}),
    });
  }
  return visibleMyReservations(list, now);
};
