import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import supabird, { type Options } from '../src/index.js'
import { blogEntries } from '../src/posts.js'
import { mockApi } from './mock.js'

let api: Awaited<ReturnType<typeof mockApi>> | undefined
const logs: string[] = []

beforeEach(() => {
  logs.length = 0
  vi.spyOn(console, 'log').mockImplementation((m) => void logs.push(m))
  vi.spyOn(console, 'warn').mockImplementation((m) => void logs.push(`WARN ${m}`))
})
afterEach(async () => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  await api?.close()
  api = undefined
})

const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()
const post = (title: string, date = ago(0), extra: Record<string, unknown> = {}) => ({
  metadata: { title, date, permalink: `/blog/${title.toLowerCase()}`, description: 'About', frontMatter: { date }, source: '@site/blog/x.md', ...extra },
})
const content = (...posts: unknown[]) => ({ 'docusaurus-plugin-content-blog': { default: { blogPosts: posts } } })

const siteDir = () => mkdtemp(join(tmpdir(), 'sb-'))
async function build(dir: string, allContent: any, options: Options = {}, context: any = {}) {
  const plugin = supabird({ siteDir: dir, siteConfig: { url: 'https://example.com' }, ...context }, options)
  await plugin.allContentLoaded({ allContent })
  await plugin.postBuild()
}

async function withKey(override?: Parameters<typeof mockApi>[0]) {
  api = await mockApi(override)
  vi.stubEnv('SUPABIRD_API_KEY', 'sb_live_test')
  vi.stubEnv('SUPABIRD_API_URL', api.url)
  return api
}
const titles = () => api!.writes().map((c) => c.body.text.split('\n')[0])

describe('postBuild', () => {
  it('saves one draft per new post and nothing on the next build', async () => {
    await withKey()
    const dir = await siteDir()
    const all = content(post('New'), post('Old', '2020-01-01'))
    await build(dir, all)
    await build(dir, all)
    expect(api!.writes().map((c) => [c.path, c.body])).toEqual([['/v1/drafts', { text: 'New\n\nhttps://example.com/blog/new' }]])
    expect(api!.writes()[0].auth).toBe('Bearer sb_live_test')
    const state = JSON.parse(await readFile(join(dir, '.supabird-shared.json'), 'utf8')).shared
    expect(state['https://example.com/blog/new']).toMatchObject({ status: 'draft' })
  })

  it('does not repeat a post on a machine without the state file, or after trailingSlash changes', async () => {
    await withKey()
    await build(await siteDir(), content(post('A')))
    await build(await siteDir(), content(post('A')))
    await build(await siteDir(), content(post('A')), {}, { siteConfig: { url: 'https://example.com', trailingSlash: true } })
    expect(api!.writes()).toHaveLength(1)
  })

  it('gives an existing blog at most 3 drafts, newest first', async () => {
    await withKey()
    const old = Array.from({ length: 200 }, (_, i) => post(`Old${i}`, ago(30 + i)))
    await build(await siteDir(), content(...old, post('D', ago(4)), post('C', ago(3)), post('A', ago(1)), post('B', ago(2))))
    expect(titles()).toEqual(['A', 'B', 'C'])
  })

  it('is off without a key', async () => {
    api = await mockApi()
    vi.stubEnv('SUPABIRD_API_KEY', '')
    vi.stubEnv('SUPABIRD_API_URL', api.url)
    const dir = await siteDir()
    await build(dir, content(post('A')))
    expect(api.calls).toHaveLength(0)
    await expect(readFile(join(dir, '.supabird-shared.json'))).rejects.toThrow()
    expect(logs.join('\n')).toContain('the plugin is off')
  })

  it('is off with enabled: false and for translated builds', async () => {
    await withKey()
    await build(await siteDir(), content(post('A')), { enabled: false })
    await build(await siteDir(), content(post('A')), {}, { i18n: { currentLocale: 'fr', defaultLocale: 'en' } })
    expect(api!.calls).toHaveLength(0)
  })

  it.each([401, 402, 500])('does not break the build on %s', async (status) => {
    await withKey(() => ({ status, body: { error: 'no' } }))
    await expect(build(await siteDir(), content(post('A')))).resolves.toBeUndefined()
    expect(api!.writes()).toHaveLength(0)
    expect(logs.join('\n')).toContain('WARN [supabird] Nothing saved')
  })

  it('does not break the build when the API cannot be reached or the state file is broken', async () => {
    vi.stubEnv('SUPABIRD_API_KEY', 'sb_live_test')
    vi.stubEnv('SUPABIRD_API_URL', 'http://127.0.0.1:1')
    await expect(build(await siteDir(), content(post('A')))).resolves.toBeUndefined()
    const dir = await siteDir()
    await writeFile(join(dir, '.supabird-shared.json'), '{broken')
    await expect(build(dir, content(post('A')))).resolves.toBeUndefined()
    expect(logs.join('\n')).toContain('Cannot read')
  })

  it('retries a draft that failed on the next build', async () => {
    let fail = true
    await withKey((c) => (c.method === 'POST' && fail ? { status: 500, body: { error: 'server_error' } } : undefined))
    const dir = await siteDir()
    await build(dir, content(post('A'), post('B', ago(1))))
    fail = false
    await build(dir, content(post('A'), post('B', ago(1))))
    expect(titles()).toEqual(['A', 'B', 'A', 'B'])
    expect(api!.drafts).toHaveLength(2)
  })

  it('sends networks, social set and template', async () => {
    await withKey()
    await build(await siteDir(), content(post('A')), { networks: ['x', 'linkedin'], socialSet: 'Main', template: 'New: {title} {url}' })
    expect(api!.writes()[0].body).toEqual({ text: 'New: A https://example.com/blog/a', networks: ['x', 'linkedin'], social_set: 'Main' })
  })

  it('never calls a posting or scheduling endpoint', async () => {
    await withKey()
    await build(await siteDir(), content(post('A')), { schedule: 'next_slot' } as Options)
    expect(api!.writes().map((c) => c.path)).toEqual(['/v1/drafts'])
    expect(JSON.stringify(api!.writes()[0].body)).not.toMatch(/scheduled_at|next_slot|post_now/)
  })
})

describe('blogEntries', () => {
  const site = { url: 'https://example.com' }

  it('leaves out unlisted, draft and undated posts', () => {
    const all = content(
      post('Listed'),
      post('Unlisted', ago(0), { unlisted: true }),
      post('Draft', ago(0), { frontMatter: { draft: true, date: ago(0) } }),
      post('Undated', ago(0), { frontMatter: {}, source: '@site/blog/hello.md' }),
      post('Named', ago(0), { frontMatter: {}, source: '@site/blog/2026-01-01-hello.md' }),
    )
    expect(blogEntries(all, site).map((e) => e.title)).toEqual(['Listed', 'Named'])
  })

  it('reads every blog instance unless told otherwise, and follows trailingSlash', () => {
    const all = { 'docusaurus-plugin-content-blog': { default: { blogPosts: [post('A')] }, news: { blogPosts: [post('B')] } } }
    expect(blogEntries(all, site)).toHaveLength(2)
    expect(blogEntries(all, { ...site, trailingSlash: true }, ['news']).map((e) => e.url)).toEqual(['https://example.com/blog/b/'])
    expect(blogEntries(undefined, site)).toEqual([])
  })
})
