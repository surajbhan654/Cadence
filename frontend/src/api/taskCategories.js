import api from '../utils/axios'
import { invalidateApiCache } from '../hooks/useApi'

// Category edits make the cached category list (task form, filters) stale.
const fresh = (r) => { invalidateApiCache('categories.'); return r }

export const taskCategoryApi = {
  list:   (params) => api.get('/task-categories', { params }).then((r) => r.data),
  create: (body) => api.post('/task-categories', body).then(fresh).then((r) => r.data),
  update: (id, body) =>
    api.patch(`/task-categories/${id}`, body).then(fresh).then((r) => r.data),
}
