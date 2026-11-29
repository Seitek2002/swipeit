"use client";

import Link from "next/link";

import { Plus } from "lucide-react";

import { AppHeader } from "@/widgets/app-header";
import { useSantaNudge } from "@/widgets/santa-nudge";

import {
  InviteFriendsButton,
  type SantaSummary,
  type SantaWishesGap,
  santaMainAction,
  santaOwnerLine,
  santaTerms,
  useSantaGames,
} from "@/entities/santa-game";

import { ROUTES } from "@/shared/config";
import { clock } from "@/shared/lib/clock";
import { cn } from "@/shared/lib/utils";
import {
  AvatarStack,
  Button,
  EmptyState,
  Screen,
  ScreenBody,
  Skeleton,
  buttonClassName,
} from "@/shared/ui";

import { santaCardStatus } from "./model";

const GameCard = ({
  summary,
  wishes,
}: {
  summary: SantaSummary;
  // Чего не хватает моему вишлисту в этой игре (SantaNudge.gap).
  wishes: null | SantaWishesGap;
}) => {
  const now = clock.now();
  const status = santaCardStatus(summary, wishes, now);
  // Вступивших меньше трёх (Y06) или игра «По дате» до даты у организатора
  // (OS01) — «Позвать» прямо в карточке: первое, что нужно новой игре, —
  // ссылка в чат. Кнопка вне ссылки на игру: кнопка в ссылке — недопустимая
  // разметка.
  const invite = santaMainAction(summary, now) === "invite";
  // Своей строкой под условиями (T30, 3.13): статус в ряду аватаров
  // остаётся главным ответом «что дальше».
  const owner = santaOwnerLine(summary);
  return (
    <li className="paper rounded-paper shadow-paper">
      <Link
        href={ROUTES.SANTA_GAME(summary.game.id)}
        className={cn(
          "rounded-paper flex flex-col gap-1 p-4",
          invite && "pb-3",
        )}
      >
        <p className="text-title-2 truncate">{summary.game.title}</p>
        <p className="text-caption text-ink-soft">{santaTerms(summary.game)}</p>
        {owner && (
          <p className="text-caption text-ink font-semibold">{owner}</p>
        )}
        <div className="mt-2 flex items-center gap-2">
          <AvatarStack
            people={summary.members.map((member) => ({
              id: member.id,
              name: member.name,
              color: member.avatarColor,
            }))}
            size={26}
            ring="paper"
          />
          <span
            className={cn(
              "text-caption flex items-center gap-1.5",
              status.accent ? "text-ink font-semibold" : "text-ink-soft",
            )}
          >
            {status.accent && (
              <i aria-hidden className="bg-mandarin size-2 rounded-full" />
            )}
            {status.text}
          </span>
        </div>
      </Link>
      {invite && (
        <div className="px-4 pb-4">
          <InviteFriendsButton
            game={summary.game}
            label="Позвать"
            ariaLabel={`Позвать друзей в «${summary.game.title}»`}
            size="sm"
            variant="secondary"
          />
        </div>
      )}
    </li>
  );
};

// Тайный Санта — список игр (DESIGN.md §8.8) и «Новая игра».
export const SantaPage = () => {
  const games = useSantaGames();
  const list = games.data ?? [];
  const nudge = useSantaNudge();

  return (
    <Screen>
      <AppHeader title="Тайный Санта" />
      <ScreenBody className="px-5 pt-2">
        {games.isError ? (
          <EmptyState
            className="h-full"
            title="Не получилось загрузить игры. Проверь связь и попробуй ещё раз."
            action={
              <Button variant="secondary" onClick={() => void games.refetch()}>
                Попробовать ещё раз
              </Button>
            }
          />
        ) : !games.data ? (
          <div className="flex flex-col gap-3">
            {[0, 1].map((index) => (
              <Skeleton
                key={index}
                tone="paper"
                className="h-[104px] rounded-[22px]"
              />
            ))}
          </div>
        ) : list.length === 0 ? (
          <EmptyState
            className="h-full"
            object="envelope"
            title="Тайный Санта: каждый дарит одному другу и не знает, кто дарит ему. Жеребьёвка честная, пары не видит никто."
            action={
              <Link
                href={ROUTES.SANTA_CREATE}
                className={buttonClassName({ size: "lg" })}
              >
                Новая игра
              </Link>
            }
          />
        ) : (
          <ul className="flex flex-col gap-3 pb-24">
            {list.map((summary) => (
              <GameCard
                key={summary.game.id}
                summary={summary}
                wishes={nudge?.gameId === summary.game.id ? nudge.gap : null}
              />
            ))}
          </ul>
        )}
      </ScreenBody>
      {list.length > 0 && (
        <div className="from-velvet pointer-events-none absolute inset-x-0 bottom-0 z-30 bg-linear-to-t from-60% to-transparent px-5 pt-7 pb-[calc(var(--tabbar-space)-8px)]">
          <Link
            href={ROUTES.SANTA_CREATE}
            className={cn(
              buttonClassName({ size: "lg" }),
              "pointer-events-auto w-full",
            )}
          >
            <Plus aria-hidden size={20} strokeWidth={2} />
            Новая игра
          </Link>
        </div>
      )}
    </Screen>
  );
};
