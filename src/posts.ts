/** Reads the posts of the Docusaurus blog plugin from the site's loaded content. */
import type { Entry } from './entries.js'

export const BLOG_PLUGIN = 'docusaurus-plugin-content-blog'

export interface SiteInfo {
  url: string
  trailingSlash?: boolean
}

/**
 * Posts without a date in their front matter or file name get one from Git or the file system,
 * which makes old posts look new on a fresh checkout. They are left out.
 */
function hasOwnDate(metadata: any): boolean {
  return Boolean(metadata?.frontMatter?.date) || /\d{4}[-/]\d{2}[-/]\d{2}/.test(String(metadata?.source ?? ''))
}

function pageUrl(permalink: string, site: SiteInfo): string {
  let path = permalink
  if (site.trailingSlash === true) path = path.replace(/\/*$/, '/')
  if (site.trailingSlash === false && path !== '/') path = path.replace(/\/+$/, '')
  return new URL(path, site.url).href
}

export function blogEntries(
  allContent: Record<string, any> | undefined,
  site: SiteInfo,
  pluginIds?: string[],
): Entry[] {
  const entries: Entry[] = []
  for (const [id, content] of Object.entries<any>(allContent?.[BLOG_PLUGIN] ?? {})) {
    if (pluginIds?.length && !pluginIds.includes(id)) continue
    for (const post of content?.blogPosts ?? []) {
      const metadata = post?.metadata
      if (!metadata?.permalink || !metadata.title || !metadata.date) continue
      const front = metadata.frontMatter ?? {}
      if (metadata.unlisted || front.unlisted || front.draft || !hasOwnDate(metadata)) continue
      entries.push({
        url: pageUrl(metadata.permalink, site),
        title: String(metadata.title),
        description: metadata.description ? String(metadata.description) : undefined,
        date: metadata.date,
      })
    }
  }
  return entries
}
