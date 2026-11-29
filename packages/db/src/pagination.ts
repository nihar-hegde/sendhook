import { SendhookError } from "@sendhook/core";

// Keyset pagination (spec §6). A list query asks for one row more than the page size. If
// that extra row comes back, there's another page, and the cursor points just past the
// last row shown. Unlike OFFSET, page 1,000 costs the same as page 1, and rows created
// while a client is paging don't shift items between pages.

/** A list request after the HTTP edge has parsed it (`limit` is 1–200). */
export interface PageRequest {
  readonly limit: number;
  /** The `nextCursor` of the previous page. */
  readonly cursor?: string | undefined;
}

export interface Page<T> {
  readonly items: readonly T[];
  /** `null` on the last page. */
  readonly nextCursor: string | null;
}

/**
 * The cursor is the last row's sort key in base64url. It's opaque to clients, which
 * leaves room to change the format later, but it isn't a secret: the key belongs to a
 * row the caller was just allowed to list.
 */
function encodeCursor(key: string): string {
  return Buffer.from(key, "utf8").toString("base64url");
}

/**
 * Turns a cursor back into a sort key, or throws `invalid_cursor` (400).
 *
 * Node's base64 decoder silently skips characters it doesn't know, so the cursor must
 * also re-encode to exactly itself. The key must then have the shape the list sorts by,
 * which `isKey` checks (and, for IDs, brands the type).
 */
export function decodeCursor<K extends string>(
  cursor: string,
  isKey: (value: string) => value is K,
): K {
  const key = Buffer.from(cursor, "base64url").toString("utf8");
  if (encodeCursor(key) === cursor && isKey(key)) {
    return key;
  }
  throw new SendhookError(
    "invalid_cursor",
    "The cursor is invalid. Pass the nextCursor of the previous page unchanged.",
  );
}

/** Splits a `limit + 1` query result into one page and the cursor for the next. */
export function toPage<T>(
  rows: readonly T[],
  limit: number,
  keyOf: (row: T) => string,
): Page<T> {
  if (rows.length <= limit) {
    return { items: rows, nextCursor: null };
  }
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  // `limit` is at least 1, so `last` always exists here; the check replaces a `!`.
  return {
    items,
    nextCursor: last === undefined ? null : encodeCursor(keyOf(last)),
  };
}
