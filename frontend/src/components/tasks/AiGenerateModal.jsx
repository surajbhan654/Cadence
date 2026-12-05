import React, { useRef, useState } from 'react'
import Modal from '../common/Modal'
import Button from '../common/Button'
import Input from '../common/Input'
import Select from '../common/Select'
import Textarea from '../common/Textarea'
import Spinner from '../common/Spinner'
import TaskSpecSummary from './spec/TaskSpecSummary'
import { SimilarList } from './SimilarTasksNotice'
import { batchTwins, levelOf } from '../../utils/similarity'
import AiOptions, { AiOptionsSummary, MiniStepper, emptyOptions, suggestOptions, toRequest, PRIORITIES, COUNT_MIN, COUNT_MAX } from './AiOptions'
import { useTaxonomy } from '../../hooks/useTaxonomy'
import { taskApi } from '../../api/tasks'
import { apiErrorToast, parseApiError } from '../../utils/errorMessages'
import { titleCase, headingCase } from '../../utils/format'
import '../../styles/tasks.css'

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

// Same step-wise layout as the manual task form. Every option is optional
// (empty = All), so any step can be opened and Generate works from any step.
const STEPS = [
  { id: 'details', label: 'Task details' },
  { id: 'setup', label: 'Capture setup' },
  { id: 'where', label: 'Location' },
  { id: 'params', label: 'Operator & conditions' },
  { id: 'summary', label: 'Review & generate' },
]

const Check = () => (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
)

const StepRail = ({ current, visited, onGo, actions }) => (
  <>
    <nav className="ts-rail" aria-label="Steps">
      <ol>
        {STEPS.map((s, i) => {
          const done = visited.has(i) && i !== current
          return (
            <li key={s.id} className={`ts-rail-step ${done ? 'ok' : 'todo'}${i === current ? ' current' : ''}`}>
              <button type="button" onClick={() => onGo(i)} aria-current={i === current ? 'step' : undefined}>
                <span className="ts-rail-dot">{done ? <Check /> : i + 1}</span>
                <span className="ts-rail-label">{headingCase(s.label)}</span>
              </button>
            </li>
          )
        })}
      </ol>
      <div className="ai-rail-actions">{actions}</div>
    </nav>
    <div className="ts-rail-compact">
      <span aria-hidden="true">Step {current + 1} of {STEPS.length} · <strong>{STEPS[current].label}</strong></span>
      <span className="ts-rail-track" aria-hidden="true"><span style={{ width: `${((current + 1) / STEPS.length) * 100}%` }} /></span>
      <div className="ai-rail-actions row">{actions}</div>
    </div>
  </>
)

const Sparkle = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style={{ marginRight: 6 }}>
    <path d="M12 2l1.9 5.6L19.5 9.5l-5.6 1.9L12 17l-1.9-5.6L4.5 9.5l5.6-1.9z" /><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z" />
  </svg>
)

/**
 * Generate with AI: the same options as the manual form (anything left on
 * "All" mixes every value), the backend picks valid setups from them and
 * Gemini writes the title and description. Every draft is shown as an editable preview; nothing is
 * created until "Create N tasks" (same rules as a manual task).
 */
const AiGenerateModal = ({ categories, onClose, onCreated, toast }) => {
  const { tx } = useTaxonomy()
  const [step, setStep] = useState('config') // config | generating | review
  const [opts, setOpts] = useState(null)
  const [drafts, setDrafts] = useState([])
  const [setups, setSetups] = useState(0)
  const [busy, setBusy] = useState(false)
  const [cur, setCur] = useState(0)
  const [visited, setVisited] = useState(() => new Set([0]))
  const paneRef = useRef(null)
  const isLast = cur === STEPS.length - 1
  const limits = tx?.taskTime || { min: 2, max: 15 }
  const options = opts ?? (tx ? emptyOptions(limits) : null)
  const n = options?.count ?? 1
  // Balanced: prefers values with the fewest tasks so far (counts from the
  // server, cached there for a minute). Falls back to plain random picks.
  const [suggesting, setSuggesting] = useState(false)
  const suggest = async () => {
    setSuggesting(true)
    let coverage = null
    try { coverage = await taskApi.coverage() } catch { /* fall back to random */ }
    setOpts((cur) => suggestOptions(tx, categories, cur ?? options, coverage))
    setSuggesting(false)
    toast.success(coverage
      ? 'Empty options were filled, preferring the ones with the fewest tasks so far. Your own choices were kept.'
      : 'Empty options were filled in. Your own choices were kept - change anything you like.', 'Suggestion ready')
  }
  const reset = () => {
    setOpts({ ...emptyOptions(limits), count: options.count })
    toast.info('Every option is back to All.')
  }
  // nothing to reset: every option is still on All (the task count doesn't count)
  // Nothing left to fill: a suggestion only fills options still on All, so if
  // it would change nothing the button is off (Reset, or clearing an option,
  // turns it back on). Randomness only touches empty options, so comparing a
  // trial run with the current choices is exact.
  const nothingToFill = !!options && !!tx
    && JSON.stringify(suggestOptions(tx, categories, options)) === JSON.stringify(options)
  const pristine = !!options && options.time_min === limits.min && options.time_max === limits.max
    && ['category_ids', 'priorities', 'agent_type_ids', 'collection_type_ids', 'domain_ids', 'room_ids', 'object_ids', 'operational_focus_ids']
      .every((k) => !options[k].length)
    && Object.values(options.parameters).every((ids) => !ids.length)
  const railActions = (
    <>
      <button type="button" className="ai-suggest" onClick={suggest} disabled={nothingToFill || suggesting} aria-label="AI suggestion"
        data-tip={nothingToFill ? 'Every option is set - reset or clear one to suggest again'
          : 'Fills the options left on All, preferring the ones with the fewest tasks so far'}>
        <Sparkle />AI suggestion
      </button>
      <button type="button" className="ai-reset" onClick={reset} disabled={pristine} aria-label="Reset" data-tip="Reset">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
          strokeLinejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></svg>
      </button>
    </>
  )
  const goTo = (i) => {
    setVisited((v) => new Set(v).add(cur).add(i))
    setCur(i)
    paneRef.current?.scrollTo({ top: 0 })
  }

  const activeCategories = categories.filter((c) => c.is_active)

  const generate = async () => {
    setStep('generating')
    try {
      const res = await taskApi.aiGenerate(toRequest(tx, options))
      setSetups(res.unique_setups || res.drafts.length)
      setDrafts(res.drafts.map((d, i) => ({ ...d, _id: `${Date.now()}-${i}`, _errors: {} })))
      setStep('review')
    } catch (err) {
      apiErrorToast(toast, err, 'Could not generate tasks')
      setStep('config')
    }
  }

  const timers = useRef({})
  const recheck = (id, title, roomId) => {
    clearTimeout(timers.current[id])
    timers.current[id] = setTimeout(() => {
      const t = title.trim()
      if (!t) return
      taskApi.similar([{ title: t.slice(0, 500), room_id: roomId }])
        .then((res) => setDrafts((prev) => prev.map((d) => (
          d._id === id && d.title === title ? { ...d, similar: res[0]?.matches || [] } : d))))
        .catch(() => {})
    }, 450)
  }
  const update = (id, patch) => setDrafts((prev) => prev.map((d) => {
    if (d._id !== id) return d
    const errs = { ...d._errors }
    for (const k of Object.keys(patch)) delete errs[k]
    if ('title' in patch) recheck(id, patch.title, d.room_id)
    return { ...d, ...patch, _errors: errs }
  }))
  const remove = (id) => setDrafts((prev) => prev.filter((d) => d._id !== id))

  // Regenerate one draft: same setup, new text - kept clear of the other drafts' titles.
  const regenerate = async (id) => {
    const d = drafts.find((x) => x._id === id)
    if (!d) return
    setDrafts((prev) => prev.map((x) => (x._id === id ? { ...x, _regen: true } : x)))
    try {
      const res = await taskApi.aiGenerate({
        count: 1,
        time_min: options.time_min,
        time_max: options.time_max,
        category_ids: options.category_ids,
        setup: {
          agent_type_id: d.agent_type_id, collection_type_ids: d.collection_type_ids, domain_id: d.domain_id,
          room_id: d.room_id, object_ids: d.object_ids, operational_focus_id: d.operational_focus_id,
          parameters: d.parameters, priority: d.priority,
        },
        avoid_titles: drafts.map((x) => x.title).filter(Boolean).slice(0, 20),
      })
      const n = res.drafts[0]
      setDrafts((prev) => prev.map((x) => (x._id === id ? {
        ...x, title: n.title, description: n.description, category_id: n.category_id,
        estimated_time_minutes: n.estimated_time_minutes, similar: n.similar || [], _errors: {}, _regen: false,
      } : x)))
    } catch (err) {
      setDrafts((prev) => prev.map((x) => (x._id === id ? { ...x, _regen: false } : x)))
      apiErrorToast(toast, err, 'Could not regenerate the task')
    }
  }
  const twins = batchTwins(drafts.map((d) => [d.title, d.room_id]))
  const flagged = drafts.filter((d, i) => d.similar?.length || twins[i]).length

  // Quick checks before sending; the server applies the full task rules.
  const localErrors = (d) => {
    const e = {}
    if (!d.title.trim()) e.title = 'Enter a title.'
    if (!d.description.trim()) e.description = 'Enter a description.'
    const m = Number(d.estimated_time_minutes)
    if (!Number.isInteger(m) || m < limits.min || m > limits.max) {
      e.estimated_time_minutes = `${limits.min}–${limits.max} minutes.`
    }
    return e
  }

  const create = async () => {
    const checked = drafts.map((d) => ({ ...d, _errors: localErrors(d) }))
    setDrafts(checked)
    if (checked.some((d) => Object.keys(d._errors).length)) return
    setBusy(true)
    try {
      const rows = drafts.map(({ _id, _errors, _regen, similar, same_as_draft: _s, ...d }) => ({
        ...d,
        title: d.title.trim(),
        description: d.description.trim(),
        category_id: Number(d.category_id),
        estimated_time_minutes: Number(d.estimated_time_minutes),
      }))
      const res = await taskApi.bulkImport({ source: 'ai', rows, all_or_nothing: true })
      if (res.errors?.length) {
        // nothing was created - show each problem on its task
        setDrafts((prev) => prev.map((d, i) => {
          const rowErr = res.errors.find((e) => e.row_index === i)
          if (!rowErr) return d
          const errs = {}
          for (const e of rowErr.errors.length ? rowErr.errors : [rowErr]) {
            const field = (e.field || '_row').split('.')[0]
            errs[field] = errs[field] || e.message || e.error
          }
          return { ...d, _errors: errs }
        }))
        toast.error('Fix the highlighted tasks, then try again.', 'Nothing was created')
        return
      }
      onCreated(res.created)
    } catch (err) {
      const p = parseApiError(err)
      toast.error(p.message, 'Could not create tasks')
    } finally {
      setBusy(false)
    }
  }

  const footer = step === 'config' ? (
    <>
      <span className="ai-foot-note">Anything left on <strong>All</strong> is mixed across every value that fits.</span>
      {cur > 0
        ? <Button variant="ghost" onClick={() => goTo(cur - 1)}>← Back</Button>
        : <Button variant="ghost" onClick={onClose}>Cancel</Button>}
      {isLast
        ? <Button onClick={generate} disabled={!options}><Sparkle />Generate {plural(n, 'task')}</Button>
        : <Button onClick={() => goTo(cur + 1)}>Next →</Button>}
    </>
  ) : step === 'review' ? (
    <>
      <Button variant="ghost" onClick={() => setStep('config')} disabled={busy}>Back</Button>
      <Button onClick={create} loading={busy} disabled={!drafts.length}>
        Create {plural(drafts.length, 'task')}
      </Button>
    </>
  ) : null

  return (
    <Modal
      open
      onClose={busy ? undefined : onClose}
      title={step === 'review' ? `Review ${plural(drafts.length, 'AI task')}` : 'Generate with AI'}
      size={step === 'generating' ? 'md' : 'xl'}
      fullscreenOnMobile
      closeOnBackdrop={false}
      footer={footer}
    >
      {step === 'config' && (options ? (
        <div className="ts-apply">
          <StepRail current={cur} visited={visited} onGo={goTo} actions={railActions} />
          <div className="ts-apply-pane" ref={paneRef}>
            {isLast ? (
              <div className="ai-final">
                <div className="ai-final-head">
                  <span className="ai-final-icon" aria-hidden="true"><Sparkle /></span>
                  <div className="grow">
                    <h4>Ready to generate</h4>
                    <p>AI writes each title and description; the setup is picked from these choices. You'll preview and edit every task before anything is created.</p>
                  </div>
                </div>
                <AiOptionsSummary tx={tx} categories={categories} value={options} />
                <div className="ai-count">
                  <div>
                    <div className="field-label">Number of tasks</div>
                    <div className="field-hint">How many tasks to generate ({COUNT_MIN}–{COUNT_MAX} at a time).</div>
                  </div>
                  <MiniStepper value={n} min={COUNT_MIN} max={COUNT_MAX} label="tasks" unit="tasks"
                    onChange={(count) => setOpts({ ...options, count })} />
                </div>
              </div>
            ) : (
              <AiOptions tx={tx} categories={categories} value={options} onChange={setOpts} section={STEPS[cur].id} />
            )}
          </div>
        </div>
      ) : (
        <div className="ai-generating"><Spinner size="md" /></div>
      ))}

      {step === 'generating' && (
        <div className="ai-generating">
          <Spinner size="md" />
          <strong>Generating {plural(n, 'task')}…</strong>
          <span className="text-sm muted">This usually takes a few seconds.</span>
        </div>
      )}

      {step === 'review' && (
        <div className="ai-review">
          <div className="alert info text-sm">
            Edit anything you like - the setup on the right is fixed. Nothing is saved until you create the tasks.
          </div>
          {setups > 0 && setups < drafts.length && (
            <div className="alert warning text-sm">
              {/* one block: .alert is a flex row, loose text + <strong> would split into columns */}
              <p className="grow" style={{ margin: 0 }}>
                Your choices allow only {plural(setups, 'different setup')}, so some of these {drafts.length} tasks
                share one (each still has its own title and description). For more variety, leave more options on <strong>All</strong>.
              </p>
            </div>
          )}
          {flagged > 0 && (
            <div className="alert warning text-sm">
              <p className="grow" style={{ margin: 0 }}>
                {plural(flagged, 'task')} {flagged === 1 ? 'looks' : 'look'} like an existing task or another one here.
                Regenerate, edit or remove {flagged === 1 ? 'it' : 'them'} - anything 90% or more alike can't be created.
              </p>
            </div>
          )}
          {!drafts.length && <p className="text-sm muted">All tasks removed. Go back to generate more.</p>}
          {drafts.map((d, i) => (
            <article key={d._id} className={`ai-draft${d.similar?.some((m) => (m.level || levelOf(m.score, m.exact)) === 'blocked') || twins[i]?.level === 'blocked' ? ' is-exact' : ''}`}>
              <header className="ai-draft-head">
                <span className="ai-draft-n">Task {i + 1}</span>
                {(d.similar?.some((m) => (m.level || levelOf(m.score, m.exact)) === 'blocked') || twins[i]?.level === 'blocked')
                  ? <span className="ai-flag exact">Too close - can't be created</span>
                  : (d.similar?.some((m) => (m.level || levelOf(m.score, m.exact)) === 'high') || twins[i]?.level === 'high')
                    ? <span className="ai-flag exact">Very similar</span>
                  : (d.similar?.length || twins[i]) ? <span className="ai-flag near">Looks similar</span> : null}
                {d._errors._row && <span className="field-error">{d._errors._row}</span>}
                <span className="ai-draft-actions">
                  <Button size="sm" variant="ghost" onClick={() => regenerate(d._id)} loading={d._regen}
                    aria-label={`Regenerate task ${i + 1}`}>Regenerate</Button>
                  <Button size="sm" variant="ghost" onClick={() => remove(d._id)} aria-label={`Remove task ${i + 1}`}>Remove</Button>
                </span>
              </header>
              <div className="ai-draft-body">
                <div className="ai-draft-text">
                  <Input label="Title" required maxLength={500} value={d.title}
                    onChange={(e) => update(d._id, { title: e.target.value })} error={d._errors.title} />
                  {twins[i] && (
                    <div className={`sim-notice compact ${twins[i].level === 'medium' ? 'near' : 'exact'}`} role="status">
                      {twins[i].exact ? 'Same title as' : `${Math.round(twins[i].score * 100)}% alike to`} <strong>Task {twins[i].index + 1}</strong> in this list
                      {twins[i].level === 'blocked' ? ' - change one of them, this can\'t be created.' : '.'}
                    </div>
                  )}
                  <SimilarList matches={d.similar} compact />
                  <Textarea label="Description" required rows={3} maxLength={10000} value={d.description}
                    onChange={(e) => update(d._id, { description: e.target.value })} error={d._errors.description} />
                  <div className="ai-draft-row">
                    <Select label="Category" required value={d.category_id} error={d._errors.category_id}
                      onChange={(e) => update(d._id, { category_id: e.target.value })}
                      options={activeCategories.map((c) => ({ value: c.task_category_id, label: titleCase(c.name) }))} />
                    <div className="ai-field">
                      <div className="field-label">Priority</div>
                      <div className="ts-segment" role="radiogroup" aria-label="Priority">
                        {PRIORITIES.map((p) => (
                          <button key={p} type="button" role="radio" aria-checked={d.priority === p}
                            className={d.priority === p ? `on p-${p}` : ''} onClick={() => update(d._id, { priority: p })}>{p}</button>
                        ))}
                      </div>
                    </div>
                    <Input label="Minutes" required type="number" min={limits.min} max={limits.max}
                      value={d.estimated_time_minutes} error={d._errors.estimated_time_minutes}
                      onChange={(e) => update(d._id, { estimated_time_minutes: e.target.value })} />
                  </div>
                </div>
                <aside className="ai-draft-spec">
                  {tx && (
                    <TaskSpecSummary tx={tx} spec={d}
                      skillIds={tx.requiredSkills(d.collection_type_ids, d.agent_type_id).map((s) => s.item_id)} />
                  )}
                </aside>
              </div>
            </article>
          ))}
        </div>
      )}
    </Modal>
  )
}

export default AiGenerateModal
