# docusaurus-plugin-supabird

A [Docusaurus](https://docusaurus.io) plugin that saves a draft in [SupaBird](https://supabird.io), your social media growth agent, for each new blog post.

After `docusaurus build` succeeds, it takes the recently published blog posts and saves a **draft** with each post's title and link. You review, edit and schedule the drafts in SupaBird. The plugin never posts and never schedules.

## Requirements

- A SupaBird **paid plan or free trial** (the [API](https://api.supabird.io/v1/docs) needs it). SupaBird is a paid app with no free plan.
- An API key: in SupaBird, **Profile → API & Apps**.
- Docusaurus 3, Node.js 20 or newer.

## Set up

```bash
npm install docusaurus-plugin-supabird
```

```js
// docusaurus.config.js
export default {
  url: 'https://example.com', // used to link to your posts
  plugins: ['docusaurus-plugin-supabird'],
}
```

Set the key as an environment variable of your **build**, not in a file you commit:

```bash
SUPABIRD_API_KEY=sb_live_...
```

Without the key the plugin is off.

## Which posts get a draft

A post of the Docusaurus blog gets a draft when:

- it has a date in its front matter (`date:`) or in its file or folder name (`2026-01-31-hello.md`),
- that date is within the last 7 days,
- it isn't a `draft` or `unlisted` post,
- it didn't get a draft before.

At most 3 drafts are saved per build, newest first, so adding the plugin to an existing blog doesn't fill your drafts with old posts. Translated (non-default locale) builds are skipped.

## Options

```js
plugins: [
  ['docusaurus-plugin-supabird', { networks: ['x', 'linkedin'], template: 'New post: {title}\n\n{url}' }],
],
```

| Option          | Default                 | Description |
| --------------- | ----------------------- | ----------- |
| `template`      | `{title}\n\n{url}`      | Draft text. Also `{description}`. A long title or description is shortened to fit 280 characters. |
| `networks`      | X                       | Networks saved with the draft: `x`, `linkedin`, `threads`, `bluesky`, `instagram`, `tiktok`, `all`. Instagram and TikTok need media, which isn't sent: add it in SupaBird. |
| `socialSet`     | your default set        | Name or id of the social set the drafts go to. |
| `maxAgeDays`    | `7`                     | Only posts dated within this many days. |
| `maxPerBuild`   | `3`                     | At most this many drafts per build. |
| `blogPluginIds` | all blogs               | Only these blog plugin instances. |
| `stateFile`     | `.supabird-shared.json` | Where posts that got a draft are remembered. |
| `enabled`       | `true`                  | `false` turns the plugin off, e.g. on preview deployments. |

## No duplicates

Posts that got a draft are written to `.supabird-shared.json` in your site folder. Keep that file between builds if you can. On CI, where it is lost after each build, the plugin also looks for the post's link in your newest drafts, scheduled and published posts before saving. If that check fails, nothing is saved.

On such CI, a draft you delete in SupaBird comes back on the next build while the post is still within `maxAgeDays`, unless the state file is kept. Two builds running at the same moment can also both save a draft.

The draft is saved when the build finishes, which can be before your site is deployed. A SupaBird problem is logged as a warning and never fails your build.

If preview or local builds have the key too, they save drafts as well: give the key to production builds only, or use `enabled`.

```js
['docusaurus-plugin-supabird', { enabled: process.env.VERCEL_ENV === 'production' }]
```

## Links

- [SupaBird](https://supabird.io) · [API docs](https://api.supabird.io/v1/docs) · [Privacy](https://supabird.io/privacy) · [Terms](https://supabird.io/terms)

## License

MIT
