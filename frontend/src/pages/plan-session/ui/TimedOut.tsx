"use client";

import Link from "next/link";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Bell, CalendarPlus, Send } from "lucide-react";

import { remindText } from "@/widgets/activity-deck";

import {
  type PlanView,
  countedParticipants,
  formatDeadline,
} from "@/entities/plan";

import { extendPlan, isApiError, planKeys } from "@/shared/api";
import { ROUTES } from "@/shared/config";
import { clock } from "@/shared/lib/clock";
import {
  canNativeShare,
  copyText,
  inviteUrl,
  shareNative,
  usePrefetchInvite,
} from "@/shared/lib/dom";
import { Button, EmptyState, buttonClassName, toast } from "@/shared/ui";

import {
  extendLabel,
  extendRequestCopy,
  extendRequestText,
  laggingOf,
  timedOutTitle,
} from "../model";

type Props = { meId: string; view: PlanView };

// Итоги «До даты», когда дата пришла, а долистал меньше двоих (auto-tasks-
// ux-5 Y02): не «Совпадений нет», а «время вышло». Организатор продлевает
// план до ближайших 20:00 (OS08) или напоминает отстающим — «Напомнить» тоже продлевает:
// по ссылке в закрытый план уже не долистать.
export const TimedOut = ({ view, meId }: Props) => {
  const queryClient = useQueryClient();
  const { plan, participants, activities } = view;
  const isOwner = plan.ownerId === meId;
  const counted = new Set(countedParticipants(plan));
  const finished = participants.filter((person) => counted.has(person.id));
  // Как в колоде: прогресс — по занятиям, которые есть в каталоге.
  const lagging = laggingOf(
    participants,
    plan.swipes,
    activities.map((activity) => activity.id),
    meId,
  );

  // Переменная мутации — нажали «Напомнить» (true) или «Продлить» (false).
  const extend = useMutation<PlanView, Error, boolean>({
    mutationFn: () => extendPlan(plan.id),
    onSuccess: (next, reminded) => {
      queryClient.setQueryData(planKeys.detail(plan.id), next);
      void queryClient.invalidateQueries({ queryKey: planKeys.list() });
      const until = next.plan.deadline
        ? formatDeadline(next.plan.deadline).replace(/^До /, "до ")
        : "на сутки";
      toast(
        reminded
          ? `Текст со ссылкой скопирован, план продлён ${until}`
          : `План продлён ${until}`,
        { tone: "success" },
      );
    },
    onError: (error) =>
      toast(
        isApiError(error)
          ? error.message
          : "Не получилось продлить. Попробуй ещё раз",
        { tone: "error" },
      ),
  });

  // Ссылка — заранее: Safari пускает в буфер только сразу после нажатия.
  // Участнику — для «Попросить продлить» (OR05).
  usePrefetchInvite("plan", plan.id, true);
  const ownerName = participants.find(
    (person) => person.id === plan.ownerId,
  )?.name;
  // Участник долистать не успел — просит организатора продлить: системное
  // «Поделиться», без него — копия в буфер (OR05).
  const askToExtend = async () => {
    const url = await inviteUrl("plan", plan.id).catch(() => null);
    if (!url) {
      toast("Не получилось собрать ссылку", { tone: "error" });
      return;
    }
    const text = extendRequestText({ ownerName, title: plan.title });
    if (canNativeShare()) {
      await shareNative({ title: plan.title, text, url });
      return;
    }
    const ok = await copyText(extendRequestCopy(text, url));
    toast(
      ok
        ? `Текст скопирован — отправь его организатору${ownerName ? ` (${ownerName})` : ""}`
        : "Не получилось скопировать",
      ok ? {} : { tone: "error" },
    );
  };
  const remind = async () => {
    const url = await inviteUrl("plan", plan.id).catch(() => null);
    if (!url) {
      toast("Не получилось собрать ссылку", { tone: "error" });
      return;
    }
    const ok = await copyText(`${remindText(lagging, plan.title)} ${url}`);
    if (!ok) {
      toast("Не получилось скопировать", { tone: "error" });
      return;
    }
    extend.mutate(true);
  };

  return (
    <div className="flex flex-col gap-6 pb-4">
      <h2 className="text-title-1">{plan.title}</h2>
      <EmptyState
        object="ticket"
        title={timedOutTitle(isOwner, meId, finished, ownerName)}
        action={
          isOwner ? (
            <div className="flex flex-col gap-2">
              <Button
                icon={<CalendarPlus aria-hidden size={18} strokeWidth={2} />}
                loading={extend.isPending && extend.variables === false}
                disabled={extend.isPending}
                onClick={() => extend.mutate(false)}
              >
                {extendLabel(clock.now())}
              </Button>
              {lagging.length > 0 && (
                <Button
                  variant="secondary"
                  icon={<Bell aria-hidden size={18} strokeWidth={2} />}
                  loading={extend.isPending && extend.variables === true}
                  disabled={extend.isPending}
                  onClick={() => void remind()}
                >
                  Напомнить
                </Button>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <Button
                icon={<Send aria-hidden size={18} strokeWidth={2} />}
                onClick={() => void askToExtend()}
              >
                Попросить продлить
              </Button>
              <Link
                href={ROUTES.PLANS}
                className={buttonClassName({ variant: "secondary" })}
              >
                К планам
              </Link>
            </div>
          )
        }
      />
    </div>
  );
};
