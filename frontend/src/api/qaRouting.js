import api from '../utils/axios'
import { invalidateApiCache } from '../hooks/useApi'

// How submitted recordings are sent to QA reviewers (QA Assignment page).
export const qaRoutingApi = {
  get:  () => api.get('/qa-routing').then((r) => r.data),
  save: (body) => api.put('/qa-routing', body).then((r) => { invalidateApiCache('qa.reviewers'); return r.data }),
  // everyone who can be sent reviews, with what's waiting - { items, total, max_waiting }
  reviewers: (params) => api.get('/qa-routing/reviewers', { params }).then((r) => r.data),
}
