import { and, eq, sql } from "drizzle-orm";

import type { ServerContext, Tx } from "../../context";
import { santaGames } from "../../db/schema";
import { countAnonymous, reachStep } from "../funnel/steps";
import { readUser } from "../users/queries";

// Открыли приглашение в игру (auto-tasks-metrics-3 M22, metrics-4 M28,
// metrics-5 M29): кто открыл и мог не вступить. С профилем — строка «игра ×
// человек» (первое открытие) и шаг воронки. Без профиля — только число у
// игры и счётчик дня: id нет. Считаем только пока игра в сборе: после
// жеребьёвки вступить нельзя, и опоздавший — не «бросил». Организатор,
// участник и убранный — не открытие. Фоновое перечитывание, репетиция без
// профиля и боты превью ссылок открытий не добавляют; открытия профилей
// репетиции — «свои», отчёт их показывает только со своими.

// Боты превью ссылок (Telegram, WhatsApp, Slack, Discord, VK, поисковики):
// /s/<код> они читают без JavaScript и до экрана вступления не доходят. Если
// какой-то из них всё же выполнит скрипт экрана — не считаем по его
// User-Agent. Браузеры телефонов этих слов не пишут.
const PREVIEW_BOT =
  /bot\b|bot\/|crawler|spider|slurp|facebookexternalhit|embedly|preview|headless|^WhatsApp\/|vkShare/i;

export const isLinkPreviewBot = (userAgent: null | string) =>
  Boolean(userAgent && PREVIEW_BOT.test(userAgent));

// Строка с профилем: повтор того же человека в той же игре — ничего. Те же
// условия, что у экрана вступления в GET /santa/:id: игра в сборе, человек
// не организатор, не участник и не убран.
export const recordProfileInviteOpen = async (
  tx: Tx,
  gameId: string,
  userId: string,
  now: number,
) => {
  const { rows } = await tx.execute<{ id: string }>(sql`
    insert into santa_invite_opens (game_id, user_id, opened_at)
    select g.id, ${userId}, ${new Date(now)} from santa_games g
    where g.id = ${gameId}
      and g.status = 'gathering'
      and g.owner_id <> ${userId}
      and not (${userId} = any(g.removed_ids))
      and not exists (
        select 1 from santa_members m
        where m.game_id = g.id and m.user_id = ${userId} and m.state = 'joined'
      )
    on conflict do nothing
    returning game_id as id
  `);
  if (rows.length > 0) {
    await reachStep(tx, userId, "santa_invite_opened", now);
  }
};

// GET /share/:code ссылки на игру — с профилем или без. Фронт шлёт его один
// раз на загрузку экрана вступления: превью /s/<код> ведёт на
// /santa/join/?id=<игра>&s=<код> (M29).
export const recordSantaInviteOpen = async (
  ctx: ServerContext,
  gameId: string,
) => {
  if (ctx.isRefetch) return;
  const now = ctx.clock.now();
  if (!ctx.userId) {
    if (ctx.rehearsal || isLinkPreviewBot(ctx.userAgent)) return;
    const opened = await ctx.tx
      .update(santaGames)
      .set({ inviteOpensAnon: sql`${santaGames.inviteOpensAnon} + 1` })
      .where(and(eq(santaGames.id, gameId), eq(santaGames.status, "gathering")))
      .returning({ id: santaGames.id });
    if (opened.length > 0) {
      await countAnonymous(ctx.tx, "santa_invite_opened_anon", now);
    }
    return;
  }
  const visitor = await readUser(ctx.tx, ctx.userId);
  if (!visitor) return;
  await recordProfileInviteOpen(ctx.tx, gameId, visitor.id, now);
};
