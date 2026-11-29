const inspectSymbol = Symbol.for("nodejs.util.inspect.custom");
const placeholder = "[redacted]";

/**
 * Holds a secret value (a database URL with a password, an admin password) so it can't
 * leak by accident. Logging, `String()`, template literals, `JSON.stringify` and
 * `util.inspect` all print `[redacted]`. Code that really needs the value calls
 * `reveal()`, which is easy to find in review.
 */
export class Redacted<T> {
  readonly #value: T;

  constructor(value: T) {
    this.#value = value;
  }

  reveal(): T {
    return this.#value;
  }

  toString(): string {
    return placeholder;
  }

  toJSON(): string {
    return placeholder;
  }

  [inspectSymbol](): string {
    return placeholder;
  }
}
