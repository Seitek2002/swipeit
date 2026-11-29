import { toDateKey } from "@swipeit/core/format";
import { sql } from "drizzle-orm";

import type { ServerCatalog } from "../../catalog/load";
import type { Database } from "../../db/client";
import { NOTIFICATION_KINDS } from "../../db/schema";
import { botKindLabel, botReason } from "./bot-labels";

// Раздел «Сейчас» отчёта живого прогона (auto-tasks-pm-3 R02): что
// происходит в играх и планах прямо сейчас. Числа и названия игр — без id и
// имён людей: отчёт уходит владельцу и админу текстом. Названия игр — решение
// PM 29.11 (вопросы для PM, 3.4): если отделы заведут свои игры, по номерам
// «игра 1, игра 2» не понять, какая офисная. Название — то, что видят все
// участники игры; в отчёте — в одну строку и не длиннее TITLE_MAX.
//
// Служебные игры и планы (auto-tasks-metrics-1 M01) — где организатор и все
// вступившие помечены своими (репетиция, телефоны команды) — не
// показываются, только их число. includeInternal — показать и их: шаг 10
// репетиции проверяет свою игру.
//
// Бот (M09): по видам сообщений — ушло, ждёт, не дошло и почему; по игре —
// сколько участников бот может достать. Без текстов, адресатов и ref_id.

const DAY_MS = 24 * 3600_000;
const QUIET_DAYS = 14;
const ENOUGH_WISHES = 3;
const TITLE_MAX = 40;

export type LiveSantaGathering = {
  // Название игры (3.4) — как его видят участники.
  title: string;
  // Могут получать бота: вошли через Telegram, есть chat_id, не выключили,
  // не заблокировали (M09).
  botReachable: number;
  // Позвал кнопкой из «Друзей» и из них вступили (metrics-3 M22). После
  // OR04 почти всегда 0 — тогда строки нет: «0 позваны и не вступили»
  // читалось как «все дошли».
  button: { invited: number; joined: number };
  enoughInBudget: number;
  members: number;
  withWishlist: number;
};
export type LiveSantaDrawn = {
  title: string;
  botReachable: number;
  bought: number;
  members: number;
  noWard: number;
  opened: number;
};
// Сообщения бота одного вида за 14 дней (M09).
export type LiveBotKind = {
  // Не ушло, и больше не пробуем.
  gaveUp: number;
  kind: string;
  // Ещё попробуем: в очереди или повтор после ошибки.
  pending: number;
  // Почему не ушло (blocked, no_chat, disabled, http_*…) — у ждущих
  // повтора и у брошенных. В тексте — по-русски (botReason).
  reasons: Record<string, number>;
  sent: number;
};
// Несколько вишлистов (metrics-2 M18): спрос — сколько людей держат 2+
// непустых вишлиста и что выбирают в Санте. Выключено — только это.
export type LiveMultiWishlists =
  | { enabled: false }
  | {
      enabled: true;
      // Вступившие в показанных играх Санты и из них — с выбранным не
      // главным вишлистом.
      santaMembers: number;
      santaNotDefault: number;
      twoOrMore: number;
    };

export type LiveReport = {
  bot: {
    // false — TELEGRAM_BOT_TOKEN не задан; нет поля — неизвестно (CLI).
    enabled?: boolean;
    kinds: LiveBotKind[];
  };
  drawFailed: number;
  // Скрытые служебные игры и планы (M01); с includeInternal — 0.
  hidden: { plans: number; santa: number };
  // Нет поля — неизвестно (переключатель не передали).
  multiWishlists?: LiveMultiWishlists;
  plans: { avgSize: number; byStatus: Record<string, number> };
  santaDrawn: LiveSantaDrawn[];
  santaGathering: LiveSantaGathering[];
};

export type LiveOptions = {
  botEnabled?: boolean;
  includeInternal?: boolean;
  // FEATURE_MULTI_WISHLISTS на сервере (metrics-2 M18).
  multiWishlists?: boolean;
};

type WishRow = {
  custom: null | { priceMax?: number; priceMin?: number };
  owner_id: string;
  product_id: null | string;
  wishlist_id: null | string;
};

// Метка причины — только «словом»: в отчёт не попадёт ничего, кроме метки.
const REASON = /^[a-z][a-z0-9_]{0,31}$/;

const idList = (list: readonly string[]) =>
  sql.join(
    list.map((id) => sql`${id}`),
    sql`, `,
  );

export const readLive = async (
  db: Database,
  catalog: ServerCatalog,
  now: number,
  { botEnabled, includeInternal = false, multiWishlists }: LiveOptions = {},
): Promise<LiveReport> => {
  const since = new Date(now - QUIET_DAYS * DAY_MS);
  const today = toDateKey(now - QUIET_DAYS * DAY_MS);
  // Игры, где обмен не прошёл больше 14 дней назад.
  const games = (
    await db.execute<{
      budget: number;
      draw_failed: boolean;
      id: string;
      owner_id: string;
      status: string;
      title: string;
    }>(sql`
      select id, budget, status, owner_id, title,
        draw_failed_at is not null as draw_failed
      from santa_games where exchange_date >= ${today}
    `)
  ).rows;
  const members = (
    await db.execute<{
      bought: boolean;
      by_button: boolean;
      game_id: string;
      opened: boolean;
      state: string;
      user_id: string;
      wishlist_id: null | string;
    }>(sql`
      select game_id, user_id, state, opened_at is not null as opened,
        bought_at is not null as bought, wishlist_id,
        invited_at is not null as by_button
      from santa_members
      where game_id in (
        select id from santa_games where exchange_date >= ${today}
      )
    `)
  ).rows;
  const wardless = new Set(
    (
      await db.execute<{ game_id: string; user_id: string }>(sql`
        select m.game_id, m.user_id from santa_members m
        join santa_games g on g.id = m.game_id
        where g.status = 'drawn' and m.state = 'joined'
          and g.exchange_date >= ${today}
          and not exists (
            select 1 from santa_assignments a
            where a.game_id = m.game_id and a.santa_id = m.user_id
          )
      `)
    ).rows.map((row) => `${row.game_id}:${row.user_id}`),
  );
  const people = [
    ...new Set([
      ...members.map((member) => member.user_id),
      ...games.map((game) => game.owner_id),
    ]),
  ];
  const wishes =
    people.length === 0
      ? []
      : (
          await db.execute<WishRow>(sql`
            select i.owner_id, i.product_id, i.custom,
              coalesce(i.wishlist_id, d.id) as wishlist_id
            from wishlist_items i
            left join wishlists d on d.owner_id = i.owner_id and d.is_default
            where i.status = 'active' and i.deleted_at is null
              and i.owner_id in (${idList(people)})
          `)
        ).rows;
  // Главный вишлист каждого (до 0017 — «Общий») — туда смотрит Санта, если
  // вишлист не выбран или удалён (L07): готовность считаем по тому же вишлисту, что письмо и снимок.
  const defaultListOf = new Map(
    people.length === 0
      ? []
      : (
          await db.execute<{ id: string; owner_id: string }>(sql`
            select id, owner_id from wishlists
            where is_default and owner_id in (${idList(people)})
          `)
        ).rows.map((row) => [row.owner_id, row.id] as const),
  );
  // Свои профили (M01) и кого бот может достать (M09).
  const flags =
    people.length === 0
      ? []
      : (
          await db.execute<{ bot: boolean; id: string; internal: boolean }>(
            sql`
              select u.id, u.funnel_internal as internal,
                exists (
                  select 1 from identities i
                  where i.user_id = u.id and i.provider = 'telegram'
                    and i.chat_id is not null and i.bot_messages
                    and i.bot_blocked_at is null
                ) as bot
              from users u where u.id in (${idList(people)})
            `,
          )
        ).rows;
  const internalPeople = new Set(
    flags.filter((row) => row.internal).map((row) => row.id),
  );
  const botPeople = new Set(
    flags.filter((row) => row.bot).map((row) => row.id),
  );
  const minPrice = (wish: WishRow): null | number => {
    if (wish.product_id) {
      return catalog.productsById.get(wish.product_id)?.priceMin ?? null;
    }
    return wish.custom?.priceMin ?? wish.custom?.priceMax ?? null;
  };
  // Желания участника в выбранном для этой игры вишлисте (L07).
  const wishesOfMember = (member: {
    user_id: string;
    wishlist_id: null | string;
  }): WishRow[] => {
    const list = member.wishlist_id ?? defaultListOf.get(member.user_id);
    return wishes.filter(
      (wish) => wish.owner_id === member.user_id && wish.wishlist_id === list,
    );
  };

  const santaGathering: LiveSantaGathering[] = [];
  const santaDrawn: LiveSantaDrawn[] = [];
  let hiddenSanta = 0;
  let drawFailed = 0;
  // Вступившие в показанных играх и с выбранным не главным (M18).
  let santaMembers = 0;
  let santaNotDefault = 0;
  for (const game of games) {
    const mine = members.filter((member) => member.game_id === game.id);
    const joined = mine.filter((member) => member.state === "joined");
    const service =
      internalPeople.has(game.owner_id) &&
      joined.every((member) => internalPeople.has(member.user_id));
    if (service && !includeInternal) {
      hiddenSanta += 1;
      continue;
    }
    if (game.draw_failed) drawFailed += 1;
    santaMembers += joined.length;
    santaNotDefault += joined.filter(
      (member) =>
        member.wishlist_id !== null &&
        member.wishlist_id !== defaultListOf.get(member.user_id),
    ).length;
    const botReachable = joined.filter((member) =>
      botPeople.has(member.user_id),
    ).length;
    if (game.status === "gathering") {
      santaGathering.push({
        title: game.title,
        botReachable,
        members: joined.length,
        button: {
          invited: mine.filter((member) => member.by_button).length,
          joined: joined.filter((member) => member.by_button).length,
        },
        withWishlist: joined.filter(
          (member) => wishesOfMember(member).length > 0,
        ).length,
        enoughInBudget: joined.filter(
          (member) =>
            wishesOfMember(member).filter((wish) => {
              const price = minPrice(wish);
              return price !== null && price <= game.budget;
            }).length >= ENOUGH_WISHES,
        ).length,
      });
    } else {
      santaDrawn.push({
        title: game.title,
        botReachable,
        members: joined.length,
        opened: joined.filter((member) => member.opened).length,
        bought: joined.filter((member) => member.bought).length,
        noWard: joined.filter((member) =>
          wardless.has(`${game.id}:${member.user_id}`),
        ).length,
      });
    }
  }
  santaGathering.sort((a, b) => b.members - a.members);
  santaDrawn.sort((a, b) => b.members - a.members);

  // Планы: созданные за 14 дней или с дедлайном впереди. Служебный план
  // (M01) — организатор и все участники свои.
  const allPlanRows = (
    await db.execute<{ service: boolean; size: number; status: string }>(sql`
      select p.status,
        (select count(*)::int from plan_participants pp
          where pp.plan_id = p.id) as size,
        coalesce(
          (select o.funnel_internal from users o where o.id = p.owner_id),
          false
        ) and not exists (
          select 1 from plan_participants pp
          join users u on u.id = pp.user_id
          where pp.plan_id = p.id and not u.funnel_internal
        ) as service
      from plans p
      where p.created_at >= ${since} or p.deadline >= ${new Date(now)}
    `)
  ).rows;
  const planRows = includeInternal
    ? allPlanRows
    : allPlanRows.filter((row) => !row.service);
  const byStatus: Record<string, number> = {
    lobby: 0,
    swiping: 0,
    results: 0,
    decided: 0,
  };
  for (const row of planRows) {
    byStatus[row.status] = (byStatus[row.status] ?? 0) + 1;
  }
  const avgSize =
    planRows.length === 0
      ? 0
      : planRows.reduce((sum, row) => sum + row.size, 0) / planRows.length;

  return {
    santaGathering,
    santaDrawn,
    drawFailed,
    ...(multiWishlists === undefined
      ? {}
      : {
          multiWishlists: multiWishlists
            ? {
                enabled: true,
                twoOrMore: await countTwoOrMoreLists(db, includeInternal),
                santaMembers,
                santaNotDefault,
              }
            : { enabled: false },
        }),
    hidden: { santa: hiddenSanta, plans: allPlanRows.length - planRows.length },
    plans: { byStatus, avgSize },
    bot: {
      ...(botEnabled === undefined ? {} : { enabled: botEnabled }),
      kinds: await readBotKinds(db, since, includeInternal),
    },
  };
};

// Люди с 2+ непустыми вишлистами (M18): активное желание без вишлиста —
// в главном. Только число.
const countTwoOrMoreLists = async (db: Database, includeInternal: boolean) => {
  const { rows } = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from (
      select i.owner_id
      from wishlist_items i
      join users u on u.id = i.owner_id
      left join wishlists d on d.owner_id = i.owner_id and d.is_default
      where i.status = 'active' and i.deleted_at is null
        and (${includeInternal}::boolean or not u.funnel_internal)
      group by i.owner_id
      having count(distinct coalesce(i.wishlist_id, d.id)) >= 2
    ) people
  `);
  return rows[0]?.n ?? 0;
};

// Сообщения бота за 14 дней по видам (M09): только числа и метки причин.
// Сообщения своим профилям не в счёт, если не просили служебное.
const readBotKinds = async (
  db: Database,
  since: Date,
  includeInternal: boolean,
): Promise<LiveBotKind[]> => {
  const rows = (
    await db.execute<{
      error: null | string;
      kind: string;
      n: number;
      state: "gave_up" | "pending" | "sent";
    }>(sql`
      select n.kind,
        case when n.sent_at is not null then 'sent'
          when n.next_at is not null then 'pending'
          else 'gave_up' end as state,
        case when n.sent_at is null then n.error end as error,
        count(*)::int as n
      from notifications n
      join users u on u.id = n.user_id
      where n.created_at >= ${since}
        and (${includeInternal}::boolean or not u.funnel_internal)
      group by 1, 2, 3
    `)
  ).rows;
  const byKind = new Map<string, LiveBotKind>();
  for (const row of rows) {
    const entry = byKind.get(row.kind) ?? {
      kind: row.kind,
      sent: 0,
      pending: 0,
      gaveUp: 0,
      reasons: {},
    };
    if (row.state === "sent") entry.sent += row.n;
    else if (row.state === "pending") entry.pending += row.n;
    else entry.gaveUp += row.n;
    if (row.error) {
      const reason = REASON.test(row.error) ? row.error : "other";
      entry.reasons[reason] = (entry.reasons[reason] ?? 0) + row.n;
    }
    byKind.set(row.kind, entry);
  }
  const order: readonly string[] = NOTIFICATION_KINDS;
  return [...byKind.values()].sort(
    (a, b) => order.indexOf(a.kind) - order.indexOf(b.kind),
  );
};

export const formatBot = (bot: LiveReport["bot"]): string[] => {
  const lines = ["Бот в Telegram (сообщения за 14 дней):"];
  if (bot.enabled === false) {
    lines.push("  бот выключен: сообщения только в журнале");
  }
  if (bot.kinds.length === 0) lines.push("  —");
  for (const kind of bot.kinds) {
    // Причины — теми же словами, что в отчёте пилота (metrics-3 M27).
    const reasons = Object.entries(kind.reasons)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([reason, n]) => `${botReason(reason)} ${n}`);
    const label = botKindLabel(kind.kind);
    lines.push(
      `  ${label}: ушло ${kind.sent}, ждёт ${kind.pending}, не дошло ${kind.gaveUp}${reasons.length > 0 ? `; причины: ${reasons.join(", ")}` : ""}`,
    );
  }
  return lines;
};

const plural = (n: number, forms: [string, string, string]) => {
  const tail = n % 100;
  if (tail >= 11 && tail <= 14) return forms[2];
  if (n % 10 === 1) return forms[0];
  if (n % 10 >= 2 && n % 10 <= 4) return forms[1];
  return forms[2];
};

// Название игры в строку отчёта: без переводов строк и управляющих
// символов, не длиннее TITLE_MAX. Одинаковые названия — с номером: «Офис»,
// «Офис» (2).
const gameLabels = (games: ReadonlyArray<{ title: string }>): string[] => {
  const seen = new Map<string, number>();
  return games.map(({ title }) => {
    const clean = title.replace(/[\p{Cc}\s]+/gu, " ").trim() || "без названия";
    const short =
      clean.length > TITLE_MAX ? `${clean.slice(0, TITLE_MAX - 1)}…` : clean;
    const n = (seen.get(short) ?? 0) + 1;
    seen.set(short, n);
    return n === 1 ? `«${short}»` : `«${short}» (${n})`;
  });
};

export const formatLive = (live: LiveReport): string => {
  const lines = ["Сейчас (игры и планы, активные за 14 дней):", ""];
  lines.push("Санта в сборе:");
  if (live.santaGathering.length === 0) lines.push("  —");
  const gatheringLabels = gameLabels(live.santaGathering);
  live.santaGathering.forEach((game, index) => {
    lines.push(
      `  ${gatheringLabels[index]}: ${game.members} ${plural(game.members, ["участник", "участника", "участников"])}, ${game.button.invited > 0 ? `позвали кнопкой ${game.button.invited}, из них вступили ${game.button.joined}, ` : ""}с вишлистом ${game.withWishlist}, из них ${ENOUGH_WISHES}+ желания в бюджете — ${game.enoughInBudget}; могут получать бота: ${game.botReachable} из ${game.members}`,
    );
  });
  lines.push("Санта после жеребьёвки:");
  if (live.santaDrawn.length === 0) lines.push("  —");
  const drawnLabels = gameLabels(live.santaDrawn);
  live.santaDrawn.forEach((game, index) => {
    lines.push(
      `  ${drawnLabels[index]}: открыли письмо ${game.opened} из ${game.members}, купили ${game.bought} из ${game.members}, без подопечного ${game.noWard}; могут получать бота: ${game.botReachable} из ${game.members}`,
    );
  });
  lines.push(`Жеребьёвка по дате не прошла: ${live.drawFailed}`);
  const { byStatus, avgSize } = live.plans;
  lines.push(
    `Планы: лобби ${byStatus.lobby ?? 0}, колода ${byStatus.swiping ?? 0}, итоги ${byStatus.results ?? 0}, решено ${byStatus.decided ?? 0}; средний размер ${avgSize.toFixed(1)}`,
  );
  const multi = live.multiWishlists;
  if (multi && !multi.enabled) {
    lines.push("Несколько вишлистов: выключено на сервере");
  } else if (multi) {
    lines.push(
      `Несколько вишлистов: людей с 2+ непустыми вишлистами: ${multi.twoOrMore}; в играх Санты выбран не главный вишлист: ${multi.santaNotDefault} из ${multi.santaMembers} участников`,
    );
  }
  lines.push("", ...formatBot(live.bot));
  // Служебные (M01): репетиция и телефоны команды — только число.
  lines.push(
    "",
    `служебных игр скрыто: ${live.hidden.santa}, служебных планов скрыто: ${live.hidden.plans} (репетиция и свои профили)`,
  );
  return lines.join("\n");
};
