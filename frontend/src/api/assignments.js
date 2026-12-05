import api from '../utils/axios'
import { invalidateApiCache } from '../hooks/useApi'

// After any write, cached task lists and dashboard numbers are stale.
const fresh = (r) => { invalidateApiCache('tasks.'); invalidateApiCache('dashboard.'); return r }

export const assignmentApi = {
  list:     (params) => api.get('/assignments', { params }).then((r) => r.data),
  mine:     (params) => api.get('/assignments/mine', { params }).then((r) => r.data),
  get:      (id) => api.get(`/assignments/${id}`).then((r) => r.data),
  create:   (body) => api.post('/assignments', body).then(fresh).then((r) => r.data),
  bulkCreate: (body) => api.post('/assignments/bulk', body).then(fresh).then((r) => r.data),
  // preview only - who would get which task (nothing is saved)
  plan:     (body) => api.post('/assignments/plan', body).then((r) => r.data),
  // open work per person, least busy first, a page at a time -> { items, total, max_open }
  workload: (params) => api.get('/assignments/workload', { params }).then((r) => r.data),
  update:   (id, body) => api.patch(`/assignments/${id}`, body).then(fresh).then((r) => r.data),
  skip:     (id, reason) => api.post(`/assignments/${id}/skip`, { reason }).then(fresh).then((r) => r.data),
  reassign: (id, body) => api.post(`/assignments/${id}/reassign`, body).then(fresh).then((r) => r.data),
}
