// Bot texts (SPEC §13). Russian only in version 1.
export const T = {
  welcome: (name: string) =>
    `Привет, ${name}. Я Efirio — голосовой помощник для блогера. Открой приложение и нажми на волну внизу экрана.`,
  inviteRequired: "Доступ пока по приглашениям. Попроси ссылку у того, кто уже внутри.",
  inviteUsedUp: "Это приглашение уже использовано.",
  blocked: "Доступ к Efirio закрыт.",
  openButton: "Открыть Efirio",
  loginLink: "Ссылка для входа действует 10 минут.",
  loginButton: "Войти",
  loginConfirm: (device: string) => `Вход в Efirio на новом устройстве (${device}). Какой код на экране?`,
  notMe: "Это не я",
  loginOk: "Готово, возвращайся в приложение.",
  loginDenied: "Вход отклонён.",
  loginExpired: "Запрос входа устарел. Обнови страницу входа и попробуй ещё раз.",
  loginTaken: "Этот запрос входа уже занят.",
  help: "Команды: /login — ссылка для входа, /stop и /resume — уведомления, /help — эта подсказка. Всё остальное в приложении.",
  stopped: "Уведомления выключены. Вернуть: /resume.",
  resumed: "Уведомления включены.",
  unknownCommand: "Не знаю такой команды. Подсказка: /help.",
} as const;
