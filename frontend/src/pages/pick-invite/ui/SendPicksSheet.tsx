"use client";

import { useRequireName } from "@/features/ask-name";

import { useMe } from "@/entities/user";

import { answerPickRequest } from "@/shared/api";
import { absoluteUrl } from "@/shared/lib/dom";
import { pluralize } from "@/shared/lib/format";
import type { SharedPickRequest } from "@/shared/lib/share-codec";
import { usePickSentStore } from "@/shared/store";
import { BottomSheet, ShareActions } from "@/shared/ui";

import { answerShareText, pickSentKey, pickSignature } from "../model";

type Props = {
  // Подпись NameSheet, если сервер ответит NAME_REQUIRED.
  caption: (name: string) => string;
  count: number;
  // Лимит «Сколько можно выбрать» выбран целиком: дальше не свайпнуть.
  full?: boolean;
  onClose: () => void;
  open: boolean;
  request: SharedPickRequest;
};

// Ссылка-ответ (DESIGN.md §8.6): собирается заново при каждой отправке — в
// ней все «Хочу» на этот момент, можно свайпать дальше и отправить ещё раз.
export const SendPicksSheet = ({
  open,
  onClose,
  request,
  count,
  full = false,
  caption,
}: Props) => {
  // Имя друга едет в ссылке-ответе: NAME_REQUIRED — NameSheet поверх и повтор.
  const requireName = useRequireName(caption, request.toName);
  const { data: me } = useMe();

  const getPayload = async () => {
    const { answer, url } = await answerPickRequest(request.id);
    // Ссылку собрали («Поделиться», «Скопировать», QR) — запоминаем, что
    // отправили: повторное открытие приглашения скажет «Выбор отправлен».
    const userId = me?.id;
    if (userId) {
      usePickSentStore
        .getState()
        .remember(
          pickSentKey(userId, request.id),
          pickSignature(answer.picks.map((pick) => pick.productId)),
        );
    }
    return {
      title: "Мой выбор подарков",
      text: answerShareText(count),
      url: absoluteUrl(url),
    };
  };

  return (
    <>
      <BottomSheet
        open={open}
        onClose={onClose}
        title="Отправить выбор"
        footer={
          <ShareActions
            // Текст со ссылкой, а не голый адрес (NG07).
            copyWithText
            getPayload={getPayload}
            onError={requireName.handleError}
            qrLabel="QR-код ссылки-ответа"
          />
        }
      >
        {/* Имя — подлежащим, в именительном (P11, G07): без склонения.
            На пределе — без «верни карточку»: после перезагрузки «Вернуть»
            нет, есть «Выбрать заново» (ux-9 NJ02), оба — в ленте. */}
        <p className="text-body text-rose pb-2">
          {request.from.name} получит ссылку: в ней —{" "}
          {pluralize(count, ["подарок", "подарка", "подарков"])} и выбранные
          варианты.{" "}
          {full
            ? "Чтобы заменить подарок, поменяй выбор в ленте и отправь ссылку ещё раз."
            : "Можно свайпать дальше и отправить ссылку ещё раз."}
        </p>
      </BottomSheet>
      {requireName.sheet}
    </>
  );
};
