// Bot texts (SPEC §13). Russian only in version 1.
import { nextMonthStart } from "./limits.ts";
export const T = {
  welcome: (name: string) =>
    `Привет, ${name}. Это Lefiria, я Эфи — твой голосовой помощник. Открой приложение и нажми на волну внизу экрана.`,
  inviteRequired: "Доступ пока по приглашениям. Попроси ссылку у того, кто уже внутри.",
  inviteUsedUp: "Это приглашение уже использовано.",
  blocked: "Доступ к Lefiria закрыт.",
  openButton: "Открыть Lefiria",
  openBrowserButton: "Открыть в браузере",
  openTelegramButton: "Открыть в Telegram",
  loginLink: "Ссылка для входа действует 10 минут.",
  loginButton: "Войти",
  loginConfirm: (device: string) => `Вход в Lefiria на новом устройстве (${device}). Какой код на экране?`,
  notMe: "Это не я",
  loginOk: "Готово, возвращайся в приложение.",
  loginDenied: "Вход отклонён.",
  loginExpired: "Запрос входа устарел. Обнови страницу входа и попробуй ещё раз.",
  loginTaken: "Этот запрос входа уже занят.",
  help:
    "Команды:\n/login — ссылка для входа\n/stop и /resume — уведомления\n/invite — позвать друга\n/logout_all — выйти на всех устройствах\n/delete — удалить аккаунт и все данные\n/help — эта подсказка\n\nВсё остальное — в приложении.",
  ownerHelp:
    "Для основателя:\n/invite [заметка] — код на одного человека\n/invite_new [человек] [дней] [заметка] — код на несколько человек\n/requests — заявки в демо\n/users — кто внутри и сколько тратит\n/stats — расход за месяц\n/cap <доллары> — потолок расходов\n/limit <секунды> — голос в день на блогера\n/block <id> и /unblock <id> — закрыть и открыть доступ\n/pause_all и /resume_all — платные функции\n/research <id> — запустить разбор\n/announce <текст> — сообщение всем блогерам (сначала покажу, как оно выглядит)\n\n<id> — Telegram ID из /users или @username.",
  stopped: "Уведомления выключены. Вернуть: /resume.",
  resumed: "Уведомления включены.",
  unknownCommand: "Не знаю такой команды. Подсказка: /help.",
  // Доступ к демо (SPEC F-7a, F-7b, F-7c)
  gate: "Доступ пока по приглашениям: идёт демо.\n\nЕсть код — пришли его сюда сообщением.\nНет кода — оставь заявку, основатель посмотрит её лично.",
  requestButton: "Оставить заявку",
  requestAsk: "Расскажи одним сообщением: твой Instagram и о чём блог. Я передам основателю.",
  requestSent: "Заявка у основателя. Как только её одобрят, пришлю сюда код для входа.",
  requestWaiting: "Заявка уже у основателя. Как только её одобрят, пришлю код.",
  requestTooMany: "Сегодня заявок уже достаточно. Попробуй завтра.",
  requestNotify: (who: string, about: string) => `Новая заявка в демо\n${who}\n\n«${about}»`,
  approveButton: "Выдать доступ",
  rejectButton: "Отказать",
  requestApproved: (code: string) =>
    `Заявку одобрили! Твой личный код: ${code}. Он для одного человека и действует 7 дней. Нажми «Войти» или пришли код сюда сообщением.`,
  enterButton: "Войти",
  requestRejected: "Спасибо за заявку! Сейчас места в демо закончились. Напишем, когда появятся новые.",
  ownerApproved: (code: string, who: string) => `Готово, код ${code} отправлен: ${who}.`,
  ownerRejected: "Отказ отправлен.",
  requestDecided: "Эта заявка уже решена.",
  requestUserInside: "Этот человек уже внутри.",
  ownerOnly: "Это может только основатель.",
  announceUsage: "Напиши текст после команды: /announce Текст сообщения. До 3500 символов.",
  announceAsk: (text: string) => `Разослать всем блогерам?\n\n${text}`,
  announceYes: "Отправить всем",
  announceNo: "Отмена",
  announceDone: (sent: number, failed: number) => `Отправлено ${sent}, не доставлено ${failed}.`,
  announceExpired: "Подтверждение устарело. Пришли /announce ещё раз.",
  announceCancelled: "Рассылка отменена.",
  inviteCreated: (code: string, link: string, note: string | null, uses = 1, days = 7) =>
    `Новый код: ${code}\n${uses === 1 ? "Для одного человека" : `Для ${uses} человек`}, действует ${days} ${days % 10 === 1 && days % 100 !== 11 ? "день" : [2, 3, 4].includes(days % 10) && ![12, 13, 14].includes(days % 100) ? "дня" : "дней"}.${note ? `\nЗаметка: ${note}` : ""}\n\nСсылка: ${link}`,
  shareButton: "Переслать",
  inviteShareText: "Приглашение в демо Lefiria: нажми на ссылку и открой бота.",
  inviteTooMany: "Слишком много попыток. Попробуй ещё раз через час.",
  requestsNone: "Новых заявок нет.",
  // Этап 5 (SPEC F-7, F-52, F-58, F-60)
  inviteFriend:
    "Пока в демо зовёт только основатель. Перешли другу ссылку: он оставит заявку, и основатель посмотрит её лично.",
  inviteFriendShare: "Демо Lefiria — голосовой помощник для блогеров. Оставь заявку по ссылке.",
  inviteNewUsage: "Формат: /invite_new 5 14 заметка — код на 5 человек на 14 дней. Человек от 1 до 50, дней от 1 до 90.",
  loggedOutAll: "Все входы закрыты на всех устройствах. Войти снова: /login.",
  deleteAsk:
    "Удалить аккаунт и все данные? Разговоры, рацион, темы, сценарии, места с фото и конкуренты сотрутся навсегда, вернуть их будет нельзя.",
  deleteYes: "Удалить навсегда",
  deleteNo: "Отмена",
  deleteCancelled: "Ничего не удалено.",
  deleteExpired: "Подтверждение устарело. Если всё ещё хочешь удалить аккаунт, пришли /delete.",
  deleteDone: "Аккаунт и все данные удалены. Захочешь вернуться — пришли /start и оставь заявку.",
  deleteGone: "Аккаунта уже нет.",
  usersHead: (n: number) => `Внутри: ${n}`,
  userLine: (i: number, who: string, tgId: number, tags: string, seen: string, minutes: number, spend: string) =>
    `${i}. ${who}, ID ${tgId}${tags}\n   последний вход: ${seen}; голос за 7 дней: ${minutes} мин; за месяц: ${spend}`,
  never: "ещё не было",
  tagOwner: ", основатель",
  tagBlocked: ", доступ закрыт",
  stats: (month: string, spent: string, cap: string, pct: number, left: string) =>
    `Расход за ${month}: ${spent} из ${cap} (${pct}%). Осталось ${left}.`,
  statsNone: "Платных вызовов в этом месяце ещё не было.",
  statsPaused: "Платные функции на паузе. Вернуть: /resume_all.",
  statsRunning: "Платные функции работают.",
  kind: {
    llm_live: "Разговор (Haiku)",
    llm_scripts: "Темы и сценарии (Opus)",
    llm_research: "Разбор (Opus)",
    stt: "Распознавание речи",
    tts: "Озвучка",
    apify: "Сбор роликов (Apify)",
  } as Record<string, string>,
  capUsage: "Формат: /cap 40 — потолок расходов в месяц, в долларах, от 0 до 1000.",
  capSet: (cap: string, spent: string, pct: number) => `Потолок: ${cap} в месяц. Потрачено ${spent} (${pct}%).`,
  limitUsage: "Формат: /limit 600 — секунды голоса в день на блогера, от 60 до 7200.",
  limitSet: (sec: number) => `Голос в день на блогера: ${sec} с (${Math.round(sec / 6) / 10} мин).`,
  userUsage: (cmd: string) => `Формат: /${cmd} <id> — Telegram ID из /users или @username.`,
  userNotFound: "Такого пользователя нет. Пришли Telegram ID из /users или @username.",
  ownerNotBlockable: "Основателю доступ закрыть нельзя.",
  blockedUser: (who: string) => `Доступ закрыт: ${who}. Входы на всех устройствах сброшены.`,
  unblockedUser: (who: string) => `Доступ открыт: ${who}.`,
  paused: "Платные функции на паузе: голос, сценарии и разбор остановлены. Вернуть: /resume_all.",
  resumedAll: "Платные функции снова работают.",
  researchQueued: (who: string) => `Разбор для ${who} поставлен в очередь, начнётся в течение минуты.`,
  researchNoCompetitors: (who: string) => `У ${who} нет конкурентов: разбирать нечего.`,
  researchRunning: (who: string) => `У ${who} разбор уже идёт.`,
  researchStopped: "Платные функции остановлены (потолок или пауза): разбор не запущен.",
  cap50: (spent: string, cap: string, raise: string) => `Расход за месяц: ${spent}, половина потолка ${cap}. Поднять потолок: /cap ${raise}.`,
  cap80: (spent: string, cap: string, until: string, raise: string) =>
    `Расход за месяц: ${spent}, это 80% потолка ${cap}. На 100% платные функции остановятся до ${until}. Поднять потолок: /cap ${raise}.`,
  cap100: (cap: string, until: string, raise: string) =>
    `Потолок ${cap} достигнут: платные функции остановлены до ${until}, блогеры видят «Перерыв». Поднять потолок: /cap ${raise}.`,
} as const;

/** 4,12 $ */
export const usd = (n: number) => `${n.toFixed(2).replace(".", ",")} $`;

/** The month's cap notifications for the owner (F-58): what jobs-tick sends at 50, 80 and 100 %. */
export function capNote(level: 50 | 80 | 100, spent: number, cap: number, now: Date): string {
  const until = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${nextMonthStart(now)}T00:00:00Z`));
  const raise = String(Math.max(Math.ceil(cap * 1.5), Math.ceil(spent) + 5));
  if (level === 50) return T.cap50(usd(spent), usd(cap), raise);
  if (level === 80) return T.cap80(usd(spent), usd(cap), until, raise);
  return T.cap100(usd(cap), until, raise);
}
