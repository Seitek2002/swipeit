"use client";

import { useRouter } from "next/navigation";

import { BottomSheet, Bow, Button, InAppBrowserNote } from "@/shared/ui";

import type { ReadySheet } from "../model";

type Props = {
  // Тексты и куда ведёт кнопка — readySheetOf (какой вишлист уйдёт).
  content: ReadySheet;
  onClose: () => void;
  open: boolean;
};

// «Вишлист готов» — после банта на 5-м желании (DESIGN.md §6). «Отправить
// вишлист» открывает экран вишлиста сразу со шторкой отправки (?share=1).
export const WishlistReadySheet = ({ open, content, onClose }: Props) => {
  const router = useRouter();
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      ariaLabel="Вишлист готов"
      footer={
        <>
          <Button size="lg" onClick={() => router.push(content.href)}>
            <span className="truncate">{content.action}</span>
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Свайпать дальше
          </Button>
        </>
      }
    >
      <div className="px-1 pt-2 pb-1 text-center">
        <Bow className="mx-auto" />
        <h2 className="text-title-1 mt-3.5">Вишлист готов</h2>
        <p className="text-body text-rose mt-2.5">{content.text}</p>
        <InAppBrowserNote tone="velvet" className="mt-3 text-left" />
      </div>
    </BottomSheet>
  );
};
