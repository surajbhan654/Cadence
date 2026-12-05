import api from '../utils/axios'

export const qaFeedbackApi = {
  list:   (params) => api.get('/qa-feedback', { params }).then((r) => r.data),
  create: (body) => api.post('/qa-feedback', body).then((r) => r.data),
  update: (id, body) => api.patch(`/qa-feedback/${id}`, body).then((r) => r.data),
}
