/** Turns new blog posts into SupaBird drafts, once each. */
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { SupaBirdClient, SupaBirdError, fillTemplate, mentions, type ClientOptions, type Network } from './core.js'

export interface Entry {
  url: string
  title: string
  description?: string
  date: string | number | Date
}

export interface ShareOptions {
  /** Draft text. Placeholders: `{title}`, `{description}`, `{url}`. Default `{title}\n\n{url}`. */
  template?: string
  /** Networks saved with the draft. Default: X only. */
  networks?: Network[]
  /** Social set the draft is saved in (name or id). Default: your default set. */
  socialSet?: string
  /** Only posts dated within this many days get a draft. Default 7. */
  maxAgeDays?: number
  /** At most this many drafts per build, newest first. Default 3. */
  maxPerBuild?: number
}

export interface Logger {
  info: (message: string) => void
  warn: (message: string) => void
}

type State = Record<string, { id?: string; status: string; at: string }>

/** The same post with or without a trailing slash. */
const keyOf = (url: string) => url.replace(/\/+$/, '')

async function readState(path: string): Promise<State> {
  try {
    return JSON.parse(await readFile(path, 'utf8')).shared ?? {}
  } catch (error: any) {
    if (error.code === 'ENOENT') return {}
    throw new Error(`Cannot read ${path}: ${error.message}. Fix or delete the file.`)
  }
}

async function writeState(path: string, shared: State) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `${JSON.stringify({ shared }, null, 2)}\n`)
}

/** Posts that are recent and not in the future, newest first. */
export function recent(entries: Entry[], maxAgeDays: number, now: Date): Entry[] {
  const oldest = now.getTime() - maxAgeDays * 86_400_000
  return entries
    .map((entry) => ({ entry, time: new Date(entry.date).getTime() }))
    // A day of slack for dates written without a time zone.
    .filter(({ time }) => time >= oldest && time <= now.getTime() + 86_400_000)
    .sort((a, b) => b.time - a.time)
    .map(({ entry }) => entry)
}

export async function shareEntries(
  entries: Entry[],
  options: ShareOptions,
  { client, statePath, logger, now = new Date() }: {
    client: ClientOptions
    statePath: string
    logger: Logger
    now?: Date
  },
): Promise<void> {
  const maxAgeDays = options.maxAgeDays ?? 7
  const candidates = recent(entries, maxAgeDays, now)
  if (!candidates.length) {
    logger.info(`No blog posts from the last ${maxAgeDays} days.`)
    return
  }
  const state = await readState(statePath)
  const fresh = candidates.filter((entry) => !state[keyOf(entry.url)])
  if (!fresh.length) {
    logger.info('No new blog posts.')
    return
  }

  // Fail before creating anything if the state can't be kept.
  await writeState(statePath, state)
  const api = new SupaBirdClient(client)
  // If this fails nothing is created: a duplicate is worse than a missed draft.
  const existing = await api.existingTexts(options.socialSet)
  const max = options.maxPerBuild ?? 3
  let created = 0
  for (const entry of fresh) {
    if (created >= max) {
      logger.info(`Stopped at maxPerBuild (${max}).`)
      break
    }
    const key = keyOf(entry.url)
    if (mentions(existing, entry.url)) {
      state[key] = { status: 'exists', at: now.toISOString() }
      await writeState(statePath, state)
      logger.info(`Already in SupaBird: ${entry.url}`)
      continue
    }
    const text = fillTemplate(
      options.template ?? '{title}\n\n{url}',
      { title: entry.title, description: entry.description ?? '', url: entry.url },
      ['description', 'title'],
    )
    try {
      const saved = await api.saveDraft({ text, networks: options.networks, socialSet: options.socialSet })
      created++
      existing.push(text)
      state[key] = { id: saved.id, status: 'draft', at: now.toISOString() }
      await writeState(statePath, state)
      logger.info(`Saved a draft: ${entry.url}`)
      for (const note of saved.notes) logger.warn(note)
    } catch (error) {
      logger.warn(`Could not save a draft for ${entry.url}: ${(error as Error).message}`)
      // The next post would fail the same way.
      if (!(error instanceof SupaBirdError) || [401, 402, 409, 429].includes(error.status)) break
    }
  }
}
