import { SITE_ORIGIN } from '../../src/utils/seo'
import type { Bindings } from './types'

const IMAGE_URL = /(?:https?:\/\/[^\s<>"'()\\]+|\/api\/media)\/(images\/(?:cover|content)\/\d{4}\/\d{2}\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.(?:jpg|png|webp))/gi

function ownedImageKeys(sources: string[], env: Bindings) {
  const keys = new Set<string>()
  const publicBase = env.MEDIA_PUBLIC_URL?.replace(/\/+$/, '')
  for (const source of sources) {
    for (const match of source.matchAll(IMAGE_URL)) {
      const url = new URL(match[0], SITE_ORIGIN)
      const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      const mediaPath = url.pathname.startsWith('/api/media/')
      const site = url.origin === SITE_ORIGIN || url.origin === env.ALLOWED_ORIGIN || local
      if ((publicBase && match[0] === `${publicBase}/${match[1]}`) || (mediaPath && site)) keys.add(match[1])
    }
  }
  return keys
}

export async function cleanupDeletedMedia(env: Bindings) {
  try {
    let imageBudget = 10
    const tasks = await env.DB.prepare(`SELECT id, sources FROM media_cleanup_tasks
      ORDER BY attempts ASC, id ASC LIMIT 10`).all<{ id: number; sources: string }>()
    for (const task of tasks.results) {
      try {
        const keys = [...ownedImageKeys(JSON.parse(task.sources) as string[], env)]
        const remainingKeys = [...keys]
        for (const key of keys.slice(0, imageBudget)) {
          imageBudget--
          // Include drafts, archived announcements and avatars when checking shared images.
          await env.DB.prepare(`INSERT OR IGNORE INTO media_cleanup_objects (key, task_id)
            SELECT ?, ? WHERE NOT EXISTS (
            SELECT 1 FROM games WHERE instr(cover_url, ?) > 0 OR instr(description, ?) > 0
            UNION ALL SELECT 1 FROM announcements WHERE instr(content, ?) > 0
            UNION ALL SELECT 1 FROM users WHERE instr(avatar_url, ?) > 0
          )`).bind(key, task.id, key, key, key, key).run()
          const claimed = await env.DB.prepare('SELECT task_id FROM media_cleanup_objects WHERE key = ?')
            .bind(key).first<{ task_id: number }>()
          if (claimed?.task_id === task.id) await env.MEDIA.delete(key)
          remainingKeys.shift()
        }
        if (remainingKeys.length) {
          await env.DB.prepare('UPDATE media_cleanup_tasks SET sources = ? WHERE id = ?')
            .bind(JSON.stringify(remainingKeys.map(key => `/api/media/${key}`)), task.id).run()
        } else {
          await env.DB.prepare('DELETE FROM media_cleanup_tasks WHERE id = ?').bind(task.id).run()
        }
      } catch (cause) {
        console.error('media_cleanup_failed', { taskId: task.id, cause: String(cause) })
        await env.DB.prepare('UPDATE media_cleanup_tasks SET attempts = attempts + 1 WHERE id = ?').bind(task.id).run()
      }
      if (!imageBudget) break
    }
    const remaining = await env.DB.prepare('SELECT EXISTS (SELECT 1 FROM media_cleanup_tasks) AS pending').first<{ pending: number }>()
    return { mediaCleanupPending: Boolean(remaining?.pending) }
  } catch (cause) {
    console.error('media_cleanup_unavailable', { cause: String(cause) })
    return { mediaCleanupPending: true }
  }
}
