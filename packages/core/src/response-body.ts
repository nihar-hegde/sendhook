/** The most of a response body Sendhook keeps (spec §8): 4 KB. */
export const maxResponseBodyBytes = 4096;

const decoder = new TextDecoder("utf-8", { fatal: false });
const encoder = new TextEncoder();

/**
 * The response body as stored in `attempts.response_body`.
 *
 * The bytes come from the receiver, so nothing about them can be trusted: invalid UTF-8
 * becomes U+FFFD, and U+0000 is removed because a Postgres `text` column can't hold it.
 * The cut to 4096 bytes comes last and counts UTF-8 bytes of the decoded text: decoding
 * can make the text longer (one invalid byte becomes a 3-byte U+FFFD), and the column has
 * `CHECK (octet_length(response_body) <= 4096)`.
 */
export function toStoredResponseBody(bytes: Uint8Array): string {
  const text = decoder.decode(bytes).replaceAll("\u0000", "");
  let stored = "";
  let storedBytes = 0;
  // Iterating a string yields whole code points, so a character is never split.
  for (const character of text) {
    storedBytes += encoder.encode(character).length;
    if (storedBytes > maxResponseBodyBytes) break;
    stored += character;
  }
  return stored;
}
