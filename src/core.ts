/**
 * Small SupaBird REST client (https://api.supabird.io/v1/docs), drafts only.
 * It has no way to post or schedule.
 */

export const DEFAULT_BASE_URL = 'https://api.supabird.io'

export type Network = 'x' | 'linkedin' | 'threads' | 'bluesky' | 'instagram' | 'tiktok' | 'all'

export interface ClientOptions {
  apiKey: string
  baseUrl?: string
  userAgent?: string
  /** Retries of a 429, waiting `Retry-After` each time. Default 2. */
  maxRetries?: number
  /** How long one request may take in ms. Default 20000. */
  timeoutMs?: number
  sleep?: (ms: number) => Promise<unknown>
}

export interface DraftInput {
  text: string
  networks?: Network[]
  socialSet?: string
}

export class SupaBirdError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message)
    this.name = 'SupaBirdError'
  }
}

function explain(status: number, code: string, message: string, data: any): string {
  if (status === 401) {
    return `${message || 'The SupaBird API key is not valid.'} Check SUPABIRD_API_KEY (create a key in SupaBird at Profile > API & Apps).`
  }
  if (status === 402) {
    return `${message || 'This call needs a paid plan.'} The SupaBird API needs a SupaBird paid plan or free trial.`
  }
  if (code === 'social_set_required') {
    const names = (Array.isArray(data?.social_sets) ? data.social_sets : [])
      .map((set: any) => (typeof set === 'string' ? set : set?.name))
      .filter(Boolean)
    return `${message} Set the socialSet option${names.length ? ` to one of: ${names.join(', ')}` : ''}.`
  }
  return message || `SupaBird API answered ${status}.`
}

export class SupaBirdClient {
  constructor(private options: ClientOptions) {}

  private async request(
    method: 'GET' | 'POST',
    path: string,
    { query, body }: { query?: Record<string, string | number | undefined>; body?: unknown } = {},
  ): Promise<any> {
    const url = new URL((this.options.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '') + path)
    for (const [name, value] of Object.entries(query ?? {})) {
      if (value !== undefined && value !== '') url.searchParams.set(name, String(value))
    }
    const sleep = this.options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)))

    for (let attempt = 0; ; attempt++) {
      const response = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${this.options.apiKey}`,
          Accept: 'application/json',
          'User-Agent': this.options.userAgent ?? 'supabird-node',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 20_000),
      })
      const raw = await response.text()
      let data: any
      try {
        data = raw ? JSON.parse(raw) : undefined
      } catch {
        data = { message: raw.slice(0, 200) }
      }
      if (response.ok) return data

      const retryAfter = Number(response.headers.get('retry-after')) || 5
      // A 429 was refused before anything happened, so sending it again is safe.
      if (response.status === 429 && attempt < (this.options.maxRetries ?? 2) && retryAfter <= 60) {
        await sleep(retryAfter * 1000)
        continue
      }
      const code = String(data?.error ?? `http_${response.status}`)
      throw new SupaBirdError(response.status, code, explain(response.status, code, String(data?.message ?? ''), data))
    }
  }

  /** `POST /v1/drafts`. Returns the draft's id and the networks SupaBird warned about. */
  async saveDraft(input: DraftInput): Promise<{ id?: string; notes: string[] }> {
    const body: Record<string, unknown> = { text: input.text }
    if (input.networks?.length) body.networks = input.networks
    if (input.socialSet) body.social_set = input.socialSet
    const data = await this.request('POST', '/v1/drafts', { body })
    return { id: data?.id, notes: (data?.warnings ?? []).map((n: any) => `${n.network}: ${n.message ?? ''}`) }
  }

  /** The texts of the newest drafts, scheduled and published posts: used to avoid duplicates. */
  async existingTexts(socialSet?: string): Promise<string[]> {
    const texts: string[] = []
    // Path, largest page the API allows, most pages to read.
    const lists: [string, number, number][] = [
      ['/v1/drafts', 50, 10],
      ['/v1/posts/scheduled', 100, 3],
      ['/v1/posts/published', 25, 8],
    ]
    for (const [path, limit, maxPages] of lists) {
      let cursor: string | undefined
      for (let page = 0; page < maxPages; page++) {
        const data = await this.request('GET', path, { query: { limit, cursor, social_set: socialSet } })
        for (const item of data?.data ?? []) texts.push(String(item.content ?? item.text ?? ''))
        if (!data?.has_more || !data.next_cursor) break
        cursor = data.next_cursor
      }
    }
    return texts
  }
}

/** True when one of the texts links to `url` (and not just to a longer URL that starts the same). */
export function mentions(texts: string[], url: string): boolean {
  const escaped = url.replace(/\/+$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`${escaped}/?(?![\\w\\-/%#?=&]|\\.\\w)`)
  return texts.some((text) => pattern.test(text))
}

/**
 * Fills `{name}` placeholders. When the result is longer than `limit` characters (a link counts
 * as 23, as on X), the `shrink` value is cut with "…".
 */
export function fillTemplate(
  template: string,
  values: Record<string, string>,
  shrink: string[] = [],
  limit = 280,
): string {
  const render = () =>
    template
      .replace(/\{(\w+)\}/g, (match, key) => values[key] ?? match)
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  const length = (text: string) => [...text.replace(/https?:\/\/\S+/g, 'x'.repeat(23))].length

  values = { ...values }
  let text = render()
  for (const key of shrink) {
    const excess = length(text) - limit
    if (excess <= 0) break
    const chars = [...(values[key] ?? '')]
    const keep = chars.length - excess - 1
    values[key] = keep > 0 ? `${chars.slice(0, keep).join('').trimEnd()}…` : ''
    text = render()
  }
  return text
}
