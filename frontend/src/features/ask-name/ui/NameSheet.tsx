"use client";

import { BottomSheet } from "@/shared/ui";

import { NameForm } from "./NameForm";

// Шторка — отдельным модулем от формы (T31): форму NameForm страницы
// вставляют в свои шторки, а саму шторку экраны грузят лениво (./lazy.ts).

type Props = {
  // Подпись по месту (DESIGN.md §7 NameSheet): имя подставляется по мере
  // ввода — «Друзья увидят: „Вишлист Айгерим“».
  caption: (name: string) => string;
  initialName?: string;
  onClose: () => void;
  onSaved: () => void;
  open: boolean;
};

// «Как тебя зовут?» (DESIGN.md §7 NameSheet, эталон — кадр 3 quick-start.html):
// имя спрашиваем только там, где его увидят другие. Закрыли без имени —
// действие отменяется.
export const NameSheet = ({
  open,
  onClose,
  onSaved,
  caption,
  initialName,
}: Props) => (
  <BottomSheet open={open} onClose={onClose} title="Как тебя зовут?">
    {open && (
      <NameForm caption={caption} onSaved={onSaved} initialName={initialName} />
    )}
  </BottomSheet>
);
