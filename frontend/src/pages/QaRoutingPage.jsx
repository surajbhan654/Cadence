import React, { useCallback, useEffect, useMemo, useState } from 'react'
import PageHeader from '../components/layout/PageHeader'
import Button from '../components/common/Button'
import Select from '../components/common/Select'
import MultiSelect from '../components/common/MultiSelect'
import Modal from '../components/common/Modal'
import Spinner from '../components/common/Spinner'
import WorkloadPanel from '../components/tasks/WorkloadPanel'
import { qaRoutingApi } from '../api/qaRouting'
import { useApi } from '../hooks/useApi'
import { useToast } from '../hooks/useToast'
import { apiErrorToast } from '../utils/errorMessages'
import '../styles/tasks.css' // the Assign popup's label row + role checkboxes

// How a recording sent for review picks its reviewer (backend crud/qa_routing.py).
const METHODS = [
  { value: 'balanced', label: 'Balanced (recommended)', hint: 'Each recording goes to the reviewer with the fewest recordings waiting; ties are picked at random.' },
  { value: 'random', label: 'Random', hint: 'Each recording goes to a randomly chosen reviewer.' },
  { value: 'round_robin', label: 'Round robin', hint: 'Recordings go to each reviewer in turn.' },
  { value: 'by_person', label: 'By person', hint: 'Only the reviewers you pick get recordings - the least busy of them first.' },
]

// "View workload" for QA: recordings waiting per reviewer.
const qaSource = (includeAdmins) => ({
  load: (params) => qaRoutingApi.reviewers({ ...params, include_admins: includeAdmins })
    .then((r) => ({ items: r.items, total: r.total, max: r.max_waiting })),
  cacheKey: `qa.reviewers.${includeAdmins ? 'a' : 'q'}`,
  intro: 'Recordings waiting per reviewer',
  segments: [{ key: 'waiting', label: 'Waiting for review', tip: 'waiting for review', tone: 'in_progress' }],
})

const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x))

const QaRoutingPage = () => {
  const toast = useToast()
  const saved = useApi(() => qaRoutingApi.get(), [])
  const [method, setMethod] = useState('balanced')
  const [includeAdmins, setIncludeAdmins] = useState(false)
  const [people, setPeople] = useState(() => new Set())
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [showWorkload, setShowWorkload] = useState(false)
  const openWorkload = useCallback(() => setShowWorkload(true), [])
  const closeWorkload = useCallback(() => setShowWorkload(false), [])

  // start from what's saved
  useEffect(() => {
    if (!saved.data) return
    setMethod(saved.data.method)
    setIncludeAdmins(saved.data.include_admins)
    setPeople(new Set(saved.data.reviewer_ids))
  }, [saved.data])

  const reviewers = useApi(() => qaRoutingApi.reviewers({ include_admins: includeAdmins, limit: 200 }), [includeAdmins],
    { cacheKey: `qa.reviewers.all.${includeAdmins ? 'a' : 'q'}`, staleMs: 60_000 })
  const byPerson = method === 'by_person'
  const info = METHODS.find((m) => m.value === method)
  const source = useMemo(() => qaSource(includeAdmins), [includeAdmins])
  const togglePerson = useCallback((id) => setPeople((prev) => {
    const next = new Set(prev)
    next.has(id) ? next.delete(id) : next.add(id)
    return next
  }), [])

  const toggleAdmins = (on) => {
    setIncludeAdmins(on)
    // unticking drops the admins already picked
    if (!on) {
      const admins = new Set((reviewers.data?.items ?? []).filter((r) => r.role !== 'qa').map((r) => r.user_id))
      setPeople((prev) => new Set([...prev].filter((id) => !admins.has(id))))
    }
  }

  const s = saved.data
  const changed = !!s && (s.method !== method || s.include_admins !== includeAdmins
    || (byPerson && !sameSet(new Set(s.reviewer_ids), people)))

  const save = async () => {
    if (byPerson && !people.size) { setError('Pick at least one reviewer.'); return }
    setError('')
    setBusy(true)
    try {
      await qaRoutingApi.save({ method, include_admins: includeAdmins, reviewer_ids: byPerson ? [...people] : [] })
      toast.success('New recordings will be sent to QA this way.', 'Saved')
      saved.refetch()
    } catch (err) {
      apiErrorToast(toast, err, 'Could not save')
    } finally { setBusy(false) }
  }

  return (
    <>
      <PageHeader title="QA Assignment" description="Choose how recordings sent for review are given to QA reviewers." />

      <Modal open={showWorkload} onClose={closeWorkload} title="QA workload" size="md"
        footer={<>
          {byPerson && <span className="wl-picked">{people.size} picked</span>}
          <Button onClick={closeWorkload}>Done</Button>
        </>}>
        <WorkloadPanel source={source} picked={byPerson ? people : undefined}
          onToggle={byPerson ? togglePerson : undefined}
          note={includeAdmins ? null : 'QA reviewers only - tick Admins to include them.'} />
      </Modal>

      <div className="card qa-routing">
        <div className="card-body">
          {saved.loading && !s ? <Spinner /> : (
            <div className="col">
              <div className="field">
                <div className="assign-label-row">
                  <label className="field-label" htmlFor="qa-method">How to send recordings to QA</label>
                  <button type="button" className="link-btn" aria-haspopup="dialog"
                    title="See how many recordings each reviewer has waiting" onClick={openWorkload}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                      strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M4 6h9M4 12h15M4 18h6" /></svg>
                    View workload
                  </button>
                </div>
                <Select id="qa-method" value={method} placeholder=""
                  onChange={(e) => { setMethod(e.target.value); setError('') }}
                  options={METHODS.map(({ value, label }) => ({ value, label }))} hint={info?.hint} />
              </div>

              {byPerson && (
                <div className="field">
                  <MultiSelect label="Reviewers"
                    items={(reviewers.data?.items ?? []).map((r) => ({ item_id: r.user_id, name: r.name }))}
                    selected={people} onChange={setPeople} placeholder="Search reviewers…"
                    noneText="Pick one or more reviewers." />
                  {error && <div className="field-error">{error}</div>}
                </div>
              )}

              {/* QA always; admins (who can use the QA view) opt in */}
              <div className="assign-roles" role="group" aria-label="Who can review">
                <span className="assign-roles-label">Send to</span>
                <label className="assign-role" title="QA reviewers always get recordings">
                  <input type="checkbox" className="table-checkbox" checked disabled />
                  QA
                </label>
                <label className="assign-role">
                  <input type="checkbox" className="table-checkbox" checked={includeAdmins}
                    onChange={(e) => toggleAdmins(e.target.checked)} />
                  Admins
                </label>
              </div>

              <p className="text-sm subtle" style={{ margin: 0 }}>
                A recording sent back for rework always returns to the reviewer who asked for it.
              </p>

              <div className="qa-routing-actions">
                <Button onClick={save} loading={busy} disabled={!changed}>Save</Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  )
}

export default QaRoutingPage
