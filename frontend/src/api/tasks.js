import api from '../utils/axios'
import { invalidateApiCache } from '../hooks/useApi'

// After any write, cached task lists and dashboard numbers are stale.
const fresh = (r) => { invalidateApiCache('tasks.'); invalidateApiCache('dashboard.'); return r }

// Repeat array params as ?item_ids=1&item_ids=2 (FastAPI's list format),
// not axios's default item_ids[]=1.
const paramsSerializer = { indexes: null }

export const taskApi = {
  list:        (params) => api.get('/tasks', { params, paramsSerializer }).then((r) => r.data),
  // Same list plus the total match count (X-Total-Count) for real paging.
  listPage:    (params) => api.get('/tasks', { params, paramsSerializer }).then((r) => ({
    items: r.data,
    total: Number(r.headers['x-total-count'] ?? r.data.length),
    copies: r.headers['x-copies-count'] != null ? Number(r.headers['x-copies-count']) : null,
  })),
  // Every task matching the list filters (all pages) - ids, assignment
  // state and unassigned copies - for the table's "select all".
  selection:   (params) => api.get('/tasks/selection', { params, paramsSerializer }).then((r) => r.data),
  manifest:    (id) => api.get(`/tasks/${id}/manifest`).then((r) => r.data),
  // Existing live main tasks in the same room with the same / a close title.
  // items: [{ title, room_id, exclude_task_id? }] -> [{ index, matches: [{ task_key, title, score, exact }] }]
  similar:     (items) => api.post('/tasks/similar', { items }).then((r) => r.data),
  // Dry-run the task rules over rows - nothing is written.
  validate:    (rows) => api.post('/tasks/validate', { rows }).then((r) => r.data),
  get:         (id) => api.get(`/tasks/${id}`).then((r) => r.data),
  // Live tasks per taxonomy value / category - counts only (AI suggestion balance).
  coverage:    () => api.get('/tasks/coverage').then((r) => r.data),
  // Tasks you created yourself (My assignments > My created).
  mine:        (params) => api.get('/tasks/mine', { params }).then((r) => r.data),
  create:      (body) => api.post('/tasks', body).then(fresh).then((r) => r.data),
  update:      (id, body) => api.patch(`/tasks/${id}`, body).then(fresh).then((r) => r.data),
  remove:      (id) => api.delete(`/tasks/${id}`).then(fresh).then((r) => r.data),

  // Multi-select delete AND "delete this task + its replicated copies"
  // both go through here (the caller just includes every copy's id
  // alongside the parent's) - all-or-nothing, see backend for why.
  // Returns { deleted_task_ids, blocked: [{task_id, task_key, reason, message}] }.
  bulkDelete:  (task_ids) => api.post('/tasks/bulk-delete', { task_ids }).then(fresh).then((r) => r.data),
  changeStatus: (id, body) => api.post(`/tasks/${id}/status`, body).then(fresh).then((r) => r.data),
  comments:    (id, params) => api.get(`/tasks/${id}/comments`, { params }).then((r) => r.data),
  addComment:  (id, body) => api.post(`/tasks/${id}/comments`, body).then((r) => r.data),

  // CSV/sheet bulk import — one row per task; task_key is always
  // auto-generated server-side, never included in the rows.
  // body: { rows, source: 'sheet'|'ai', source_sheet_name?, all_or_nothing? }
  bulkImport:  (body) => api.post('/tasks/bulk-import', body).then(fresh).then((r) => r.data),

  // Replication — exactly ONE copy per call (no bulk-count option), only
  // ever from a root task. body: { description, ...any spec field to override }
  replicate:   (id, body) => api.post(`/tasks/${id}/replicate`, body).then(fresh).then((r) => r.data),

  children:    (id) => api.get(`/tasks/${id}/children`).then((r) => r.data),
  family:      (id) => api.get(`/tasks/${id}/family`).then((r) => r.data),

  // Import from sheet: template download (xlsx | csv, as a Blob) and parse
  // (upload -> every row matched + checked; nothing is saved).
  importTemplate: (format) => api.get(`/tasks/import/template.${format}`, { responseType: 'blob' }).then((r) => r.data),
  importParse: (file, onProgress, signal) => {
    const form = new FormData()
    form.append('file', file)
    return api.post('/tasks/import/parse', form, {
      signal,
      onUploadProgress: (e) => onProgress?.(e.total ? e.loaded / e.total : 0),
    }).then((r) => r.data)
  },

  // Generate with AI (Gemini) - body { count, domain_id?, agent_type_id?, category_id? }.
  // Returns { drafts, model, input_tokens, output_tokens }; each draft is a
  // full task spec for the review popup. Nothing is created by this call -
  // the reviewed drafts go through bulkImport above (source 'ai').
  aiGenerate:  (payload) => api.post('/tasks/ai-generate', payload).then((r) => r.data),
}