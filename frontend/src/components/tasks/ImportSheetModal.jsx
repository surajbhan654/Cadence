import React, { useMemo, useRef, useState } from 'react'
import Modal from '../common/Modal'
import Button from '../common/Button'
import Spinner from '../common/Spinner'
import { useTaxonomy } from '../../hooks/useTaxonomy'
import { useApi } from '../../hooks/useApi'
import { taskCategoryApi } from '../../api/taskCategories'
import SheetRowEditor from './SheetRowEditor'
import { IconPencil } from '../common/Icons'
import { taskApi } from '../../api/tasks'
import { apiErrorToast, parseApiError } from '../../utils/errorMessages'
import '../../styles/tasks.css'
import '../../styles/taxonomy.css' // .tx-icon-btn

/**
 * Import from sheet: download the template (Excel with dropdowns, or CSV),
 * upload the filled file, review every row - ready / problems / looks like
 * an existing task - then create the chosen rows. The server matches names
 * to the taxonomy and checks each row with the same rules as a manual task;
 * nothing is saved before "Create".
 */

// Keep the spinner up for at least ~0.4 s so fast results don't just flash past.
const MIN_SPIN_MS = 400
const atLeast = (promise, ms = MIN_SPIN_MS) =>
  Promise.all([promise, new Promise((r) => setTimeout(r, ms))]).then(([v]) => v)

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

const saveBlob = (blob, name) => {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = name
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const UploadIcon = () => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 8.5a4 4 0 0 1-.5 9.5" />
    <path d="M12 12v8M8.5 15.5 12 12l3.5 3.5" />
  </svg>
)

const ImportSheetModal = ({ onClose, onCreated, toast }) => {
  const { tx } = useTaxonomy()
  const inputRef = useRef(null)
  const [step, setStep] = useState('upload') // upload | review
  const [file, setFile] = useState(null)
  // the picked file uploads (and is checked) straight away:
  // { status: 'uploading' | 'checking' | 'done' | 'error', progress 0..1, error }
  const [upload, setUpload] = useState(null)
  const abortRef = useRef(null)
  const [drag, setDrag] = useState(false)
  const [result, setResult] = useState(null)
  const [chosen, setChosen] = useState(new Set())
  const [filter, setFilter] = useState('all') // all | ready | problems | similar
  const [busy, setBusy] = useState(false)
  const [downloading, setDownloading] = useState(null)
  const [createErrors, setCreateErrors] = useState({}) // row_number -> message
  const [editing, setEditing] = useState(null) // row_number being edited
  const cats = useApi(() => taskCategoryApi.list({ limit: 200 }), [], { cacheKey: 'categories.all', staleMs: 60_000 })

  const name = (id) => (id ? tx?.item(id)?.name : null)

  const download = async (format) => {
    setDownloading(format)
    try {
      saveBlob(await taskApi.importTemplate(format), `orbit-task-import-template.${format}`)
    } catch (err) {
      apiErrorToast(toast, err, 'Could not download the template')
    } finally { setDownloading(null) }
  }

  const reset = () => {
    abortRef.current?.abort()
    setFile(null); setUpload(null); setResult(null)
  }

  const pick = async (f) => {
    if (!f) return
    if (!/\.(xlsx|csv)$/i.test(f.name)) {
      toast.error('Choose a .xlsx or .csv file.', 'Unsupported file')
      return
    }
    if (f.size > 2 * 1024 * 1024) {
      toast.error('That file is larger than 2 MB. Split it into smaller sheets.', 'File too large')
      return
    }
    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setFile(f); setResult(null)
    setUpload({ status: 'uploading', progress: 0 })
    try {
      const res = await atLeast(taskApi.importParse(f, (p) => setUpload((u) => (
        u && u.status === 'uploading' ? { ...u, progress: p, status: p >= 1 ? 'checking' : 'uploading' } : u
      )), ctrl.signal))
      if (ctrl.signal.aborted) return
      setResult(res)
      // ready rows are ticked - except exact repeats of an existing task or an earlier row
      setChosen(new Set(res.rows.filter((r) => r.valid)
        .map((r) => r.row_number)))
      setCreateErrors({})
      setFilter('all')
      setUpload({ status: 'done', progress: 1 })
    } catch (err) {
      if (ctrl.signal.aborted || err?.code === 'ERR_CANCELED') return
      setUpload({ status: 'error', progress: 0, error: parseApiError(err).message })
    }
  }

  const rows = result?.rows ?? []
  const counts = useMemo(() => ({
    all: rows.length,
    ready: rows.filter((r) => r.valid).length,
    problems: rows.filter((r) => !r.valid).length,
    similar: rows.filter((r) => r.valid && r.similar.length).length,
  }), [rows])
  const shown = rows.filter((r) => (
    filter === 'ready' ? r.valid
      : filter === 'problems' ? !r.valid
        : filter === 'similar' ? r.valid && r.similar.length
          : true))

  const toggle = (n) => setChosen((prev) => {
    const next = new Set(prev)
    if (next.has(n)) next.delete(n); else next.add(n)
    return next
  })
  const allReadyChosen = counts.ready > 0 && rows.filter((r) => r.valid).every((r) => chosen.has(r.row_number))
  const toggleAll = () => setChosen(allReadyChosen ? new Set()
    : new Set(rows.filter((r) => r.valid).map((r) => r.row_number)))

  const create = async () => {
    const picked = rows.filter((r) => r.valid && chosen.has(r.row_number))
    if (!picked.length) return
    setBusy(true)
    try {
      const res = await atLeast(taskApi.bulkImport({
        source: 'sheet',
        source_sheet_name: result.sheet_name,
        rows: picked.map((r) => ({ ...r.spec, source_row_id: String(r.row_number) })),
        all_or_nothing: true,
      }))
      if (res.errors?.length) {
        const errs = {}
        for (const e of res.errors) errs[picked[e.row_index].row_number] = e.error
        setCreateErrors(errs)
        toast.error('Nothing was created - fix or untick the highlighted rows.', 'Some rows were refused')
        return
      }
      onCreated(res.created)
    } catch (err) {
      const p = parseApiError(err)
      toast.error(p.message, 'Could not create tasks')
    } finally { setBusy(false) }
  }

  const chosenCount = rows.filter((r) => r.valid && chosen.has(r.row_number)).length

  const editingRow = rows.find((r) => r.row_number === editing)
  const saveRow = (updated) => {
    setResult((res) => ({ ...res, rows: res.rows.map((r) => (r.row_number === updated.row_number ? updated : r)) }))
    setChosen((prev) => new Set(prev).add(updated.row_number))
    setCreateErrors((e) => { const n = { ...e }; delete n[updated.row_number]; return n })
    setEditing(null)
    toast.success(`Row ${updated.row_number} is ready.`)
  }

  const footer = step === 'upload' ? (
    <>
      <Button variant="ghost" onClick={onClose}>Cancel</Button>
      <Button onClick={() => setStep('review')} disabled={upload?.status !== 'done'}>
        {upload?.status === 'done' ? `Review ${plural(result.rows.length, 'row')}` : 'Review rows'}
      </Button>
    </>
  ) : step === 'review' ? (
    <>
      <span className="ai-foot-note">Rows with problems are never created - fix them here with ✏️, or in the sheet.</span>
      <Button variant="ghost" onClick={() => { reset(); setStep('upload') }} disabled={busy}>← Choose another file</Button>
      <Button onClick={create} loading={busy} disabled={!chosenCount}>Create {plural(chosenCount, 'task')}</Button>
    </>
  ) : null

  // One popup at a time: while a row is being edited the review steps aside,
  // and comes back exactly as it was (ticks, filters) on Save or Cancel.
  if (editingRow) {
    return (
      <SheetRowEditor
        row={editingRow}
        categories={cats.data ?? []}
        others={rows.filter((r) => r.row_number !== editingRow.row_number && r.valid && r.spec?.title)
          .map((r) => ({ row_number: r.row_number, title: r.spec.title, room_id: r.spec.room_id }))}
        onCancel={() => setEditing(null)}
        onSaved={saveRow}
      />
    )
  }

  return (
    <Modal open onClose={busy ? undefined : onClose}
      title={step === 'review' ? `Review ${file?.name || 'sheet'}` : 'Import from sheet'}
      size={step === 'review' ? '2xl' : 'lg'} fullscreenOnMobile closeOnBackdrop={false} footer={footer}>
      {step === 'upload' && (
        <div className="imp-upload">
          <section className="imp-step">
            <span className="imp-step-n">1</span>
            <div className="grow">
              <h4>Download the template</h4>
              <p>The Excel template has a dropdown for every value, built from your Task Taxonomy, and a How-to sheet.</p>
              <div className="imp-dl">
                <Button variant="secondary" onClick={() => download('xlsx')} loading={downloading === 'xlsx'}>
                  Excel template (.xlsx)
                </Button>
                <Button variant="ghost" onClick={() => download('csv')} loading={downloading === 'csv'}>CSV template</Button>
              </div>
            </div>
          </section>
          <section className="imp-step">
            <span className="imp-step-n">2</span>
            <div className="grow">
              <h4>Upload the filled sheet</h4>
              <p>One task per row, up to 500 rows. Every row is checked before anything is created.</p>
              <button type="button"
                // one sheet at a time: locked while a file is added - remove it first
                className={`imp-drop${drag ? ' drag' : ''}${file ? ' compact locked' : ''}`}
                disabled={!!file} aria-disabled={!!file}
                onClick={() => { if (!file) inputRef.current?.click() }}
                onDragOver={(e) => { e.preventDefault(); if (!file) setDrag(true) }}
                onDragLeave={() => setDrag(false)}
                onDrop={(e) => { e.preventDefault(); setDrag(false); if (!file) pick(e.dataTransfer.files?.[0]) }}>
                <span className="imp-drop-icon"><UploadIcon /></span>
                {file ? (
                  <span className="imp-drop-locked">Only one sheet at a time - remove the file below to upload a different one</span>
                ) : (
                  <>
                    <strong>Drop your .xlsx or .csv file here</strong>
                    <span>or <u>click to browse</u> · one file, max 2 MB</span>
                  </>
                )}
              </button>
              {file && upload && (
                <div className={`imp-file ${upload.status}`}>
                  <span className={`imp-file-type ${/\.xlsx$/i.test(file.name) ? 'xlsx' : 'csv'}`}>
                    {/\.xlsx$/i.test(file.name) ? 'XLSX' : 'CSV'}
                  </span>
                  <div className="imp-file-main">
                    <div className="imp-file-name" title={file.name}>{file.name}</div>
                    {upload.status === 'uploading' || upload.status === 'checking' ? (
                      <>
                        <div className="imp-progress"><span style={{ width: `${Math.round(upload.progress * 100)}%` }} /></div>
                        <div className="imp-file-meta">
                          {upload.status === 'uploading'
                            ? `Uploading… ${Math.round(upload.progress * 100)}%`
                            : 'Checking rows…'}
                        </div>
                      </>
                    ) : upload.status === 'done' ? (
                      <div className="imp-file-meta">
                        {(file.size / 1024).toFixed(1)} KB · {plural(result.rows.length, 'row')} ·{' '}
                        <span className="ok">{result.valid_count} ready</span>
                        {result.invalid_count > 0 && <> · <span className="bad">{result.invalid_count} with problems</span></>}
                      </div>
                    ) : (
                      <div className="imp-file-meta bad">{upload.error}</div>
                    )}
                  </div>
                  <span className="imp-file-state" aria-live="polite">
                    {upload.status === 'done' && (
                      <><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"
                        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>Uploaded</>
                    )}
                    {(upload.status === 'uploading' || upload.status === 'checking') && <Spinner size="sm" />}
                    {upload.status === 'error' && 'Failed'}
                  </span>
                  <button type="button" className="tx-icon-btn danger imp-file-remove" onClick={reset}
                    aria-label={`Remove ${file.name}`} title="Remove">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                      strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
                  </button>
                </div>
              )}
              <input ref={inputRef} type="file" accept=".xlsx,.csv" hidden
                onChange={(e) => { pick(e.target.files?.[0]); e.target.value = '' }} />
            </div>
          </section>
        </div>
      )}

      {step === 'review' && result && (
        <div className="imp-review">
          <div className="imp-toolbar">
            <div className="imp-chips" role="tablist" aria-label="Filter rows">
              {[
                ['all', 'All rows', counts.all],
                ['ready', 'Ready', counts.ready],
                ['problems', 'Problems', counts.problems],
                ['similar', 'Looks like an existing task', counts.similar],
              ].map(([key, label, n]) => (
                <button key={key} type="button" role="tab" aria-selected={filter === key}
                  className={`imp-chip ${key}${filter === key ? ' on' : ''}`} onClick={() => setFilter(key)}>
                  {label} <b>{n}</b>
                </button>
              ))}
            </div>
            <span className="imp-selected" aria-live="polite">
              <b>{chosenCount}</b> of {counts.ready} selected
            </span>
          </div>

          <div className="imp-table-wrap">
            <table className="imp-table">
              <thead>
                <tr>
                  <th style={{ width: 36 }}>
                    <input type="checkbox" aria-label="Select all ready rows" checked={allReadyChosen}
                      onChange={toggleAll} disabled={!counts.ready} />
                  </th>
                  <th style={{ width: 56 }}>Row</th>
                  <th>Task</th>
                  <th style={{ width: 230 }}>Setup</th>
                  <th style={{ width: 300 }}>Check</th>
                  <th style={{ width: 52 }} aria-label="Edit" />
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const s = r.spec || {}
                  const err = createErrors[r.row_number]
                  return (
                    <tr key={r.row_number} className={!r.valid || err ? 'bad' : r.similar.some((m) => m.level === 'high') ? 'risk' : (r.similar.length || r.same_as_row) ? 'warn' : ''}>
                      <td>
                        <input type="checkbox" aria-label={`Create row ${r.row_number}`} disabled={!r.valid}
                          checked={r.valid && chosen.has(r.row_number)} onChange={() => toggle(r.row_number)} />
                      </td>
                      <td className="mono subtle">{r.row_number}</td>
                      <td>
                        <div className="imp-title">
                          {(s.title ?? r.values.title) || <span className="subtle">No title</span>}
                          {r.edited && <span className="imp-edited">Edited</span>}
                        </div>
                        {(s.description ?? r.values.description) && <div className="imp-desc">{s.description ?? r.values.description}</div>}
                      </td>
                      <td className="imp-setup">
                        {r.valid ? (
                          <>
                            <div>{name(s.agent_type_id)}</div>
                            <div className="subtle">{name(s.domain_id)} › {name(s.room_id)}</div>
                          </>
                        ) : (
                          <>
                            <div>{r.values.agent || '—'}</div>
                            <div className="subtle">{[r.values.domain, r.values.room].filter(Boolean).join(' › ') || '—'}</div>
                          </>
                        )}
                      </td>
                      <td>
                        {err ? <div className="imp-msg bad">{err}</div>
                          : !r.valid ? (
                            <>
                              <ul className="imp-msgs">
                                {r.errors.map((e, i) => <li key={i}>{e.message}</li>)}
                              </ul>
                              <button type="button" className="link-btn imp-fix" onClick={() => setEditing(r.row_number)}>Fix row</button>
                            </>
                          ) : r.similar.length ? (
                            <div className={`imp-msg ${r.similar[0].level === 'high' ? 'risk' : 'warn'}`}>
                              {r.similar[0].level === 'high' ? 'Very similar to' : 'Similar to'}{' '}
                              <span className="mono">{r.similar[0].task_key}</span> "{r.similar[0].title}"
                              {' '}({Math.round(r.similar[0].score * 100)}% alike, same room) - you can still create it.
                            </div>
                          ) : r.same_as_row ? (
                            <div className="imp-msg warn">Similar to row {r.same_as_row} in this sheet (same room) - you can still create it.</div>
                          ) : (
                            <div className="imp-msg ok">Ready</div>
                          )}
                      </td>
                      <td>
                        <button type="button" className="tx-icon-btn" onClick={() => setEditing(r.row_number)}
                          aria-label={`Edit row ${r.row_number}`} title="Edit">
                          <IconPencil width={16} height={16} />
                        </button>
                      </td>
                    </tr>
                  )
                })}
                {!shown.length && (
                  <tr><td colSpan={6} className="subtle text-sm" style={{ padding: 20, textAlign: 'center' }}>No rows here.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Modal>
  )
}

export default ImportSheetModal
