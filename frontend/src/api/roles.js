import api from '../utils/axios'

export const roleApi = {
  list:        () => api.get('/roles').then((r) => r.data),
  create:      (body) => api.post('/roles', body).then((r) => r.data),
  update:      (id, body) => api.patch(`/roles/${id}`, body).then((r) => r.data),
  permissions: () => api.get('/roles/permissions').then((r) => r.data),
  forRole:     (id) => api.get(`/roles/${id}/permissions`).then((r) => r.data),
  assign:      (id, permission_codes) =>
    api.put(`/roles/${id}/permissions`, { permission_codes }).then((r) => r.data),
}
