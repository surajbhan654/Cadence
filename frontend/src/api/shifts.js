import api from '../utils/axios'

export const shiftApi = {
  list:   () => api.get('/shifts').then((r) => r.data),
  create: (body) => api.post('/shifts', body).then((r) => r.data),
  update: (id, body) => api.patch(`/shifts/${id}`, body).then((r) => r.data),
}
