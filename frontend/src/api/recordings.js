import api from '../utils/axios'
import { invalidateApiCache } from '../hooks/useApi'

// After any write, cached task lists and dashboard numbers are stale.
const fresh = (r) => { invalidateApiCache('tasks.'); invalidateApiCache('dashboard.'); return r }

export const recordingApi = {
  list:   (params) => api.get('/recordings', { params }).then((r) => r.data),
  mine:   (params) => api.get('/recordings/mine', { params }).then((r) => r.data),
  get:    (id) => api.get(`/recordings/${id}`).then((r) => r.data),
  start:  (body) => api.post('/recordings/start', body).then(fresh).then((r) => r.data),
  create: (body) => api.post('/recordings', body).then(fresh).then((r) => r.data),
  update: (id, body) => api.patch(`/recordings/${id}`, body).then(fresh).then((r) => r.data),
}
