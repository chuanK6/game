import { expect, test } from '@playwright/test'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { readFileSync, readdirSync } from 'node:fs'
import { Hono } from 'hono'
import admin from '../../worker/src/admin'
import worker from '../../worker/src/index'
import { cleanupDeletedMedia } from '../../worker/src/mediaCleanup'
import type { AppEnv } from '../../worker/src/types'

const coverKey = 'images/cover/2026/12/11111111-1111-4111-8111-111111111111.png'
const contentKey = 'images/content/2026/12/22222222-2222-4222-8222-222222222222.webp'
const sharedKey = 'images/content/2026/12/33333333-3333-4333-8333-333333333333.jpg'
const imageUrl = (key: string) => `https://cdn.youlang.cc.cd/${key}`

function fixture(legacy = false) {
  const db = new DatabaseSync(':memory:')
  const directory = new URL('../../worker/migrations/', import.meta.url)
  for (const name of readdirSync(directory).filter(name => name.endsWith('.sql')).sort()) {
    if (!legacy || name !== '0006_physical_deletion.sql') db.exec(readFileSync(new URL(name, directory), 'utf8'))
  }
  db.exec("INSERT INTO users (id, username, password_hash, role, is_super) VALUES (1, '超管', 'test', 'admin', 1), (2, '普通用户', 'test', 'user', 0), (3, '普通管理员', 'test', 'admin', 0)")
  db.exec("INSERT INTO categories (name, slug) VALUES ('动作', 'action')")
  db.exec("INSERT INTO tags (name, slug) VALUES ('多人', 'multiplayer')")
  function prepare(sql: string) {
    const statement = db.prepare(sql)
    let values: SQLInputValue[] = []
    return {
      sql,
      bind(...bindings: SQLInputValue[]) { values = bindings; return this },
      async first() { return statement.get(...values) ?? null },
      async all() { return { results: statement.all(...values) } },
      async run() {
        const result = statement.run(...values)
        return { meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid) } }
      },
    }
  }
  const objects = new Set([coverKey, contentKey, sharedKey])
  let failDeletion = false
  let beforeDelete: (() => void) | undefined
  const bindings = {
    DB: {
      prepare,
      async batch(statements: ReturnType<typeof prepare>[]) {
        db.exec('BEGIN')
        try {
          const results = []
          for (const statement of statements) results.push(/^\s*SELECT/i.test(statement.sql) ? await statement.all() : await statement.run())
          db.exec('COMMIT')
          return results
        } catch (cause) { db.exec('ROLLBACK'); throw cause }
      },
    },
    MEDIA: {
      async delete(key: string) {
        beforeDelete?.()
        if (failDeletion) throw new Error('R2 temporarily unavailable')
        objects.delete(key)
      },
    },
    MEDIA_PUBLIC_URL: 'https://cdn.youlang.cc.cd',
    ALLOWED_ORIGIN: 'http://127.0.0.1:5173',
    APP_ENV: 'test',
  } as unknown as AppEnv['Bindings']
  const app = new Hono<AppEnv>()
  app.use('*', async (context, next) => {
    context.set('user', { id: 1, username: '超管', avatarUrl: null, role: 'admin', isSuper: true, memberType: 'none', memberExpireAt: null, isMember: false })
    await next()
  })
  app.route('/api/admin', admin)
  const request = (path: string, method = 'DELETE', body?: unknown) => app.request(`/api/admin${path}`, {
    method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  }, bindings)
  const game = (slug = 'delete-game', cover = imageUrl(coverKey), description = `![截图](/api/media/${contentKey})`) => Number(db.prepare(
    "INSERT INTO games (name, slug, cover_url, description, category_id, status) VALUES ('删除测试游戏', ?, ?, ?, 1, 'published')",
  ).run(slug, cover, description).lastInsertRowid)
  return { db, objects, bindings, request, game, close: () => db.close(),
    failDeletion(value: boolean) { failDeletion = value },
    beforeDelete(callback: () => void) { beforeDelete = callback },
  }
}

test('物理删除游戏清理关联、slug 和专用图片，保留草稿与头像共用图片', async () => {
  const data = fixture()
  try {
    const id = data.game('delete-game', imageUrl(coverKey), `![内容](http://localhost/api/media/${contentKey}?version=1)\n![共用](${imageUrl(sharedKey)})`)
    data.db.prepare('INSERT INTO game_tags (game_id, tag_id) VALUES (?, 1)').run(id)
    data.db.prepare("INSERT INTO game_downloads (game_id, provider, label, url) VALUES (?, '网盘', '下载', 'https://private.example/download')").run(id)
    data.db.prepare("INSERT INTO feedback (user_id, game_id, type, title, content) VALUES (2, ?, 'resource_invalid', '资源失效', '资源反馈内容')").run(id)
    data.db.prepare("INSERT INTO announcements (title, content, status) VALUES ('草稿', ?, 'draft')").run(`![共用](${imageUrl(sharedKey)})`)
    data.db.prepare('UPDATE users SET avatar_url = ? WHERE id = 2').run(imageUrl(sharedKey))
    const response = await data.request(`/games/${id}`)
    expect(response.status).toBe(200)
    expect((await response.json()).data.mediaCleanupPending).toBe(false)
    for (const table of ['games', 'game_tags', 'game_downloads', 'feedback', 'media_cleanup_tasks', 'media_cleanup_objects']) {
      expect(data.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()!.n).toBe(0)
    }
    expect(data.objects.has(coverKey)).toBe(false)
    expect(data.objects.has(contentKey)).toBe(false)
    expect(data.objects.has(sharedKey)).toBe(true)
    expect((await worker.request('/api/games/delete-game', {}, data.bindings)).status).toBe(404)
    expect((await data.request(`/games/${id}`)).status).toBe(404)
    expect(() => data.game()).not.toThrow()
  } finally { data.close() }
})

test('物理删除用户清理全部外键依赖，用户名可以重新使用并保护超管', async () => {
  const data = fixture()
  try {
    data.db.exec("INSERT INTO sessions (user_id, token_hash, expire_at) VALUES (2, 'session', '2099-01-01')")
    data.db.exec("INSERT INTO membership_orders (user_id, plan, payment_channel, reviewed_by) VALUES (2, 'monthly', 'wechat', 1), (3, 'monthly', 'wechat', 2)")
    data.db.exec("INSERT INTO feedback (user_id, type, title, content, handled_by) VALUES (2, 'website', '反馈', '反馈内容', 1), (3, 'website', '反馈', '反馈内容', 2)")
    data.db.exec("INSERT INTO membership_changes (user_id, before_type, after_type, reason, operator_id) VALUES (2, 'none', 'monthly', '会员调整', 1), (3, 'none', 'monthly', '会员调整', 2)")
    data.db.prepare('UPDATE users SET avatar_url = ? WHERE id = 2').run(imageUrl(coverKey))
    expect((await data.request('/users/1')).status).toBe(403)
    expect((await data.request('/users/2')).status).toBe(200)
    expect(data.db.prepare('SELECT * FROM users WHERE id = 2').get()).toBeUndefined()
    expect(data.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()!.n).toBe(0)
    expect(data.db.prepare('SELECT COUNT(*) AS n FROM membership_changes').get()!.n).toBe(0)
    expect(data.db.prepare('SELECT reviewed_by FROM membership_orders').get()!.reviewed_by).toBeNull()
    expect(data.db.prepare('SELECT handled_by FROM feedback').get()!.handled_by).toBeNull()
    expect(data.objects.has(coverKey)).toBe(false)
    expect(() => data.db.exec("INSERT INTO users (username, password_hash) VALUES ('普通用户', 'new')")).not.toThrow()
    expect(() => data.db.exec('DELETE FROM users WHERE id = 1')).toThrow('SUPER_USER_PROTECTED')
  } finally { data.close() }
})

test('分类、标签、公告、工单、反馈均物理删除并释放唯一值', async () => {
  const data = fixture()
  try {
    const gameId = data.game()
    data.db.prepare('INSERT INTO game_tags (game_id, tag_id) VALUES (?, 1)').run(gameId)
    expect((await data.request('/categories/1')).status).toBe(409)
    expect((await data.request('/tags/1')).status).toBe(409)
    await data.request(`/games/${gameId}`)
    expect((await data.request('/categories/1')).status).toBe(200)
    expect((await data.request('/tags/1')).status).toBe(200)
    expect(() => data.db.exec("INSERT INTO categories (name, slug) VALUES ('动作', 'action'); INSERT INTO tags (name, slug) VALUES ('多人', 'multiplayer')")).not.toThrow()
    data.db.prepare("INSERT INTO announcements (title, content) VALUES ('公告', ?)").run(`![图](${imageUrl(sharedKey)})`)
    data.db.exec("INSERT INTO membership_orders (user_id, plan, payment_channel) VALUES (2, 'monthly', 'wechat')")
    data.db.exec("INSERT INTO feedback (user_id, type, title, content) VALUES (2, 'website', '反馈', '反馈内容')")
    for (const path of ['/announcements/1', '/orders/1', '/feedback/1']) expect((await data.request(path)).status).toBe(200)
    for (const table of ['announcements', 'membership_orders', 'feedback']) expect(data.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()!.n).toBe(0)
    expect(data.objects.has(sharedKey)).toBe(false)
  } finally { data.close() }
})

test('R2 失败保留清理任务，定时重试完成，清理期间拒绝新的图片关联', async () => {
  const data = fixture()
  try {
    const id = data.game()
    data.failDeletion(true)
    const response = await data.request(`/games/${id}`)
    expect(response.status).toBe(200)
    expect((await response.json()).data.mediaCleanupPending).toBe(true)
    expect(data.db.prepare('SELECT * FROM games WHERE id = ?').get(id)).toBeUndefined()
    expect(data.db.prepare('SELECT attempts FROM media_cleanup_tasks').get()!.attempts).toBe(1)
    expect(() => data.game('concurrent-game')).toThrow('IMAGE_DELETION_PENDING')
    data.failDeletion(false)
    let concurrentWrites = 0
    data.beforeDelete(() => {
      expect(() => data.db.prepare("INSERT INTO announcements (title, content) VALUES ('并发公告', ?)").run(imageUrl(coverKey))).toThrow('IMAGE_DELETION_PENDING')
      concurrentWrites++
    })
    let scheduledWork: Promise<unknown> | undefined
    worker.scheduled({} as ScheduledController, data.bindings, { waitUntil(promise: Promise<unknown>) { scheduledWork = promise } } as ExecutionContext)
    await scheduledWork
    expect(concurrentWrites).toBe(2)
    expect(data.db.prepare('SELECT COUNT(*) AS n FROM media_cleanup_tasks').get()!.n).toBe(0)
    expect(data.db.prepare('SELECT COUNT(*) AS n FROM media_cleanup_objects').get()!.n).toBe(0)
    expect(data.objects.has(coverKey)).toBe(false)
    expect(data.objects.has(contentKey)).toBe(false)
  } finally { data.close() }
})

test('删除失败时数据库关联和清理任务一起回滚', async () => {
  const data = fixture()
  try {
    const id = data.game()
    data.db.prepare("INSERT INTO feedback (user_id, game_id, type, title, content) VALUES (2, ?, 'resource_invalid', '反馈', '反馈内容')").run(id)
    data.db.exec('CREATE TABLE protected_reference (game_id INTEGER REFERENCES games(id) ON DELETE RESTRICT)')
    data.db.prepare('INSERT INTO protected_reference (game_id) VALUES (?)').run(id)
    expect(() => data.db.prepare('DELETE FROM games WHERE id = ?').run(id)).toThrow('FOREIGN KEY')
    expect(data.db.prepare('SELECT COUNT(*) AS n FROM games').get()!.n).toBe(1)
    expect(data.db.prepare('SELECT COUNT(*) AS n FROM feedback').get()!.n).toBe(1)
    expect(data.db.prepare('SELECT COUNT(*) AS n FROM media_cleanup_tasks').get()!.n).toBe(0)
    expect(data.objects.has(coverKey)).toBe(true)
  } finally { data.close() }
})

test('大量图片分批清理，重复执行可以继续完成全部图片', async () => {
  const data = fixture()
  try {
    const keys = Array.from({ length: 14 }, (_, index) => `images/content/2026/12/${String(index).padStart(8, '0')}-4444-4444-8444-444444444444.png`)
    for (const key of keys) data.objects.add(key)
    const id = data.game('many-images', '/assets/hero/hero-1.webp', keys.map(key => `![图](${imageUrl(key)})`).join('\n'))
    expect((await (await data.request(`/games/${id}`)).json()).data.mediaCleanupPending).toBe(true)
    expect(keys.filter(key => data.objects.has(key))).toHaveLength(4)
    expect((await cleanupDeletedMedia(data.bindings)).mediaCleanupPending).toBe(false)
    expect(keys.some(key => data.objects.has(key))).toBe(false)
    expect((await cleanupDeletedMedia(data.bindings)).mediaCleanupPending).toBe(false)
  } finally { data.close() }
})

test('迁移清理历史软删除、关联图片，并移除全部 deleted_at 字段', async () => {
  const data = fixture(true)
  try {
    const id = data.game()
    data.db.prepare('INSERT INTO game_tags (game_id, tag_id) VALUES (?, 1)').run(id)
    data.db.exec("UPDATE games SET deleted_at = CURRENT_TIMESTAMP; UPDATE categories SET deleted_at = CURRENT_TIMESTAMP; UPDATE tags SET deleted_at = CURRENT_TIMESTAMP; UPDATE users SET deleted_at = CURRENT_TIMESTAMP WHERE id = 2")
    data.db.exec(readFileSync(new URL('../../worker/migrations/0006_physical_deletion.sql', import.meta.url), 'utf8'))
    expect(data.db.prepare('SELECT COUNT(*) AS n FROM users').get()!.n).toBe(2)
    for (const table of ['users', 'games', 'categories', 'tags']) expect(data.db.prepare(`PRAGMA table_info(${table})`).all().map(row => row.name)).not.toContain('deleted_at')
    for (const table of ['games', 'categories', 'tags', 'game_tags']) expect(data.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()!.n).toBe(0)
    expect((await cleanupDeletedMedia(data.bindings)).mediaCleanupPending).toBe(false)
    expect(data.objects.has(coverKey)).toBe(false)
    expect(data.objects.has(contentKey)).toBe(false)
  } finally { data.close() }
})
