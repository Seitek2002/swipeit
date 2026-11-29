import {
  drawIssueWithInvites,
  repairAfterLeave,
} from "@swipeit/core/logic/draw";
import { occasionForOthersFrom } from "@swipeit/core/logic/occasion";
import {
  AFTER_DRAW_PATCH_MESSAGE,
  lockedAfterDraw,
  newOwnerText,
  termsChangedText,
} from "@swipeit/core/logic/santa-update";
import { countInSantaBudget } from "@swipeit/core/logic/santa-wishlist";
import {
  findOwnWishlist,
  itemKeyOf,
  pickSantaWishlist,
} from "@swipeit/core/logic/wishlists";
import { nanoid } from "nanoid";

import { dative, toDateKey } from "@/shared/lib/format";
import type { BotTrigger } from "@/shared/lib/realtime/types";

import type { Product } from "../../catalog/types";
import type { PlanParticipant } from "../../plans/types";
import { drawAssignments, drawIssueOf } from "../../santa/draw";
import {
  CreateSantaInputSchema,
  HandOverSantaInputSchema,
  JoinSantaInputSchema,
  SantaBoughtInputSchema,
  type SantaGame,
  type SantaGamePublic,
  type SantaMe,
  type SantaMember,
  type SantaSummary,
  type SantaTickResult,
  type SantaView,
  type SantaWard,
  type SantaWardItem,
  SantaWishlistInputSchema,
  UpdateSantaInputSchema,
  boughtIdeaOf,
  withBoughtIdea,
} from "../../santa/types";
import type { User } from "../../users/types";
import type { Wishlist, WishlistItem } from "../../wishlist/types";
import { type Handler, type HandlerContext, nowIso } from "../context";
import type { Db } from "../db";
import { ApiError, isApiError, notFound, validation } from "../errors";
import { defaultListOf, listsOf } from "../wishlists";
import { parseInput, requireNamedUser, requireUser } from "./common";
import { guestItems } from "./guest";

// Тайный Санта — список, создание, вступление, правка до жеребьёвки,
// жеребьёвка (вручную и по дате), конверт и «Я купил подарок» (TECH_SPEC
// §5, §6, §7; DESIGN.md §8.8). Главное правило — чужие пары не видны
// никому: в ответах только свой подопечный и счётчики.

const MAX_MEMBERS = 30;

const forbidden = (message: string) => new ApiError(403, "FORBIDDEN", message);
const conflict = (message: string) => new ApiError(409, "CONFLICT", message);

const findGame = (db: Db, id: string | undefined): SantaGame => {
  const game = db.santaGames[id ?? ""];
  if (!game) throw notFound("Игра не найдена");
  return game;
};

const requireOwner = (game: SantaGame, user: User, message: string) => {
  if (game.ownerId !== user.id) throw forbidden(message);
};

const requireGathering = (game: SantaGame) => {
  if (game.status !== "gathering") {
    throw conflict("Жеребьёвка уже прошла — менять игру нельзя");
  }
};

const requireDrawnParticipant = (game: SantaGame, user: User) => {
  if (!game.participantIds.includes(user.id)) {
    throw forbidden("Ты не участвуешь в этой игре");
  }
  if (game.status !== "drawn") throw conflict("Жеребьёвки ещё не было");
};

// Как в планах: в lan все люди сервера — друзья друг другу и ботам
// (TECH_SPEC §7a), в local — только связи из db.friends.
const isFriend = (ctx: HandlerContext, db: Db, me: string, other: string) =>
  ctx.mode === "lan" || (db.friends[me] ?? []).includes(other);

const unique = (ids: string[]) => [...new Set(ids)];

// ── Вишлист, который видит Санта (spec-multi-wishlists §2.9) ────────

// Выбранный участником в этой игре; не выбран или удалён — «Общий» (на
// сервере так же — FK santa_members.wishlist_id on delete set null).
const santaListOf = (db: Db, game: SantaGame, userId: string): Wishlist => {
  const lists = listsOf(db, userId);
  const chosen = game.memberWishlists?.[userId];
  return lists.find((list) => list.id === chosen) ?? defaultListOf(lists);
};

// Желания, которые видит Санта участника: активные выбранного вишлиста,
// как у гостя по его ссылке. По ним — письмо, статус «вишлист готов» и
// wishesInBudget.
const santaWishesOf = (db: Db, game: SantaGame, userId: string) =>
  guestItems(db, userId, santaListOf(db, game, userId));

// Вишлист при вступлении и создании: явный — только свой (чужой — NOT_FOUND
// «Вишлист не найден»), без него — pickSantaWishlist: «Новый год» по поводу,
// потом по названию, иначе «Общий».
const chooseSantaList = (
  db: Db,
  userId: string,
  wishlistId: string | undefined,
): string => {
  const lists = listsOf(db, userId);
  const list = wishlistId
    ? findOwnWishlist(lists, wishlistId)
    : (pickSantaWishlist(lists) ?? defaultListOf(lists));
  return list.id;
};

const setSantaList = (game: SantaGame, userId: string, wishlistId: string) => {
  game.memberWishlists = { ...game.memberWishlists, [userId]: wishlistId };
};

// SantaMe.wishlist — название только самому участнику. С одним «Общим»
// поля нет: ответ прежний, выбирать нечего (spec §1.1).
const myListOf = (
  db: Db,
  game: SantaGame,
  userId: string,
): Pick<SantaMe, "wishlist"> => {
  if (listsOf(db, userId).length < 2) return {};
  const list = santaListOf(db, game, userId);
  return { wishlist: { id: list.id, name: list.name } };
};

// Все, кто в игре или позван: исключения можно задавать и для тех, кто
// ещё не вступил.
const membersOf = (game: SantaGame) =>
  unique([...game.participantIds, ...game.invitedIds]);

const genderOf = (user: undefined | User) =>
  user?.audience === "male" || user?.audience === "female"
    ? user.audience
    : undefined;

// «Азамату некому дарить» — имя в дательном падеже для текста ошибки.
const describeIn = (db: Db) => (id: string) => {
  const user = db.users[id];
  return user?.name ? dative(user.name, genderOf(user)) : "Кому-то";
};

const profileOf = ({
  id,
  name,
  avatarColor,
  isBot,
}: User): PlanParticipant => ({ id, name: name ?? "", avatarColor, isBot });

// Организатор — первым, остальные по порядку вступления: после «Передать
// роль» (S04) он может быть не первым вступившим.
const ownerFirst = (game: SantaGame) => [
  ...membersOf(game).filter((id) => id === game.ownerId),
  ...membersOf(game).filter((id) => id !== game.ownerId),
];

// Гостю (превью по ссылке, X07) — только профиль и joined (S05): готов ли
// чей-то вишлист и кто вскрыл письмо, знать ему незачем.
// hasWishlist — есть хотя бы одно активное желание, wishesInBudget —
// сколько их в бюджете игры (core santa-wishlist, Z03), как на сервере.
const memberList = (
  db: Db,
  game: SantaGame,
  role: SantaView["role"],
  products: Map<string, Product>,
): SantaMember[] =>
  ownerFirst(game)
    .map((id) => db.users[id])
    .filter((user): user is User => Boolean(user))
    .map((user) => {
      const joined = game.participantIds.includes(user.id);
      if (role === "guest") return { ...profileOf(user), joined };
      // Статус — по вишлисту, который увидит Санта (§2.9).
      const wishes = santaWishesOf(db, game, user.id);
      return {
        ...profileOf(user),
        hasWishlist: wishes.length > 0,
        joined,
        opened: game.openedIds.includes(user.id),
        wishesInBudget: countInSantaBudget(
          wishes.map((item) => priceOf(guestItemView(item), products).min),
          game.budget,
        ),
      };
    });

// Наружу — только перечисленные поля: новое поле игры не утечёт к
// клиенту, пока его не добавят сюда явно. Исключения — только
// организатору (S05): участнику, позванному и гостю по ссылке они
// рассказали бы о людях и сузили бы, кто твой Санта.
const publicOf = (
  game: SantaGame,
  role: SantaView["role"],
): SantaGamePublic => ({
  id: game.id,
  title: game.title,
  ownerId: game.ownerId,
  budget: game.budget,
  exchangeDate: game.exchangeDate,
  ...(game.drawAt ? { drawAt: game.drawAt } : {}),
  status: game.status,
  participantIds: game.participantIds,
  invitedIds: game.invitedIds,
  exclusions: role === "owner" ? game.exclusions : [],
  ...(game.drawnAt ? { drawnAt: game.drawnAt } : {}),
  createdAt: game.createdAt,
});

const roleOf = (game: SantaGame, userId: string): SantaView["role"] => {
  if (game.ownerId === userId) return "owner";
  if (game.participantIds.includes(userId)) return "participant";
  if (game.invitedIds.includes(userId)) return "invited";
  return "guest";
};

const envelopeOf = (game: SantaGame, userId: string) =>
  game.status !== "drawn"
    ? "sealed"
    : game.openedIds.includes(userId)
      ? "opened"
      : "ready";

// Цена желания: у товара — из каталога, у своего — что указал владелец.
const priceOf = (
  item: {
    custom?: { priceMax?: number; priceMin?: number };
    productId?: string;
  },
  products: Map<string, Product>,
) => {
  const product = item.productId ? products.get(item.productId) : undefined;
  if (product) return { min: product.priceMin, max: product.priceMax };
  const min = item.custom?.priceMin ?? item.custom?.priceMax;
  const max = item.custom?.priceMax ?? item.custom?.priceMin;
  return { min: min ?? null, max: max ?? null };
};

// Желание в гостевом виде — как в GET /users/:id/wishlist: те же
// компоненты вишлиста друга показывают и вишлист подопечного.
const guestItemView = (
  item: WishlistItem,
): Omit<SantaWardItem, "overBudget" | "priceMax" | "priceMin"> => ({
  key: itemKeyOf(item),
  productId: item.source.kind === "product" ? item.source.productId : undefined,
  custom:
    item.source.kind === "custom"
      ? {
          title: item.source.custom.title,
          priceMin: item.source.custom.priceMin,
          priceMax: item.source.custom.priceMax,
          url: item.source.custom.url,
        }
      : undefined,
  priority: item.priority,
  variantChoice: item.variantChoice,
  note: item.note,
});

// Подопечный с вишлистом — только активные желания, как у гостя (T11).
const wardOf = (
  db: Db,
  game: SantaGame,
  wardId: string,
  products: Map<string, Product>,
  now: number,
  santaId: string,
): null | SantaWard => {
  const ward = db.users[wardId];
  if (!ward) return null;
  // Выбранный вишлист подопечного (§2.9): его желания, повод и сообщение.
  // Названия Санта не видит — подопечный назвал вишлист для себя (§4.8).
  const list = santaListOf(db, game, wardId);
  // Открытые брони на вишлист подопечного (X02): ключ → кто бронировал.
  const reservers = new Map(
    db.reservations
      .filter((entry) => entry.ownerId === wardId && !entry.closedAt)
      .map((entry) => [entry.itemKey, entry.reserver.userId]),
  );
  const shown = santaWishesOf(db, game, wardId);
  // «Ты купил: …» остаётся в письме, даже если подопечный сменил вишлист и
  // купленного в новом нет (§5.3): бронь — Санты, желание он уже видел.
  const shownKeys = new Set(shown.map(itemKeyOf));
  const boughtElsewhere = new Map<string, WishlistItem>();
  for (const item of db.wishlistItems[wardId] ?? []) {
    const key = itemKeyOf(item);
    if (item.status !== "active" || shownKeys.has(key)) continue;
    if (reservers.get(key) === santaId && !boughtElsewhere.has(key)) {
      boughtElsewhere.set(key, item);
    }
  }
  const wishlist = [...shown, ...boughtElsewhere.values()]
    .map((source): SantaWardItem => {
      const item = guestItemView(source);
      const price = priceOf(item, products);
      const reserver = reservers.get(item.key);
      return {
        ...item,
        priceMin: price.min,
        priceMax: price.max,
        overBudget: price.min !== null && price.min > game.budget,
        ...(reserver === santaId ? { reservedByMe: true } : {}),
        ...(reserver && reserver !== santaId ? { reserved: true } : {}),
        // Купил не из выбранного сейчас (OR07) — в письме отдельно сверху.
        ...(shownKeys.has(item.key) ? {} : { outsideList: true }),
      };
    })
    // Уже выбранное друзьями — вниз (X02); порядок остального — прежний.
    .sort((a, b) => Number(Boolean(a.reserved)) - Number(Boolean(b.reserved)));
  return {
    ...profileOf(ward),
    // Кому подарок (OS02) — для идей из каталога; только его Санте.
    audience: ward.audience,
    // Даты подопечного личные: Санте — только дата и готовый повод.
    // Как у гостя по ссылке: ближайшее наступление, а не сохранённая дата.
    occasion: occasionForOthersFrom(
      db.importantDates[wardId] ?? [],
      list.occasion,
      now,
    ),
    message: list.message,
    wishlist,
    overBudgetCount: wishlist.filter(
      (item) => item.overBudget && !item.outsideList,
    ).length,
    // Сменил вишлист после жеребьёвки (OR07) — только дата.
    ...(game.memberWishlistsChangedAt?.[wardId]
      ? { listUpdatedAt: game.memberWishlistsChangedAt[wardId] }
      : {}),
  };
};

const drawIssue = (db: Db, game: SantaGame) =>
  game.status === "drawn"
    ? null
    : drawIssueWithInvites(
        game.participantIds,
        game.invitedIds,
        game.exclusions,
        describeIn(db),
        (id) => db.users[id]?.name ?? "кто-то",
      );

// Купленная идея из письма (T32) — только самому Санте и только при
// отметке «Купил».
const boughtIdeaFor = (game: SantaGame, userId: string) => {
  const productId = game.boughtIds.includes(userId)
    ? game.boughtIdeas?.[userId]
    : undefined;
  return productId ? { ideaProductId: productId } : {};
};

const viewOf = (
  db: Db,
  game: SantaGame,
  userId: string,
  products: Map<string, Product>,
  now: number,
): SantaView => {
  const joined = game.participantIds.includes(userId);
  const wardId = game.assignments?.[userId];
  const role = roleOf(game, userId);
  // Причина неудачи и drawIssue называют людей из исключений — только
  // организатору (S05). Отметку «не прошла» видят все.
  const owner = role === "owner";
  return {
    game: publicOf(game, role),
    members: memberList(db, game, role, products),
    role,
    me: joined
      ? {
          envelope: envelopeOf(game, userId),
          bought: game.boughtIds.includes(userId),
          ...boughtIdeaFor(game, userId),
          ward:
            game.status === "drawn" && wardId
              ? wardOf(db, game, wardId, products, now, userId)
              : null,
          ...myListOf(db, game, userId),
        }
      : null,
    boughtCount: game.boughtIds.length,
    openedCount: game.openedIds.length,
    // Убрали меня (Z01) — только мне.
    ...((game.removedIds ?? []).includes(userId) ? { removed: true } : {}),
    drawIssue: owner ? drawIssue(db, game) : null,
    drawFailed: game.drawFailed
      ? owner
        ? game.drawFailed
        : { at: game.drawFailed.at }
      : null,
  };
};

const summaryOf = (
  db: Db,
  game: SantaGame,
  userId: string,
  products: Map<string, Product>,
  now: number,
): SantaSummary => {
  const view = viewOf(db, game, userId, products, now);
  const wardId = game.assignments?.[userId];
  const ward = wardId ? db.users[wardId] : undefined;
  return {
    ...view,
    me: view.me
      ? {
          envelope: view.me.envelope,
          bought: view.me.bought,
          ward: view.me.envelope === "opened" && ward ? profileOf(ward) : null,
          // Свой выбранный вишлист — как в SantaView, только себе (OR01):
          // по нему считает подсказка «Собери вишлист» и карточка игры.
          ...(view.me.wishlist ? { wishlist: view.me.wishlist } : {}),
        }
      : null,
  };
};

const productMap = async (ctx: HandlerContext) =>
  new Map((await ctx.catalog.products()).map((p) => [p.id, p]));

const changed = (ctx: HandlerContext, gameId: string) =>
  ctx.realtime.publish({
    type: "db:changed",
    scope: ["santa"],
    id: gameId,
    by: ctx.userId ?? "",
  });

// Триггер для ботов (TECH_SPEC §7): id — игра, by — кто сделал.
const trigger = (ctx: HandlerContext, name: BotTrigger, gameId: string) =>
  ctx.realtime.publish({
    type: "trigger",
    name,
    id: gameId,
    by: ctx.userId ?? "",
  });

// Даты игры по часам сервера (с перемоткой): обмен — не в прошлом,
// жеребьёвка — в будущем и не позже дня обмена.
const checkDates = (
  ctx: HandlerContext,
  exchangeDate: string,
  drawAt: string | undefined,
) => {
  const now = ctx.clock.now();
  if (exchangeDate < toDateKey(now)) {
    throw validation("Дата обмена уже прошла");
  }
  if (drawAt === undefined) return;
  const at = Date.parse(drawAt);
  if (at <= now) throw validation("Дата жеребьёвки уже прошла");
  if (toDateKey(at) > exchangeDate) {
    throw validation("Жеребьёвка должна пройти до обмена подарками");
  }
};

// Исключения: оба — в игре или позваны, не сам с собой, без повторов
// (пара [A, B] и [B, A] — одна и та же).
const normalizeExclusions = (
  game: SantaGame,
  exclusions: Array<[string, string]>,
): Array<[string, string]> => {
  const members = new Set(membersOf(game));
  const seen = new Set<string>();
  const result: Array<[string, string]> = [];
  for (const [a, b] of exclusions) {
    if (a === b) throw validation("Человек и так не дарит сам себе");
    if (!members.has(a) || !members.has(b)) {
      throw validation("В исключениях — тот, кого нет в игре");
    }
    const key = a < b ? `${a}\n${b}` : `${b}\n${a}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push([a, b]);
  }
  return result;
};

// Невозможные исключения — ошибка сразу, до жеребьёвки (TASKS T17): по
// всем, кто в игре или позван. Если вступят не все, жеребьёвка проверит
// ещё раз по тем, кто вступил.
const checkExclusionsPossible = (db: Db, game: SantaGame) => {
  const members = membersOf(game);
  if (members.length < 3) return;
  const issue = drawIssueOf(members, game.exclusions, describeIn(db));
  if (issue) throw conflict(issue);
};

// GET /santa — мои игры (участвую или позван), новые сверху.
export const listSantaGames: Handler = async (ctx) => {
  const products = await productMap(ctx);
  const db = await ctx.db.read();
  const user = requireUser(ctx, db);
  // reverse — при равном времени новее та, что добавлена позже; sort
  // стабильный.
  return Object.values(db.santaGames)
    .reverse()
    .filter((game) => membersOf(game).includes(user.id))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((game) => summaryOf(db, game, user.id, products, ctx.clock.now()));
};

// GET /santa/:id — игра глазами пользователя запроса. Открыть может любой:
// экран приглашения /santa/join/?id= показывает игру до вступления. Своя
// пара — только участнику; «Смотреть как» работает, потому что меняет
// пользователя запроса.
export const getSantaGame: Handler = async (ctx, { params }) => {
  const products = await productMap(ctx);
  const db = await ctx.db.read();
  // Гость без профиля по приглашению (X07): роль guest, «моего» нет.
  const userId = ctx.userId && db.users[ctx.userId] ? ctx.userId : "";
  return viewOf(db, findGame(db, params.id), userId, products, ctx.clock.now());
};

// POST /santa — новая игра. Организатор вступил сразу, друзья — «позваны»:
// боты вступают сами через 2–10 с (santa:created), люди — по кнопке или
// ссылке.
export const createSantaGame: Handler = async (ctx, { body }) => {
  const input = parseInput(CreateSantaInputSchema, body);
  const drawAt = input.drawMode === "date" ? input.drawAt : undefined;
  checkDates(ctx, input.exchangeDate, drawAt);
  const products = await productMap(ctx);
  const view = await ctx.db.write((db): SantaView => {
    // Имя участника — на конверте Санты: без него игру не начать.
    const owner = requireNamedUser(ctx, db);
    const invited = unique(input.participantIds).filter(
      (id) => id !== owner.id,
    );
    for (const id of invited) {
      // Безымянного никто не узнает — в списке друзей его нет (§7a).
      const friend = db.users[id];
      if (!friend || !friend.name) throw validation("Такого друга нет");
      if (!isFriend(ctx, db, owner.id, id)) {
        throw validation(
          "Позвать можно только друзей — остальным отправь ссылку",
        );
      }
    }
    const game: SantaGame = {
      id: `sg_${nanoid(10)}`,
      title: input.title,
      ownerId: owner.id,
      budget: input.budget,
      exchangeDate: input.exchangeDate,
      ...(drawAt ? { drawAt } : {}),
      status: "gathering",
      participantIds: [owner.id],
      invitedIds: invited,
      exclusions: [],
      openedIds: [],
      boughtIds: [],
      removedIds: [],
      createdAt: nowIso(ctx.clock),
    };
    game.exclusions = normalizeExclusions(game, input.exclusions);
    checkExclusionsPossible(db, game);
    // Организатор тоже участник: какой вишлист увидит его Санта (§2.9).
    setSantaList(
      game,
      owner.id,
      chooseSantaList(db, owner.id, input.wishlistId),
    );
    db.santaGames[game.id] = game;
    return viewOf(db, game, owner.id, products, ctx.clock.now());
  });
  changed(ctx, view.game.id);
  trigger(ctx, "santa:created", view.game.id);
  return view;
};

// Люди-участники, кроме организатора: тосты боты не читают.
const notifyOthers = (db: Db, game: SantaGame) =>
  game.participantIds.filter((id) => {
    const user = db.users[id];
    return id !== game.ownerId && user !== undefined && !user.isBot;
  });

// PATCH /santa/:id — название, бюджет, даты, исключения: только
// организатор (TECH_SPEC §6). До жеребьёвки — всё, после — только дата
// обмена (R03: праздник перенесли). Бюджет или дата обмена поменялись —
// участникам тост.
export const updateSantaGame: Handler = async (ctx, { params, body }) => {
  const patch = parseInput(UpdateSantaInputSchema, body);
  const products = await productMap(ctx);
  const { notice, notify, view } = await ctx.db.write((db) => {
    const user = requireUser(ctx, db);
    const game = findGame(db, params.id);
    requireOwner(game, user, "Менять игру может только организатор");
    const before = { ...game };
    const result = () => ({
      notice: termsChangedText(before, game),
      notify: notifyOthers(db, game),
      view: viewOf(db, game, user.id, products, ctx.clock.now()),
    });
    if (game.status === "drawn") {
      if (lockedAfterDraw(patch)) throw conflict(AFTER_DRAW_PATCH_MESSAGE);
      if (patch.exchangeDate !== undefined) {
        checkDates(ctx, patch.exchangeDate, undefined);
        game.exchangeDate = patch.exchangeDate;
      }
      return result();
    }
    // Игра изменилась — жеребьёвку по дате можно попробовать снова (R08).
    delete game.drawFailed;
    if (patch.title !== undefined) game.title = patch.title;
    if (patch.budget !== undefined) game.budget = patch.budget;
    const exchangeDate = patch.exchangeDate ?? game.exchangeDate;
    let drawAt = game.drawAt;
    if (patch.drawMode === "manual") drawAt = undefined;
    else if (patch.drawAt !== undefined) drawAt = patch.drawAt;
    // Даты проверяем, только если их меняли: старая дата жеребьёвки могла
    // пройти, пока игра ждала (тогда её проведёт планировщик).
    if (
      patch.exchangeDate !== undefined ||
      patch.drawAt !== undefined ||
      patch.drawMode !== undefined
    ) {
      checkDates(ctx, exchangeDate, drawAt);
    }
    game.exchangeDate = exchangeDate;
    if (drawAt) game.drawAt = drawAt;
    else delete game.drawAt;
    if (patch.exclusions !== undefined) {
      game.exclusions = normalizeExclusions(game, patch.exclusions);
      checkExclusionsPossible(db, game);
    }
    return result();
  });
  changed(ctx, view.game.id);
  if (notice) {
    for (const forUserId of notify) {
      ctx.realtime.publish({ type: "toast", text: notice, forUserId });
    }
  }
  return view;
};

// POST /santa/:id/join — вступить: позванный по кнопке или кто угодно по
// ссылке /santa/join/?id= (TECH_SPEC §8). Только до жеребьёвки. Повторное
// вступление ничего не меняет — и вишлист тоже: его меняют через
// POST /santa/:id/wishlist. { wishlistId? } — какой вишлист увидит мой Санта
// (§2.9), без него — pickSantaWishlist.
export const joinSantaGame: Handler = async (ctx, { params, body }) => {
  const { wishlistId } = parseInput(JoinSantaInputSchema, body ?? {});
  const products = await productMap(ctx);
  const { joined, view } = await ctx.db.write((db) => {
    // Сначала — есть ли игра: на битую ссылку имя спрашивать незачем.
    const game = findGame(db, params.id);
    const user = requireNamedUser(ctx, db);
    const already = game.participantIds.includes(user.id);
    if (!already) {
      if (game.status !== "gathering") {
        throw conflict("Жеребьёвка уже прошла — вступить нельзя");
      }
      if ((game.removedIds ?? []).includes(user.id)) {
        throw conflict("Организатор убрал тебя из этой игры");
      }
      if (game.participantIds.length >= MAX_MEMBERS) {
        throw conflict("В игре уже 30 человек — больше нельзя");
      }
      const listId = chooseSantaList(db, user.id, wishlistId);
      game.participantIds.push(user.id);
      game.invitedIds = game.invitedIds.filter((id) => id !== user.id);
      setSantaList(game, user.id, listId);
      // Вступил ещё один — жеребьёвка по дате пробуется снова (R08).
      delete game.drawFailed;
    }
    return {
      joined: !already,
      view: viewOf(db, game, user.id, products, ctx.clock.now()),
    };
  });
  if (joined) changed(ctx, view.game.id);
  return view;
};

// Убрать человека из игры до жеребьёвки (Q05): из вступивших, позванных и
// исключений. Невозможные после этого исключения игру не блокируют —
// drawIssue объяснит, что не так. Состав изменился — жеребьёвка по дате
// пробуется снова (R08).
const dropMember = (game: SantaGame, userId: string) => {
  delete game.drawFailed;
  // Выбор вишлиста уходит вместе с человеком: вступит снова — выберет заново.
  game.memberWishlists = Object.fromEntries(
    Object.entries(game.memberWishlists ?? {}).filter(([id]) => id !== userId),
  );
  game.participantIds = game.participantIds.filter((id) => id !== userId);
  game.invitedIds = game.invitedIds.filter((id) => id !== userId);
  game.exclusions = game.exclusions.filter(
    ([a, b]) => a !== userId && b !== userId,
  );
};

// POST /santa/:id/leave — «Выйти из игры» (auto-tasks-pm-2 Q05): участник
// или позванный, не организатор, только до жеребьёвки. Повтор ничего не
// меняет.
export const leaveSantaGame: Handler = async (ctx, { params }) => {
  const products = await productMap(ctx);
  const result = await ctx.db.write((db) => {
    const user = requireUser(ctx, db);
    const game = findGame(db, params.id);
    if (!membersOf(game).includes(user.id)) {
      return {
        changed: false,
        view: viewOf(db, game, user.id, products, ctx.clock.now()),
      };
    }
    if (game.ownerId === user.id) {
      throw forbidden("Организатор не может выйти из игры");
    }
    if (game.status !== "gathering") {
      throw conflict("Жеребьёвка уже прошла — выйти нельзя");
    }
    dropMember(game, user.id);
    return {
      changed: true,
      view: viewOf(db, game, user.id, products, ctx.clock.now()),
    };
  });
  if (result.changed) changed(ctx, result.view.game.id);
  return result.view;
};

// DELETE /santa/:id/members/:userId — «Убрать из игры» (Q05): организатор,
// до жеребьёвки. Убранный снова вступить не может.
export const removeSantaMember: Handler = async (ctx, { params }) => {
  const products = await productMap(ctx);
  const target = params.userId ?? "";
  const result = await ctx.db.write((db) => {
    const user = requireUser(ctx, db);
    const game = findGame(db, params.id);
    requireOwner(game, user, "Убрать участника может только организатор");
    if (target === game.ownerId) throw validation("Себя убрать нельзя");
    if (!membersOf(game).includes(target))
      throw notFound("Такого участника нет");
    // После жеребьёвки (R05) — пары чинятся тем же правилом, что на сервере
    // при удалении профиля: Санта ушедшего дарит его подопечному.
    const drawn = game.status === "drawn";
    let rewired: null | string = null;
    if (drawn) {
      if (game.participantIds.length - 1 < 3) {
        throw conflict("Останется меньше троих — проще провести игру заново");
      }
      const repair = repairAfterLeave(game.assignments ?? {}, target);
      game.assignments = repair.assignments;
      rewired = repair.rewired;
      // Новое письмо — снова запечатано, «куплен» снят.
      for (const id of [repair.rewired, repair.orphaned]) {
        if (!id) continue;
        game.boughtIds = game.boughtIds.filter((entry) => entry !== id);
        game.boughtIdeas = withBoughtIdea(game.boughtIdeas, id, null);
        if (id === repair.rewired) {
          game.openedIds = game.openedIds.filter((entry) => entry !== id);
        }
      }
      game.openedIds = game.openedIds.filter((id) => id !== target);
      game.boughtIds = game.boughtIds.filter((id) => id !== target);
      game.boughtIdeas = withBoughtIdea(game.boughtIdeas, target, null);
    }
    dropMember(game, target);
    game.removedIds = unique([...(game.removedIds ?? []), target]);
    return {
      drawn,
      rewired,
      title: game.title,
      view: viewOf(db, game, user.id, products, ctx.clock.now()),
    };
  });
  changed(ctx, result.view.game.id);
  if (result.drawn) {
    if (result.rewired) {
      ctx.realtime.publish({
        type: "toast",
        text: "Твой подопечный вышел из игры — открой новое письмо",
        forUserId: result.rewired,
      });
    }
    ctx.realtime.publish({
      type: "toast",
      text: `Организатор убрал тебя из игры «${result.title}»`,
      forUserId: target,
    });
  }
  return result.view;
};

// POST /santa/:id/owner { userId } — «Передать роль организатора» (S04): до
// и после жеребьёвки. Только организатор и только вступившему. Пары не
// меняются, и новый организатор их не видит: роль даёт право вести игру
// (жеребьёвка, условия, «Убрать»), но не читать чужие письма. Прежний
// организатор становится участником — до жеребьёвки может и выйти.
export const handOverSantaGame: Handler = async (ctx, { params, body }) => {
  const { userId: target } = parseInput(HandOverSantaInputSchema, body ?? {});
  const products = await productMap(ctx);
  const result = await ctx.db.write((db) => {
    const user = requireUser(ctx, db);
    const game = findGame(db, params.id);
    requireOwner(game, user, "Передать игру может только организатор");
    if (target === user.id) throw validation("Ты уже организатор этой игры");
    if (!game.participantIds.includes(target) || !db.users[target]) {
      throw validation("Передать игру можно только тому, кто в ней");
    }
    game.ownerId = target;
    return {
      title: game.title,
      view: viewOf(db, game, user.id, products, ctx.clock.now()),
    };
  });
  changed(ctx, result.view.game.id);
  // Тост Q04 — только новому (во вкладке «Смотреть как» его увидят и у
  // бота); остальные просто перечитывают игру.
  ctx.realtime.publish({
    type: "toast",
    text: newOwnerText(result.title),
    forUserId: target,
  });
  return result.view;
};

// POST /santa/:id/wishlist { wishlistId } — сменить свой вишлист в игре
// (spec §2.9, §5.3): только вступивший, до и после жеребьёвки — Санта сразу
// видит новый (событие santa → перечитать). Вишлист — только свой (чужой —
// NOT_FOUND). Тот же — ничего не меняет.
export const setSantaWishlist: Handler = async (ctx, { params, body }) => {
  const { wishlistId } = parseInput(SantaWishlistInputSchema, body ?? {});
  const products = await productMap(ctx);
  const result = await ctx.db.write((db) => {
    const user = requireUser(ctx, db);
    const game = findGame(db, params.id);
    if (!game.participantIds.includes(user.id)) {
      throw forbidden("Ты не участвуешь в этой игре");
    }
    const list = findOwnWishlist(listsOf(db, user.id), wishlistId);
    const before = santaListOf(db, game, user.id).id;
    setSantaList(game, user.id, list.id);
    // После жеребьёвки письмо Санты меняется — в нём «Вишлист обновлён
    // <дата>» (OR07).
    if (before !== list.id && game.status === "drawn") {
      game.memberWishlistsChangedAt = {
        ...game.memberWishlistsChangedAt,
        [user.id]: nowIso(ctx.clock),
      };
    }
    return {
      changed: before !== list.id,
      view: viewOf(db, game, user.id, products, ctx.clock.now()),
    };
  });
  if (result.changed) changed(ctx, result.view.game.id);
  return result.view;
};

// Сама жеребьёвка — общая для кнопки организатора и планировщика. Пары —
// только среди вступивших; кто так и не вступил, из игры выбывает.
const performDraw = (ctx: HandlerContext, db: Db, game: SantaGame) => {
  game.assignments = drawAssignments(
    game.participantIds,
    game.exclusions,
    ctx.random,
    describeIn(db),
  );
  game.status = "drawn";
  game.drawnAt = nowIso(ctx.clock);
  game.invitedIds = [];
  // Провели вручную после неудачи по дате — отметка больше не нужна (R08).
  delete game.drawFailed;
};

// POST /santa/:id/draw — «Провести жеребьёвку»: только организатор
// (TECH_SPEC §6). Невозможно (меньше 3, исключения) — CONFLICT с текстом
// для экрана, игра не меняется.
export const drawSantaGame: Handler = async (ctx, { params }) => {
  const products = await productMap(ctx);
  const view = await ctx.db.write((db) => {
    const user = requireUser(ctx, db);
    const game = findGame(db, params.id);
    requireOwner(game, user, "Жеребьёвку проводит организатор");
    requireGathering(game);
    performDraw(ctx, db, game);
    return viewOf(db, game, user.id, products, ctx.clock.now());
  });
  changed(ctx, view.game.id);
  trigger(ctx, "santa:drawn", view.game.id);
  return view;
};

// POST /santa/:id/open — вскрыл конверт. Состояние opened сохраняется:
// второй раз конверт уже открыт. Повторный вызов ничего не меняет.
export const openSantaEnvelope: Handler = async (ctx, { params }) => {
  const products = await productMap(ctx);
  const { opened, view } = await ctx.db.write((db) => {
    const user = requireUser(ctx, db);
    const game = findGame(db, params.id);
    requireDrawnParticipant(game, user);
    const already = game.openedIds.includes(user.id);
    if (!already) game.openedIds.push(user.id);
    return {
      opened: !already,
      view: viewOf(db, game, user.id, products, ctx.clock.now()),
    };
  });
  if (opened) changed(ctx, view.game.id);
  return view;
};

// POST /santa/:id/bought { bought?: boolean, itemKey?, ideaProductId? } —
// «Я купил подарок», смена покупки и снять отметку (Y05). Сначала — вскрыть
// конверт: покупать, не зная кому, нечего. ideaProductId — идея из письма
// (T32): «Другое» без брони, только id каталога; видит её только сам Санта.
//
// Бронь Санты (X02) — его открытая бронь на вишлисте подопечного. Ровно
// одна: сменил покупку — бронь переезжает на новое желание, «Другое» или
// снял отметку — бронь снимается, и друзья подопечного снова могут это
// подарить.
export const setSantaBought: Handler = async (ctx, { params, body }) => {
  const input = parseInput(SantaBoughtInputSchema, body ?? {});
  const { bought, itemKey } = input;
  const products = await productMap(ctx);
  const idea = boughtIdeaOf(input);
  if (idea && !products.has(idea)) {
    throw notFound("Такого подарка нет в каталоге");
  }
  const { changedNow, reservationsChanged, view } = await ctx.db.write((db) => {
    const user = requireUser(ctx, db);
    const game = findGame(db, params.id);
    requireDrawnParticipant(game, user);
    if (!game.openedIds.includes(user.id)) {
      throw conflict("Сначала открой конверт");
    }
    const wardId = game.assignments?.[user.id];
    const keep = bought ? itemKey : undefined;
    const isMine = (entry: Db["reservations"][number]) =>
      entry.ownerId === wardId &&
      !entry.closedAt &&
      entry.reserver.userId === user.id;
    // Сначала проверяем новое желание — до того, как снять старую бронь:
    // ошибка не должна оставить Санту без покупки.
    let reserve = false;
    if (keep && wardId) {
      const taken = db.reservations.find(
        (entry) =>
          entry.ownerId === wardId && entry.itemKey === keep && !entry.closedAt,
      );
      // Желание из вишлиста, который видит Санта. Своя бронь — тоже:
      // подопечный сменил вишлист, а «Купил: …» остаётся (§5.3).
      const mineAlready = taken?.reserver.userId === user.id;
      if (
        !mineAlready &&
        !santaWishesOf(db, game, wardId).some(
          (item) => itemKeyOf(item) === keep,
        )
      ) {
        throw notFound("Такого желания нет");
      }
      if (taken && taken.reserver.userId !== user.id) {
        throw conflict("Кто-то уже выбрал этот подарок");
      }
      reserve = !taken;
    }
    const before = db.reservations.length;
    db.reservations = db.reservations.filter(
      (entry) => !isMine(entry) || entry.itemKey === keep,
    );
    const released = db.reservations.length !== before;
    if (reserve && keep && wardId) {
      db.reservations.push({
        id: `rs_${nanoid(10)}`,
        ownerId: wardId,
        itemKey: keep,
        reserver: { userId: user.id, name: user.name ?? "" },
        at: nowIso(ctx.clock),
      });
    }
    const was = game.boughtIds.includes(user.id);
    const others = game.boughtIds.filter((id) => id !== user.id);
    game.boughtIds = bought ? [...others, user.id] : others;
    const ideaBefore = game.boughtIdeas?.[user.id] ?? null;
    game.boughtIdeas = withBoughtIdea(game.boughtIdeas, user.id, idea);
    return {
      changedNow: was !== bought || released || reserve || ideaBefore !== idea,
      reservationsChanged: released || reserve,
      view: viewOf(db, game, user.id, products, ctx.clock.now()),
    };
  });
  if (changedNow) changed(ctx, view.game.id);
  // Гости вишлиста подопечного видят бронь сразу (как у DELETE /reservations).
  if (reservationsChanged) {
    ctx.realtime.publish({
      type: "db:changed",
      scope: ["reservations", "wishlist"],
      by: ctx.userId ?? "",
    });
  }
  return view;
};

// ── Жеребьёвка по дате ──────────────────────────────────────────────

// Уже не прошла и с тех пор не менялась (R08) — не пробуем: иначе каждые
// 15 с та же ошибка и тот же тост организатору.
const isDue = (game: SantaGame, now: number) =>
  game.status === "gathering" &&
  game.drawAt !== undefined &&
  !game.drawFailed &&
  Date.parse(game.drawAt) <= now;

// Планировщик (TECH_SPEC §7 «Часы»): игры, у которых наступил drawAt по
// ctx.clock (с перемоткой), — жеребьёвка. Сначала чтение: зовётся каждые
// 15 с из каждой вкладки, и пустой проход не должен ничего записывать.
// Не вышло (меньше 3, исключения) — отметка в игре и один тост
// организатору (R08), как на сервере.
export const drawDueSantaGames = async (
  ctx: HandlerContext,
): Promise<SantaTickResult> => {
  const now = ctx.clock.now();
  const current = await ctx.db.read();
  if (!Object.values(current.santaGames).some((game) => isDue(game, now))) {
    return { drawn: [], failed: [] };
  }
  const { notices, result } = await ctx.db.write((db) => {
    const drawn: string[] = [];
    const failed: SantaTickResult["failed"] = [];
    const notices: Array<{ forUserId: string; text: string }> = [];
    for (const game of Object.values(db.santaGames)) {
      if (!isDue(game, now)) continue;
      // Пробуем на копии: неудачная жеребьёвка не должна оставить в игре
      // половину изменений.
      const draft = structuredClone(game);
      try {
        performDraw(ctx, db, draft);
      } catch (error) {
        if (!isApiError(error)) throw error;
        failed.push({ id: game.id, reason: error.message });
        game.drawFailed = { at: nowIso(ctx.clock), reason: error.message };
        if (!db.users[game.ownerId]?.isBot) {
          notices.push({
            forUserId: game.ownerId,
            text: `Жеребьёвка по дате в «${game.title}» не прошла: ${error.message}`,
          });
        }
        continue;
      }
      db.santaGames[game.id] = draft;
      drawn.push(game.id);
    }
    const result: SantaTickResult = { drawn, failed };
    return { notices, result };
  });
  for (const id of result.drawn) {
    changed(ctx, id);
    trigger(ctx, "santa:drawn", id);
  }
  // Отметку видят все участники — пусть перечитают игру.
  for (const { id } of result.failed) changed(ctx, id);
  for (const notice of notices) {
    ctx.realtime.publish({ type: "toast", ...notice });
  }
  return result;
};

// POST /santa/tick — тот же проход по запросу. Расширение TECH_SPEC §6, по
// образцу POST /plans/expire: клиентский планировщик зовёт его раз в 15 с
// и при возвращении во вкладку, LAN-сервер — сам по таймеру. Пользователь
// не нужен: правило зависит только от часов.
export const tickSanta: Handler = async (ctx) => drawDueSantaGames(ctx);
