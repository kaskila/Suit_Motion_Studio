export class DbError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class NotFoundError extends DbError {}
export class InsufficientCreditsError extends DbError {
  constructor(
    public readonly balance: number,
    public readonly needed: number,
  ) {
    super(`Not enough credits: balance ${balance}, needed ${needed}`);
  }
}
export class BrandSuspendedError extends DbError {}
export class DailyJobCapError extends DbError {}
export class LedgerConflictError extends DbError {}
export class ForbiddenError extends DbError {}
