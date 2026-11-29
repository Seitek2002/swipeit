"use client";

import type { ReactNode } from "react";

import Link from "next/link";
import { useRouter } from "next/navigation";

import { ChevronLeft } from "lucide-react";

import { useMe } from "@/entities/user";

import { ROUTES } from "@/shared/config";
import { usePreloaderDone } from "@/shared/lib/preloader";
import { cn } from "@/shared/lib/utils";
import { Avatar } from "@/shared/ui";

import { resolveBack } from "./model";

type Props = {
  actions?: ReactNode;
  // Куда ведёт «назад». Без адреса — шаг назад по истории.
  backHref?: string;
  className?: string;
  // Куда ведёт «назад», если экран открыт по прямой ссылке и истории нет
  // (auto-tasks-ux-6 Z06). Без адреса — главная.
  fallbackHref?: string;
  // Свой «назад» — шаг назад внутри потока (создание плана), а не по истории.
  onBack?: () => void;
  showAvatar?: boolean;
  showBack?: boolean;
  title: ReactNode;
};

// Шапка экрана (DESIGN.md §7 AppHeader): 56px, прозрачная. Слева заголовок
// title-1 или «назад» + заголовок, справа до двух действий и аватар-вход в
// профиль. Пока профиля нет — нейтральный кружок со знаком вопроса.
export const AppHeader = ({
  title,
  showBack = false,
  backHref,
  fallbackHref,
  actions,
  showAvatar = true,
  className,
  onBack,
}: Props) => {
  const router = useRouter();
  const { data: me } = useMe();
  const revealed = usePreloaderDone();

  const handleBack = () => {
    const target = resolveBack({
      backHref,
      fallbackHref,
      hasOnBack: Boolean(onBack),
      historyLength: window.history.length,
    });
    if (target.kind === "custom") onBack?.();
    else if (target.kind === "push") router.push(target.href);
    else if (target.kind === "replace") router.replace(target.href);
    else router.back();
  };

  return (
    <header
      className={cn(
        "flex h-14 flex-none items-center gap-1 pr-4",
        showBack ? "pl-2" : "pl-5",
        className,
      )}
    >
      {showBack && (
        <button
          type="button"
          onClick={handleBack}
          aria-label="Назад"
          className="text-paper grid size-11 flex-none place-items-center rounded-full transition-transform active:scale-[0.94]"
        >
          <ChevronLeft aria-hidden size={24} strokeWidth={1.75} />
        </button>
      )}
      <h1 className="text-title-1 min-w-0 flex-1 truncate">{title}</h1>
      <div className="flex items-center gap-1">
        {actions}
        {showAvatar && (
          <Link
            href={ROUTES.PROFILE}
            // Профиль — предзагрузкой после первого экрана, как разделы
            // таб-бара (T29).
            prefetch={revealed ? undefined : false}
            aria-label="Профиль"
            className="grid size-11 place-items-center rounded-full"
          >
            {me ? (
              <Avatar name={me.name ?? ""} color={me.avatarColor} decorative />
            ) : (
              <span className="bg-avatar-plum text-ink grid size-9 place-items-center rounded-full text-[15px] font-semibold">
                ?
              </span>
            )}
          </Link>
        )}
      </div>
    </header>
  );
};
