// Тост после «Собрать «День рождения»» в плашке Санты (auto-tasks-ux-8
// OS03): куда теперь летят «Хочу» и какой фильтр включили — «Вернуть»
// рядом отменяет и то и другое.
export const santaCollectToast = (listName: string, budget: string) =>
  `Теперь «Хочу» — в «${listName}», подарки до ${budget}`;
