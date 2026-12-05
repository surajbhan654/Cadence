import api from '../utils/axios'

export const taskReplicationApi = {
  list:   (params) => api.get('/task-replications', { params }).then((r) => r.data),
  create: (body) => api.post('/task-replications', body).then((r) => r.data),
}
