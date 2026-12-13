/** Доменные ошибки с явным статусом для API и планировщика. */
export class AppError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly httpStatus = 400,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

/** Требуется ручное действие пользователя (капча). */
export class CaptchaRequiredError extends AppError {
  constructor(message = 'Мешок требует подтверждение (CAPTCHA)') {
    super(message, 'captcha_required', 409);
  }
}

export class NotLoggedInError extends AppError {
  constructor(message = 'Нет авторизации на meshok.net') {
    super(message, 'not_logged_in', 401);
  }
}
