import type { CliIo } from '../io'
import type { OptionValues } from '../options'

/** What every CLI command receives: its positional arguments and the parsed options. */
export interface CommandContext {
  /** The arguments after the command name. */
  positionals: string[]
  io: CliIo
  /** Every option as given, for the options only one command reads. */
  values: OptionValues
  /** Print machine-readable JSON instead of text. */
  json: boolean
  /** Run everything but the save. */
  dryRun: boolean
  /** Where `apply` writes the batch that reverts it. */
  inverseOut: string | null
  /** Where `create` writes a new plan file instead of creating it on the backend. */
  out: string | null
  /** The description `create` gives a new backend plan. */
  description: string | null
}
