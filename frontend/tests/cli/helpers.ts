import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { parsePlanJson } from '@/export/jsonExport'
import type { PlanDocument } from '@/types/plan'

import type { CliIo } from '../../cli/io'
import { run } from '../../cli/run'

/** A {@link CliIo} that records what the CLI printed. */
export interface RecordingIo extends CliIo {
  readonly stdout: string[]
  readonly stderr: string[]
}

export function recordingIo(stdin = ''): RecordingIo {
  const stdout: string[] = []
  const stderr: string[] = []
  return {
    stdout,
    stderr,
    out: (text) => stdout.push(text),
    err: (text) => stderr.push(text),
    readStdin: () => Promise.resolve(stdin),
  }
}

/** The outcome of one CLI invocation. */
export interface CliOutcome {
  status: number
  stdout: string
  stderr: string
}

/** Runs the CLI in-process, as `plan <args>` would from a shell. */
export async function runCli(args: readonly string[], stdin = ''): Promise<CliOutcome> {
  const io = recordingIo(stdin)
  const status = await run(args, io)
  return { status, stdout: io.stdout.join('\n'), stderr: io.stderr.join('\n') }
}

/** A fresh temporary directory for one test's files. */
export function temporaryDirectory(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), 'plan-cli-'))
}

/** The document a plan file holds, read the way the CLI and the UI read it. */
export async function readPlanFileDocument(filePath: string): Promise<PlanDocument> {
  return parsePlanJson(await readFile(filePath, 'utf-8'), path.basename(filePath)).document
}
