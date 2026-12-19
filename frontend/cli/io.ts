/** Where the CLI reads and writes: the process in `main.ts`, buffers in tests. */
export interface CliIo {
  /** Writes one line (or block) to standard output. */
  out(text: string): void
  /** Writes one line (or block) to standard error. */
  err(text: string): void
  /** Reads all of standard input, for `apply <plan> -`. */
  readStdin(): Promise<string>
}

/** Exit status when a command succeeds. */
export const EXIT_OK = 0
/** Exit status when a command fails: bad usage, unreadable input, refused or failed save. */
export const EXIT_FAILURE = 1

/** A failure the user can act on: printed as its message alone, without a stack. */
export class CliError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CliError'
  }
}
