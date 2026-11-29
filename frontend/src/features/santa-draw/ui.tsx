"use client";

import { useState } from "react";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import {
  type SantaView,
  canAddPair,
  pairsAmong,
  santaPeople,
} from "@/entities/santa-game";

import { drawSantaGame, isApiError, santaKeys } from "@/shared/api";
import { Button, ConfirmDialog, toast } from "@/shared/ui";

import { drawConfirmText, namesakeNote, wishlistGaps } from "./model";

// «Провести жеребьёвку» (DESIGN.md §8.8): только через ConfirmDialog —
// поменять пары потом нельзя. Пары выбирает сервер (drawAssignments).
// Тёзки среди вступивших (R04) — подпись над кнопкой и та же строка в
// подтверждении: убрать лишнего можно крестиком в строке участника (Q05).
// Исключения (Y04) — строкой в подтверждении: учитываются пары среди
// вступивших. Исключений нет — «Добавить исключение» закрывает диалог и
// открывает шторку «Эти двое не дарят друг другу» (onAddExclusion).
export const SantaDrawButton = ({
  view,
  meId,
  onAddExclusion,
  beforeDraw,
  early = false,
}: {
  // Перед жеребьёвкой: «Убрать» с «Отменить» ещё ждёт (auto-tasks-ux-7
  // OR06) — сначала дослать его, иначе убранный попал бы в пары.
  beforeDraw?: () => Promise<void>;
  // Игра «По дате» до даты (auto-tasks-ux-8 OS01): главная кнопка —
  // «Позвать друзей», а эта — текстовая «Провести жеребьёвку раньше» с
  // подтверждением, где названы дата и кто ещё не вступил.
  early?: boolean;
  meId: string;
  onAddExclusion: () => void;
  view: SantaView;
}) => {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const joined = view.members.filter((member) => member.joined);
  const wishlists = wishlistGaps(joined, meId);
  const namesakes = namesakeNote(joined.map((member) => member.name));
  const people = santaPeople(joined, meId);
  const nameOf = (id: string) =>
    people.find((person) => person.id === id)?.name ?? "…";
  const pairs = pairsAmong(view.game.exclusions, people);
  const exclusions = pairs.map(([a, b]) => [nameOf(a), nameOf(b)] as const);
  // Добавить можно из всех в игре, не только вступивших (как в секции).
  const earlyDraw =
    early && view.game.drawAt
      ? {
          drawAt: view.game.drawAt,
          joined: joined.length,
          waiting: view.members.length - joined.length,
        }
      : undefined;
  const canAdd =
    pairs.length === 0 &&
    canAddPair(view.members, pairsAmong(view.game.exclusions, view.members));

  const draw = useMutation({
    mutationFn: async () => {
      await beforeDraw?.();
      return drawSantaGame(view.game.id);
    },
    onSuccess: (next) => {
      setOpen(false);
      queryClient.setQueryData(santaKeys.detail(view.game.id), next);
      void queryClient.invalidateQueries({ queryKey: santaKeys.list() });
      toast("Жеребьёвка проведена");
    },
    onError: (error) => {
      setOpen(false);
      toast(
        isApiError(error)
          ? error.message
          : "Не получилось провести жеребьёвку. Попробуй ещё раз",
        { tone: "error" },
      );
    },
  });

  return (
    <>
      {namesakes && <p className="text-caption text-rose">{namesakes}</p>}
      <Button
        size={earlyDraw ? "md" : "lg"}
        variant={earlyDraw ? "ghost" : "primary"}
        disabled={Boolean(view.drawIssue)}
        onClick={() => setOpen(true)}
      >
        {earlyDraw ? "Провести жеребьёвку раньше" : "Провести жеребьёвку"}
      </Button>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        onConfirm={() => draw.mutate()}
        isLoading={draw.isPending}
        title={earlyDraw ? "Провести раньше даты?" : "Провести жеребьёвку?"}
        description={drawConfirmText({
          wishlists,
          namesakes,
          exclusions,
          early: earlyDraw,
        })}
        confirmLabel={earlyDraw ? "Провести сейчас" : "Провести"}
        extraAction={
          canAdd
            ? {
                label: "Добавить исключение",
                onClick: () => {
                  setOpen(false);
                  onAddExclusion();
                },
              }
            : undefined
        }
      />
    </>
  );
};
