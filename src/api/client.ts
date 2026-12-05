import type { DescriptionFormat, DownloadSource, Game, GameSummary, Taxonomy } from '@/types/game'
import { invalidateCatalogCache, type CatalogFilters } from '@/utils/catalogCache'
import { withRequestTimeout } from '@/utils/requestTimeout'

const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api'

export class ApiError extends Error {
  constructor(public code: string, message: string, public status: number) {
    super(message)
  }
}

type SuccessResponse<T> = { ok: true; data: T }
type PaginatedResponse<T> = SuccessResponse<T> & { pagination: Pagination }
type ErrorResponse = { ok: false; error: { code: string; message: string } }

export type Pagination = { page: number; pageSize: number; total: number }

export type AnnouncementSummary = { id: number; title: string; created_at: string; updated_at: string }
export type Announcement = AnnouncementSummary & { content: string; status: 'draft' | 'published' | 'archived'; show_popup: number }
export type AdminAnnouncementSummary = Omit<Announcement, 'content'>
export type AnnouncementPayload = { title: string; content: string; status: Announcement['status']; showPopup: boolean }
export type AnnouncementsQuery = { q?: string; page?: number; status?: Announcement['status']; showPopup?: '0' | '1' }

export type CurrentUser = {
  id: number
  username: string
  avatarUrl: string | null
  role: 'user' | 'admin'
  isSuper: boolean
  memberType: 'none' | 'monthly' | 'lifetime'
  memberExpireAt: string | null
  isMember: boolean
}

export type FeedbackItem = {
  id: number
  type: 'add_game' | 'resource_invalid' | 'website' | 'other'
  title: string
  content: string
  status: 'pending' | 'processing' | 'resolved' | 'closed'
  admin_reply: string | null
  created_at: string
  handled_at: string | null
  game_name: string | null
  game_slug: string | null
}

export type MembershipOrder = {
  id: number
  plan: 'monthly' | 'lifetime'
  payment_channel: 'wechat' | 'alipay'
  status: 'pending' | 'approved' | 'rejected'
  user_note: string | null
  admin_note: string | null
  submitted_at: string
  reviewed_at: string | null
}

export type AdminOverview = { users: number; games: number; pendingOrders: number; openFeedback: number }
export type DeletionResult = { mediaCleanupPending: boolean }
export type AdminUser = {
  id: number; username: string; role: 'user' | 'admin'; status: 'active' | 'disabled'
  is_super: number; last_login_at: string | null
  member_type: 'none' | 'monthly' | 'lifetime'; member_expire_at: string | null; created_at: string
}
export type AdminUsersQuery = { q?: string; page?: number; role?: AdminUser['role']; status?: AdminUser['status']; memberType?: AdminUser['member_type'] }
export type AdminUserList = { users: AdminUser[]; counts: { total: number; admin: number; user: number }; pagination: Pagination }
export type AdminUserUpdate = { status?: AdminUser['status']; role?: AdminUser['role']; memberType?: AdminUser['member_type']; memberExpireAt?: string | null }
export type AdminUserBulk = { ids: number[] } & ({ action: 'disable' } | { action: 'membership'; memberType: AdminUser['member_type']; memberExpireAt?: string | null })
export type AdminList<T> = { items: T[]; pagination: Pagination }
export type AdminOrder = MembershipOrder & { user_id: number; username: string }
export type AdminFeedback = FeedbackItem & { username: string }
export type AdminGame = {
  is_pinned: number
  id: number; name: string; slug: string; cover_url: string; resource_type: 'free' | 'member'
  resource_status: 'available' | 'checking' | 'unavailable'; status: 'draft' | 'published' | 'offline'
  publish_at: string | null; category: string
}
export type AdminGameList = { games: AdminGame[]; pagination: Pagination }
export type AdminGamesQuery = { q?: string; page?: number; categoryId?: number; resourceType?: 'free' | 'member'; status?: AdminGame['status'] }
export type AdminGameDetail = {
  is_pinned: number
  id: number; name: string; slug: string; cover_url: string; description: string; min_config: string
  description_format: DescriptionFormat
  category_id: number; resource_type: 'free' | 'member'; resource_status: 'available' | 'checking' | 'unavailable'
  status: 'draft' | 'published' | 'offline'; publish_at: string | null; tagIds: number[]; downloads: Array<DownloadSource & { sort: number }>
}
export type AdminTaxonomy = Taxonomy & {
  id: number
  status: 'active' | 'disabled'
  sort: number
}
export type TaxonomyPayload = {
  name: string
  slug: string
  status: AdminTaxonomy['status']
  sort?: number
}
export type GamePayload = {
  isPinned: boolean
  name: string; slug: string; coverUrl: string; description: string; minConfig: string[]; categoryId: number
  descriptionFormat: DescriptionFormat
  resourceType: 'free' | 'member'; resourceStatus: 'available' | 'checking' | 'unavailable'
  status: 'draft' | 'published' | 'offline'; publishAt: string | null; tagIds: number[]
  downloads: Array<DownloadSource & { sort: number }>
}

export async function apiRequest<T>(path: string, init: RequestInit = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: 'include',
    cache: 'no-store',
    headers: init.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json', ...init.headers } : init.headers,
  })
  const payload = await response.json() as SuccessResponse<T> | ErrorResponse
  if (!response.ok || !payload.ok) {
    const error = payload.ok ? { code: 'REQUEST_FAILED', message: '请求失败。' } : payload.error
    throw new ApiError(error.code, error.message, response.status)
  }
  if (init.method && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(init.method) && /^\/admin\/(games|categories|tags)(?:\/|$)/.test(path)) invalidateCatalogCache()
  return payload.data
}

export async function getGames(query: Record<string, string | number | undefined> = {}, signal?: AbortSignal) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, String(value))
  }
  const response = await fetch(`${API_BASE}/games?${params}`, { credentials: 'include', signal })
  const payload = await response.json() as PaginatedResponse<GameSummary[]> | ErrorResponse
  if (!response.ok || !payload.ok) {
    const error = payload.ok ? { code: 'REQUEST_FAILED', message: '游戏列表加载失败。' } : payload.error
    throw new ApiError(error.code, error.message, response.status)
  }
  return { games: payload.data, pagination: payload.pagination }
}

export const catalogApi = {
  filters: (signal?: AbortSignal) => apiRequest<CatalogFilters>('/game-filters', { signal }),
  categories: (signal?: AbortSignal) => apiRequest<Taxonomy[]>('/categories', { signal }),
  tags: (signal?: AbortSignal) => apiRequest<Taxonomy[]>('/tags', { signal }),
  game: (slug: string, signal?: AbortSignal) => apiRequest<Game>(`/games/${encodeURIComponent(slug)}`, { signal }),
  downloads: (slug: string) => apiRequest<DownloadSource[]>(`/games/${encodeURIComponent(slug)}/downloads`),
}

export const announcementsApi = {
  latest: (popup = false, signal?: AbortSignal) => apiRequest<Announcement | null>(`/announcements/latest${popup ? '?popup=1' : ''}`, { signal }),
  list: (page = 1, signal?: AbortSignal) => apiRequest<AdminList<AnnouncementSummary>>(`/announcements?page=${page}`, { signal }),
  detail: (id: number, signal?: AbortSignal) => apiRequest<Announcement>(`/announcements/${id}`, { signal }),
}

export const authApi = {
  me: () => withRequestTimeout(signal => apiRequest<CurrentUser | null>('/auth/me', { signal }), 8000),
  login: (username: string, password: string) => apiRequest<CurrentUser>('/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) }),
  register: (username: string, password: string) => apiRequest<CurrentUser>('/auth/register', { method: 'POST', body: JSON.stringify({ username, password }) }),
  logout: () => apiRequest<null>('/auth/logout', { method: 'POST' }),
  changePassword: (currentPassword: string, newPassword: string) => apiRequest<null>('/auth/password', { method: 'PATCH', body: JSON.stringify({ currentPassword, newPassword }) }),
}

export const feedbackApi = {
  create: (payload: { type: FeedbackItem['type']; title: string; content: string; gameSlug?: string }) => apiRequest<{ id: number; status: string }>('/feedback', { method: 'POST', body: JSON.stringify(payload) }),
  mine: () => apiRequest<FeedbackItem[]>('/feedback/mine'),
}

export const membershipApi = {
  createOrder: (plan: MembershipOrder['plan'], paymentChannel: MembershipOrder['payment_channel']) => apiRequest<{ id: number; status: string }>('/membership/orders', { method: 'POST', body: JSON.stringify({ plan, paymentChannel }) }),
  orders: () => apiRequest<MembershipOrder[]>('/membership/orders'),
}

function queryParams(query: Record<string, string | number | undefined>) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== '') params.set(key, String(value))
  return params
}

export const adminApi = {
  announcements: (query: AnnouncementsQuery = {}, signal?: AbortSignal) => apiRequest<AdminList<AdminAnnouncementSummary>>(`/admin/announcements?${queryParams(query)}`, { signal }),
  announcement: (id: number, signal?: AbortSignal) => apiRequest<Announcement>(`/admin/announcements/${id}`, { signal }),
  createAnnouncement: (payload: AnnouncementPayload) => apiRequest<{ id: number }>('/admin/announcements', { method: 'POST', body: JSON.stringify(payload) }),
  updateAnnouncement: (id: number, payload: AnnouncementPayload) => apiRequest<null>(`/admin/announcements/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteAnnouncement: (id: number) => apiRequest<DeletionResult>(`/admin/announcements/${id}`, { method: 'DELETE' }),
  uploadImage: (file: File, purpose: 'cover' | 'content', signal?: AbortSignal) => {
    const body = new FormData()
    body.append('file', file)
    body.append('purpose', purpose)
    return apiRequest<{ key: string; url: string }>('/admin/uploads/images', { method: 'POST', body, signal })
  },
  overview: () => apiRequest<AdminOverview>('/admin/overview'),
  users: (query: AdminUsersQuery = {}, signal?: AbortSignal) => apiRequest<AdminUserList>(`/admin/users?${queryParams(query)}`, { signal }),
  updateUser: (id: number, payload: AdminUserUpdate) => apiRequest<null>(`/admin/users/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  bulkUsers: (payload: AdminUserBulk) => apiRequest<{ updated: number }>('/admin/users/bulk', { method: 'POST', body: JSON.stringify(payload) }),
  deleteUser: (id: number) => apiRequest<DeletionResult>(`/admin/users/${id}`, { method: 'DELETE' }),
  orders: (query: { q?: string; page?: number } = {}, signal?: AbortSignal) => apiRequest<AdminList<AdminOrder>>(`/admin/orders?${queryParams(query)}`, { signal }),
  reviewOrder: (id: number, status: 'approved' | 'rejected', adminNote = '') => apiRequest<null>(`/admin/orders/${id}`, { method: 'PATCH', body: JSON.stringify({ status, adminNote }) }),
  deleteOrder: (id: number) => apiRequest<null>(`/admin/orders/${id}`, { method: 'DELETE' }),
  feedback: (query: { q?: string; page?: number } = {}, signal?: AbortSignal) => apiRequest<AdminList<AdminFeedback>>(`/admin/feedback?${queryParams(query)}`, { signal }),
  updateFeedback: (id: number, status: FeedbackItem['status'], adminReply: string) => apiRequest<null>(`/admin/feedback/${id}`, { method: 'PATCH', body: JSON.stringify({ status, adminReply }) }),
  deleteFeedback: (id: number) => apiRequest<null>(`/admin/feedback/${id}`, { method: 'DELETE' }),
  games: (query: AdminGamesQuery = {}, signal?: AbortSignal) => {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== '') params.set(key, String(value))
    return apiRequest<AdminGameList>(`/admin/games?${params}`, { signal })
  },
  game: (id: number, signal?: AbortSignal) => apiRequest<AdminGameDetail>(`/admin/games/${id}`, { signal }),
  createGame: (payload: GamePayload) => apiRequest<{ id: number }>('/admin/games', { method: 'POST', body: JSON.stringify(payload) }),
  updateGame: (id: number, payload: GamePayload) => apiRequest<null>(`/admin/games/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteGame: (id: number) => apiRequest<DeletionResult>(`/admin/games/${id}`, { method: 'DELETE' }),
  categories: () => apiRequest<AdminTaxonomy[]>('/admin/categories'),
  tags: () => apiRequest<AdminTaxonomy[]>('/admin/tags'),
  createTaxonomy: (kind: 'categories' | 'tags', payload: TaxonomyPayload) => apiRequest<{ id: number }>(`/admin/${kind}`, { method: 'POST', body: JSON.stringify(payload) }),
  updateTaxonomy: (kind: 'categories' | 'tags', id: number, payload: TaxonomyPayload) => apiRequest<null>(`/admin/${kind}/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteTaxonomy: (kind: 'categories' | 'tags', id: number) => apiRequest<null>(`/admin/${kind}/${id}`, { method: 'DELETE' }),
}
