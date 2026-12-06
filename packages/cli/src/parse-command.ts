import { parseArgs } from "node:util";
import { isProjectSlug } from "@sendhook/core";

export type Command =
  | { readonly kind: "help" }
  | { readonly kind: "migrate" }
  | {
      readonly kind: "init";
      readonly slug: string;
      readonly projectName: string;
    }
  /** The command line is wrong. `problem` says how, for the user. */
  | { readonly kind: "usage-error"; readonly problem: string };

export const usage = `Usage: sendhook <command> [options]

Commands:
  migrate          Apply database migrations. Safe to run from several places at once.
  init             Migrate, create the project if it doesn't exist, and print a new API key.
    --slug <slug>    The project's slug (default: "default"): lowercase letters, digits and
                     hyphens, starting with a letter or digit, at most 63 characters.
    --name <name>    The project's name when it's created (default: the slug).

Options:
  -h, --help       Show this help.

Environment:
  DATABASE_URL     The Postgres connection string (required).

init prints the API key, and nothing else, on stdout, so it can be captured:
  KEY=$(sendhook init)
Everything else goes to stderr. Exit codes: 0 ok, 1 failed, 2 wrong usage.
`;

const maxProjectNameLength = 100;

/**
 * Turns the command line into a command. A wrong command line is a return value, not an
 * exception: it's an expected outcome, and the caller answers it with exit code 2.
 * Parsing is strict, so a mistyped flag is an error rather than being ignored.
 */
export function parseCommand(args: readonly string[]): Command {
  const [name, ...rest] = args;
  try {
    switch (name) {
      case undefined:
      case "help":
      case "-h":
      case "--help":
        return { kind: "help" };
      case "migrate": {
        const { values } = parseArgs({
          args: rest,
          options: { help: { type: "boolean", short: "h" } },
          strict: true,
          allowPositionals: false,
        });
        return values.help === true ? { kind: "help" } : { kind: "migrate" };
      }
      case "init":
        return parseInit(rest);
      default:
        return {
          kind: "usage-error",
          problem: `Unknown command "${name}".`,
        };
    }
  } catch (error) {
    if (isParseArgsError(error)) {
      return { kind: "usage-error", problem: error.message };
    }
    throw error;
  }
}

function parseInit(args: readonly string[]): Command {
  const { values } = parseArgs({
    args: [...args],
    options: {
      slug: { type: "string" },
      name: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
    strict: true,
    allowPositionals: false,
  });
  if (values.help === true) {
    return { kind: "help" };
  }
  const slug = values.slug ?? "default";
  if (!isProjectSlug(slug)) {
    return {
      kind: "usage-error",
      problem:
        "--slug must be lowercase letters, digits and hyphens, start with a letter or digit, and be at most 63 characters.",
    };
  }
  const projectName = values.name ?? slug;
  if (
    projectName.trim() === "" ||
    projectName.length > maxProjectNameLength ||
    projectName.includes("\u0000")
  ) {
    return {
      kind: "usage-error",
      problem: `--name must be 1 to ${maxProjectNameLength} characters.`,
    };
  }
  return { kind: "init", slug, projectName };
}

/** `parseArgs` reports a bad command line as a `TypeError` with an `ERR_PARSE_ARGS_*` code. */
function isParseArgsError(error: unknown): error is TypeError {
  return (
    error instanceof TypeError &&
    "code" in error &&
    typeof error.code === "string" &&
    error.code.startsWith("ERR_PARSE_ARGS_")
  );
}
