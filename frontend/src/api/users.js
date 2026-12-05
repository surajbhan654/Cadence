import api from '../utils/axios'

export const userApi = {
  me:     () => api.get('/users/me').then((r) => r.data),
  list:   (params) => api.get('/users', { params }).then((r) => r.data),
  create: (body) => api.post('/users', body).then((r) => r.data),
  update: (id, body) => api.patch(`/users/${id}`, body).then((r) => r.data),
  remove: (id) => api.delete(`/users/${id}`).then((r) => r.data),
  resetPassword: (id, body) => api.post(`/users/${id}/reset-password`, body).then((r) => r.data),
  // Replace the user's operator skills / badges (taxonomy skill ids).
  // Your own profile picture (already compressed in the browser - see utils/avatarCache).
  uploadAvatar: (dataUrl) => api.put('/users/me/avatar', { data_url: dataUrl }).then((r) => r.data),
  removeAvatar: () => api.delete('/users/me/avatar'),
  setSkills: (id, skillIds) => api.put(`/users/${id}/skills`, { skill_ids: skillIds }).then((r) => r.data),
  // Low-privilege lookups any authenticated user can call (no users.list
  // needed) - the QA picker on "send for review" and name click-throughs.
  qaReviewers: () => api.get('/users/qa-reviewers').then((r) => r.data),
  summary: (id) => api.get(`/users/${id}/summary`).then((r) => r.data),
}
