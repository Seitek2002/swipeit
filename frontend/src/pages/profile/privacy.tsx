"use client";

import { AppHeader } from "@/widgets/app-header";

import {
  isRemoteBuild,
  isTelegramLoginEnabled,
  multiWishlistsIn,
} from "@/shared/api";
import { ROUTES } from "@/shared/config";
import { useAppMode } from "@/shared/lib/app-status";
import { Screen, ScreenBody } from "@/shared/ui";

import { privacyText } from "./privacy-model";

// «Что SwipeIt хранит» (auto-tasks-pm-4 S11): короткий честный экран для
// офиса — кто видит бронь и пару, как удалить всё. Открывается из профиля и
// из шторки имени, без профиля тоже (гость по приглашению). Без таб-бара.
// Живёт в слайсе профиля: слайсов pages — предел steiger (20).

const PrivacyList = ({ items }: { items: string[] }) => (
  <ul className="mt-3 flex flex-col gap-2">
    {items.map((item) => (
      <li key={item} className="text-body text-paper flex gap-2">
        <span aria-hidden className="text-rose flex-none">
          —
        </span>
        <span className="min-w-0">{item}</span>
      </li>
    ))}
  </ul>
);

export const PrivacyPage = () => {
  // Текст зависит от режима. Экран рисуется до запуска вкладки, уже в
  // статическом HTML (T29, BEFORE_READY_PATHS): до запуска режим берём из
  // сборки — сборка для сервера всегда remote, демо — local. В «Локальной
  // сети» после запуска текст сменится на свой.
  const mode = useAppMode() ?? (isRemoteBuild() ? "remote" : "local");
  const text = privacyText(mode, {
    multiWishlists: multiWishlistsIn(mode),
    telegram: isTelegramLoginEnabled(),
  });

  return (
    <Screen>
      {/* Из профиля и из шторки имени — шаг назад; по прямой ссылке в
          новой вкладке истории нет — в профиль (auto-tasks-ux-6 Z06). */}
      <AppHeader
        title="Что SwipeIt хранит"
        showBack
        fallbackHref={ROUTES.PROFILE}
        showAvatar={false}
      />
      <ScreenBody className="px-5 pt-2 pb-6">
        {text.kind === "demo" ? (
          <>
            <p className="text-body text-paper">{text.text}</p>
            {text.items ? <PrivacyList items={text.items} /> : null}
          </>
        ) : (
          <>
            <h2 className="text-title-3 text-paper">{text.title}</h2>
            <PrivacyList items={text.items} />
            <p className="text-body text-rose mt-5">{text.note}</p>
            <p className="text-body text-rose mt-3">{text.deleteNote}</p>
          </>
        )}
      </ScreenBody>
    </Screen>
  );
};
