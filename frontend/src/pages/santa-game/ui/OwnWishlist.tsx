"use client";

import { useState } from "react";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { type SantaView, SantaWishlistChoice } from "@/entities/santa-game";
import { ListCover, useActiveWishlist } from "@/entities/wishlist";

import { isApiError, santaKeys, setSantaWishlist } from "@/shared/api";
import { BottomSheet, toast } from "@/shared/ui";

import {
  santaSeesAfterDraw,
  santaSeesLine,
  santaSeesToast,
} from "../model/member-status";

type Props = {
  // Открыть шторку выбора сразу (из тоста об удалённом вишлисте, OR02).
  initialOpen?: boolean;
  view: SantaView;
  wishlist: { id: string; name: string };
};

// «Санта увидит: „Новый год“» и «Поменять» в моей строке участника
// (spec-multi-wishlists §4.8) — до и после жеребьёвки: Санта сразу видит
// новый вишлист. Название — только мне: другим и организатору его не
// отдают.
export const OwnWishlist = ({ view, wishlist, initialOpen = false }: Props) => {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(initialOpen);
  const { enabled, hasMany, lists } = useActiveWishlist();
  const gameId = view.game.id;
  const change = useMutation({
    mutationFn: (wishlistId: string) =>
      setSantaWishlist(gameId, { wishlistId }),
    onSuccess: (next) => {
      queryClient.setQueryData(santaKeys.detail(gameId), next);
      void queryClient.invalidateQueries({ queryKey: santaKeys.list() });
      setOpen(false);
      const chosen = next.me?.wishlist;
      // Пустой — «там пока пусто» (WM03): Санте не из чего выбрать.
      const empty =
        lists.find((list) => list.id === chosen?.id)?.activeCount === 0;
      if (chosen) toast(santaSeesToast(chosen.name, empty));
    },
    onError: (error) =>
      toast(
        isApiError(error)
          ? error.message
          : "Не получилось поменять вишлист. Попробуй ещё раз",
        { tone: "error" },
      ),
  });
  // Флаг выключен — экран как раньше (spec L13).
  if (!enabled) return null;
  return (
    <>
      {/* Название — целиком, до двух строк (WL01): это главный ответ на
          «какой вишлист видит Санта». */}
      <span className="text-caption text-rose flex flex-wrap items-baseline gap-x-2 font-normal">
        <span className="line-clamp-2 min-w-0 break-words">
          {santaSeesLine(wishlist.name)}
        </span>
        {/* Текстовая кнопка — когда ряд вишлистов пришёл. Зона нажатия
            ≥ 44 px — псевдоэлементом, строка участника не растёт. */}
        {hasMany && (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="text-paper relative font-semibold before:absolute before:-inset-x-2 before:-inset-y-3.5 before:content-['']"
          >
            Поменять
          </button>
        )}
      </span>
      <BottomSheet
        open={open}
        onClose={() => setOpen(false)}
        title="Какой вишлист увидит твой Санта"
      >
        <div className="flex flex-col gap-3 pb-2">
          {/* До жеребьёвки Санты ещё нет — строки нет (T30, 3.14). */}
          {view.game.status === "drawn" && (
            <p className="text-body text-rose">
              {santaSeesAfterDraw(wishlist.name)}
            </p>
          )}
          <SantaWishlistChoice
            label="Какой вишлист увидит твой Санта"
            lists={lists}
            value={wishlist.id}
            budget={view.game.budget}
            disabled={change.isPending}
            onChange={(id) => change.mutate(id)}
            renderCover={(list) => <ListCover cover={list.cover[0]} />}
          />
        </div>
      </BottomSheet>
    </>
  );
};
