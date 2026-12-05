import api from '../utils/axios'

// "Report an issue" - bugs and queries for the admins.
export const reportApi = {
  create: (body) => api.post('/reports', body).then((r) => r.data),
  mine:   () => api.get('/reports/mine').then((r) => r.data),
  list:   (params) => api.get('/reports', { params }).then((r) => ({
    items: r.data,
    total: Number(r.headers['x-total-count'] ?? r.data.length),
    open: Number(r.headers['x-open-count'] ?? 0),
  })),
  update: (id, body) => api.patch(`/reports/${id}`, body).then((r) => r.data),
}

export const REPORT_KIND = { bug: 'Bug', query: 'Query' }
export const REPORT_STATUS = {
  open: { label: 'Open', variant: 'warning' },
  in_progress: { label: 'In Progress', variant: 'info' },
  resolved: { label: 'Resolved', variant: 'success' },
}
