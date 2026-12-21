import { resolve } from 'node:path'
import { blogEntries } from './posts.js'
import { shareEntries, type Entry, type ShareOptions } from './entries.js'

export type { Network } from './core.js'

export interface Options extends ShareOptions {
  /** Set to false to turn the plugin off, e.g. on preview deployments. Default true. */
  enabled?: boolean
  /** Only these blog plugin instances. Default: all of them. */
  blogPluginIds?: string[]
  /** Where shared posts are remembered, from the site folder. Default `.supabird-shared.json`. */
  stateFile?: string
}

const NAME = 'docusaurus-plugin-supabird'

const logger = {
  info: (message: string) => console.log(`[supabird] ${message}`),
  warn: (message: string) => console.warn(`[supabird] ${message}`),
}

/** The part of Docusaurus's `LoadContext` that is used. */
interface Context {
  siteDir: string
  siteConfig: { url: string; trailingSlash?: boolean }
  i18n?: { currentLocale: string; defaultLocale: string }
}

export default function supabirdPlugin(context: Context, options: Options = {}) {
  let entries: Entry[] = []
  return {
    name: NAME,

    async allContentLoaded({ allContent }: { allContent: Record<string, any> }) {
      try {
        entries = blogEntries(allContent, context.siteConfig, options.blogPluginIds)
      } catch (error) {
        logger.warn(`Could not read the blog posts: ${(error as Error).message}`)
      }
    },

    // Runs only after a successful `docusaurus build`, never in `docusaurus start`.
    async postBuild() {
      try {
        if (options.enabled === false) return
        // Read here, at build time only. Nothing from it is written into the site.
        const apiKey = process.env.SUPABIRD_API_KEY?.trim()
        if (!apiKey) {
          logger.info('SUPABIRD_API_KEY is not set: the plugin is off.')
          return
        }
        // One draft per post, not one per translation.
        if (context.i18n && context.i18n.currentLocale !== context.i18n.defaultLocale) return
        await shareEntries(entries, options, {
          client: { apiKey, baseUrl: process.env.SUPABIRD_API_URL, userAgent: NAME },
          statePath: resolve(context.siteDir, options.stateFile ?? '.supabird-shared.json'),
          logger,
        })
      } catch (error) {
        // Sharing is extra: it must not break the deploy.
        logger.warn(`Nothing saved: ${(error as Error).message}`)
      }
    },
  }
}
