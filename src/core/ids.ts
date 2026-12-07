import { uuidv7 } from 'uuidv7';

/** New UUIDv7 string. Ids sort by creation time. */
export function newId(): string {
  return uuidv7();
}
