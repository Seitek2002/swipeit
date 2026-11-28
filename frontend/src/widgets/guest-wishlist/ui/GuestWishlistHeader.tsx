import type { ReactNode } from "react";

import type { Occasion } from "@/shared/api";
import { clock, useClockOffset } from "@/shared/lib/clock";
import {
  isPastDate,
  occasionUnderName,
  wishlistTitle,
} from "@/shared/lib/format";
import { Avatar } from "@/shared/ui";

type Props = {
  // Под шапкой: «Предложить выбрать подарок» на профиле друга (DESIGN §8.6).
  action?: ReactNode;
  // Название вишлиста (spec-multi-wishlists §4.7) — отдельной строкой под
  // «Вишлист Даны»: свободный текст не склоняем. Нет — строки нет («Общий»).
  listName?: string;
  message?: string;
  occasion?: null | Occasion;
  owner: {
    avatarColor: Parameters<typeof Avatar>[0]["color"];
    name: string;
  };
  // Пол для «Вишлист Азамата» — из профиля друга или из ссылки (NG02). Нет —
  // имя на согласную не склоняем: «Вишлист» подписью над именем.
  ownerGender?: "female" | "male";
  titleAs?: "h1" | "h2";
};

// Шапка чужого вишлиста (DESIGN.md §8.5): владелец, название вишлиста,
// повод, сообщение. У гостя по ссылке всё это лежит в самой ссылке (d=) —
// шапка рисуется сразу, не дожидаясь каталога (UX-аудит H2), а бирки —
// скелетонами.
export const GuestWishlistHeader = ({
  action,
  owner,
  listName,
  occasion,
  message,
  ownerGender,
  titleAs: Title = "h1",
}: Props) => {
  const now = clock.at(useClockOffset());
  // Прошедший повод гостю не показываем; дата не в этом году — с годом (W03).
  // Название повторяет повод («Новый год») — только дата (NG05).
  const occasionText =
    occasion?.date && isPastDate(occasion.date, now)
      ? ""
      : occasionUnderName(listName, occasion ?? undefined, now);
  // Без имени (профиль, открытый по прямому id) — просто «Вишлист».
  const title = wishlistTitle(owner.name, ownerGender);
  return (
    <div className="px-5 pt-2.5 pb-1">
      <Avatar name={owner.name} color={owner.avatarColor} size={56} />
      {title.caption ? (
        // Имя не просклонять (пол неизвестен): «Вишлист» подписью, имя —
        // крупно, без «Вишлист Эрлан» (NG02).
        <Title className="mt-3.5">
          <span className="text-caption text-rose block">{title.caption}</span>
          <span className="text-title-1 block break-words">{title.title}</span>
        </Title>
      ) : (
        <Title className="text-title-1 mt-3.5">{title.title}</Title>
      )}
      {listName && (
        <p className="text-title-2 text-paper mt-1 line-clamp-2 break-words">
          {listName}
        </p>
      )}
      {occasionText && (
        <p className="text-title-3 text-rose mt-0.5">{occasionText}</p>
      )}
      {message && (
        <p className="text-body bg-velvet-2 text-paper mt-3 rounded-[14px_14px_14px_4px] px-3.5 py-3">
          {message}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
};
