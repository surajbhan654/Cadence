import React, { useState } from 'react'
import PageHeader from '../components/layout/PageHeader'
import Table from '../components/common/Table'
import Select from '../components/common/Select'
import Badge from '../components/common/Badge'
import Modal from '../components/common/Modal'
import Button from '../components/common/Button'
import Textarea from '../components/common/Textarea'
import { useApi } from '../hooks/useApi'
import { useToast } from '../hooks/useToast'
import { reportApi, REPORT_KIND, REPORT_STATUS } from '../api/reports'
import { apiErrorToast } from '../utils/errorMessages'
import { formatDateTime, roleLabel } from '../utils/format'

const STATUS_OPTIONS = Object.entries(REPORT_STATUS).map(([value, s]) => ({ value, label: s.label }))

/** Admins: every bug / query sent with "Report an issue", newest open first. */
const ReportsPage = () => {
  const [status, setStatus] = useState('')
  const [kind, setKind] = useState('')
  const [viewing, setViewing] = useState(null)
  const { data, loading, error, refetch } = useApi(
    () => reportApi.list({ status: status || undefined, kind: kind || undefined, limit: 200 }), [status, kind])
  const rows = data?.items ?? []

  const columns = [
    { key: 'kind', header: 'Type', width: 90, render: (r) => <Badge variant={r.kind === 'bug' ? 'danger' : 'primary'}>{REPORT_KIND[r.kind]}</Badge> },
    {
      key: 'title', header: 'Report', grow: true,
      render: (r) => (
        <div className="col" style={{ gap: 2, minWidth: 0 }}>
          <span className="truncate" style={{ fontWeight: 600 }}>{r.title}</span>
          <span className="subtle text-xs truncate">{r.description}</span>
        </div>
      ),
    },
    {
      key: 'by', header: 'Reported by', width: 190,
      render: (r) => (
        <div className="col" style={{ gap: 2 }}>
          <span>{r.reporter_name || '—'}</span>
          <span className="subtle text-xs">{roleLabel(r.reporter_role)}</span>
        </div>
      ),
    },
    { key: 'page', header: 'Page', width: 150, defaultHidden: true, render: (r) => <span className="mono text-xs">{r.page || '—'}</span> },
    { key: 'when', header: 'Sent', width: 170, render: (r) => formatDateTime(r.created_at) },
    { key: 'status', header: 'Status', width: 130, render: (r) => <Badge variant={REPORT_STATUS[r.status].variant} dot>{REPORT_STATUS[r.status].label}</Badge> },
  ]

  return (
    <>
      <PageHeader title="Reports" description="Bugs and queries sent from the Report an Issue button." />
      <div className="row" style={{ gap: 12, marginBottom: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ width: 180 }}>
          <Select value={status} onChange={(e) => setStatus(e.target.value)} placeholder={null} aria-label="Status"
            options={[{ value: '', label: 'All statuses' }, ...STATUS_OPTIONS]} />
        </div>
        <div style={{ width: 160 }}>
          <Select value={kind} onChange={(e) => setKind(e.target.value)} placeholder={null} aria-label="Type"
            options={[{ value: '', label: 'Bugs & queries' }, { value: 'bug', label: 'Bugs' }, { value: 'query', label: 'Queries' }]} />
        </div>
        {data && <span className="subtle text-sm">{data.open} open</span>}
      </div>
      <Table tableId="reports" columns={columns} rows={rows} rowKey="report_id" loading={loading} error={error}
        onRetry={refetch} emptyTitle="No reports yet" emptyIcon="📭" onRowClick={setViewing} />
      {viewing && <ReportDetailModal report={viewing} onClose={() => setViewing(null)} onSaved={() => { setViewing(null); refetch() }} />}
    </>
  )
}

const ReportDetailModal = ({ report: r, onClose, onSaved }) => {
  const toast = useToast()
  const [status, setStatus] = useState(r.status)
  const [note, setNote] = useState(r.admin_note || '')
  const [busy, setBusy] = useState(false)
  const dirty = status !== r.status || note !== (r.admin_note || '')

  const save = async () => {
    setBusy(true)
    try {
      await reportApi.update(r.report_id, { status, admin_note: note.trim() || null })
      toast.success('Report updated.')
      onSaved()
    } catch (err) {
      apiErrorToast(toast, err, 'Could not update the report')
    } finally { setBusy(false) }
  }

  return (
    <Modal open onClose={onClose} title={r.title} size="md"
      footer={<>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={save} loading={busy} disabled={!dirty}>Save</Button>
      </>}>
      <div className="col" style={{ gap: 16 }}>
        <div className="row-tight">
          <Badge variant={r.kind === 'bug' ? 'danger' : 'primary'}>{REPORT_KIND[r.kind]}</Badge>
          <Badge variant={REPORT_STATUS[r.status].variant} dot>{REPORT_STATUS[r.status].label}</Badge>
        </div>
        <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{r.description}</p>
        <dl className="td-details">
          <div><dt>Reported by</dt><dd>{r.reporter_name}<span className="td-details-sub"> · {roleLabel(r.reporter_role)} · {r.reporter_email}</span></dd></div>
          <div><dt>Sent</dt><dd>{formatDateTime(r.created_at)}</dd></div>
          <div><dt>Page</dt><dd className="mono">{r.page || '—'}</dd></div>
          {r.handled_by_name && <div><dt>Last handled by</dt><dd>{r.handled_by_name}<span className="td-details-sub"> · {formatDateTime(r.updated_at)}</span></dd></div>}
        </dl>
        <Select label="Status" value={status} onChange={(e) => setStatus(e.target.value)} placeholder={null} options={STATUS_OPTIONS} />
        <Textarea label="Reply / note" rows={3} maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)}
          placeholder="What was done, or the answer - the reporter sees this under Your reports." />
      </div>
    </Modal>
  )
}

export default ReportsPage
