import React, { useState } from 'react'
import { useLocation } from 'react-router-dom'
import Modal from '../common/Modal'
import Button from '../common/Button'
import Input from '../common/Input'
import Textarea from '../common/Textarea'
import Badge from '../common/Badge'
import { useApi } from '../../hooks/useApi'
import { useToast } from '../../hooks/useToast'
import { reportApi, REPORT_KIND, REPORT_STATUS } from '../../api/reports'
import { apiErrorToast } from '../../utils/errorMessages'
import { formatDateTime } from '../../utils/format'

const KINDS = [
  { value: 'bug', label: 'Bug', hint: 'Something is broken or not working as expected.' },
  { value: 'query', label: 'Query', hint: 'A question about how something works.' },
]

/**
 * "Report an issue" (bottom-left): send a bug or a query to the admins - the
 * page you're on is attached - and see what happened to the ones you sent.
 */
const ReportIssueModal = ({ onClose }) => {
  const { pathname } = useLocation()
  const toast = useToast()
  const [tab, setTab] = useState('new') // new | mine
  const [form, setForm] = useState({ kind: 'bug', title: '', description: '' })
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const mine = useApi(() => (tab === 'mine' ? reportApi.mine() : Promise.resolve(null)), [tab])
  const set = (k, v) => { setForm((f) => ({ ...f, [k]: v })); setErrors((e) => ({ ...e, [k]: null })) }

  const submit = async (e) => {
    e?.preventDefault()
    const errs = {}
    if (form.title.trim().length < 3) errs.title = 'Give it a short title (3+ characters).'
    if (form.description.trim().length < 5) errs.description = 'Tell us a little more (5+ characters).'
    setErrors(errs)
    if (Object.keys(errs).length) return
    setBusy(true)
    try {
      await reportApi.create({ ...form, page: pathname })
      toast.success(form.kind === 'bug' ? 'Thanks - the bug was sent to the admins.' : 'Thanks - your query was sent to the admins.')
      onClose()
    } catch (err) {
      apiErrorToast(toast, err, 'Could not send the report')
    } finally { setBusy(false) }
  }

  const kind = KINDS.find((k) => k.value === form.kind)
  return (
    <Modal open onClose={onClose} title="Report an Issue" size="sm"
      footer={tab === 'new' ? <>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={submit} loading={busy}>Send</Button>
      </> : <Button variant="secondary" onClick={onClose}>Close</Button>}>
      <div className="tabbar report-tabs" role="tablist" aria-label="Report sections">
        {[['new', 'New report'], ['mine', 'Your reports']].map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k}
            className={`tabbar-btn${tab === k ? ' active' : ''}`} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>

      {tab === 'new' ? (
        <form onSubmit={submit} className="col report-form" noValidate>
          <div className="field">
            <span className="field-label">Type</span>
            <div className="report-kind" role="radiogroup" aria-label="Type">
              {KINDS.map((k) => (
                <button key={k.value} type="button" role="radio" aria-checked={form.kind === k.value}
                  className={form.kind === k.value ? 'on' : ''} onClick={() => set('kind', k.value)}>{k.label}</button>
              ))}
            </div>
            <span className="field-hint">{kind.hint}</span>
          </div>
          <Input label="Title" required maxLength={200} value={form.title} error={errors.title}
            placeholder={form.kind === 'bug' ? 'e.g. Start button does nothing' : 'e.g. What does pass rate mean?'}
            onChange={(e) => set('title', e.target.value)} />
          <Textarea label="Details" required rows={4} maxLength={4000} value={form.description} error={errors.description}
            placeholder={form.kind === 'bug' ? 'What did you do, what happened, and what did you expect?' : 'Ask away - the more detail, the better the answer.'}
            onChange={(e) => set('description', e.target.value)} />
          <p className="report-page">Sent from <span className="mono">{pathname}</span></p>
        </form>
      ) : (
        <div className="report-mine">
          {mine.loading && <p className="subtle text-sm">Loading…</p>}
          {!mine.loading && !mine.data?.length && <p className="subtle text-sm">You haven't sent any reports yet.</p>}
          {(mine.data ?? []).map((r) => (
            <div key={r.report_id} className="report-mine-item">
              <div className="report-mine-head">
                <Badge variant={r.kind === 'bug' ? 'danger' : 'primary'}>{REPORT_KIND[r.kind]}</Badge>
                <strong>{r.title}</strong>
                <Badge variant={REPORT_STATUS[r.status].variant} dot>{REPORT_STATUS[r.status].label}</Badge>
              </div>
              <span className="subtle text-xs">{formatDateTime(r.created_at)}</span>
              {r.admin_note && <p className="report-mine-note"><span>Admin reply</span>{r.admin_note}</p>}
            </div>
          ))}
        </div>
      )}
    </Modal>
  )
}

export default ReportIssueModal
