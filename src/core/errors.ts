/** Input broke a rule from the sync contract; `field` names the offender. */
export class ValidationError extends Error {
  constructor(
    public readonly field: string,
    message?: string,
  ) {
    super(message ?? `Invalid ${field}`);
    this.name = 'ValidationError';
  }
}

/** The entry is from an earlier IST day, so only an admin can change it. */
export class DayLockedError extends Error {
  constructor(public readonly businessDate: string) {
    super(`Entry from ${businessDate} is locked`);
    this.name = 'DayLockedError';
  }
}

/** No local record with that id. */
export class NotFoundError extends Error {
  constructor(public readonly entity: string, public readonly id: string) {
    super(`${entity} ${id} not found`);
    this.name = 'NotFoundError';
  }
}
