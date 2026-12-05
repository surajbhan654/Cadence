import React from 'react'
import Input from '../../common/Input'
import Select from '../../common/Select'
import Textarea from '../../common/Textarea'
import AgentIcon from './AgentIcon'
import { titleCase } from '../../../utils/format'
import { headingCase } from '../../../utils/format'

/**
 * The task spec form body, driven by useTaskSpec(). Used by the create /
 * edit form and (with a subset of `sections`) replication; Phase 4's sheet
 * and AI review screens reuse it too.
 *
 *   <TaskSpecEditor form={form} categories={categories} tx={tx} />
 */

// Default order for create/edit: the details a person reads first, then the setup.
const SECTIONS = ['details', 'setup', 'where', 'params']
const PRIORITIES = ['P0', 'P1', 'P2', 'P3']

const FieldError = ({ id, error }) =>
  error ? <div id={id} className="field-error" role="alert">{error}</div> : null

const Section = ({ n, title, hint, children, aside }) => (
  <section className="ts-section">
    <header className="ts-section-head">
      {n != null && <span className="ts-step" aria-hidden="true">{n}</span>}
      <div className="grow">
        <h4>{headingCase(title)}</h4>
        {hint && <p>{hint}</p>}
      </div>
      {aside}
    </header>
    <div className="ts-section-body">{children}</div>
  </section>
)

const Field = ({ label, error, errorId, children, hint, required, optional }) => (
  <div className="ts-field">
    <div className="field-label">
      {label}{required && <span className="required" aria-hidden="true">*</span>}
      {optional && <span className="ts-optional">optional</span>}
    </div>
    {children}
    {hint && !error && <div className="field-hint">{hint}</div>}
    <FieldError id={errorId} error={error} />
  </div>
)

/** Single-select chips; `allowAny` adds a leading "Any" (null) option. */
export const SingleChips = ({ items, value, onChange, allowAny, anyLabel = 'Any', suggested, label }) => (
  <div className="tx-chips" role="radiogroup" aria-label={label}>
    {allowAny && (
      <button type="button" role="radio" aria-checked={value == null}
        className={`tx-chip${value == null ? ' on' : ''}`} onClick={() => onChange(null)}>
        {anyLabel}
      </button>
    )}
    {items.map((it) => {
      const on = value === it.item_id
      return (
        <button key={it.item_id} type="button" role="radio" aria-checked={on}
          className={`tx-chip${on ? ' on' : ''}${suggested?.has(it.item_id) && !on ? ' suggested' : ''}`}
          onClick={() => onChange(on && allowAny ? null : it.item_id)}>
          {it.name}
        </button>
      )
    })}
  </div>
)

/** Multi-select chips with optional per-item disabled reason. */
export const MultiChips = ({ items, values, onChange, label, emptyText }) => {
  if (!items.length) return <span className="subtle text-sm">{emptyText}</span>
  const set = new Set(values)
  return (
    <div className="tx-chips" role="group" aria-label={label}>
      {items.map((it) => {
        const on = set.has(it.item_id)
        const disabled = !!it.disabledReason && !on
        return (
          <button key={it.item_id} type="button" aria-pressed={on} disabled={disabled}
            className={`tx-chip${on ? ' on' : ''}${disabled ? ' off' : ''}`}
            title={it.disabledReason || undefined}
            onClick={() => onChange(on ? values.filter((v) => v !== it.item_id) : [...values, it.item_id])}>
            {it.name}
          </button>
        )
      })}
    </div>
  )
}

// `locked` (e.g. replicating): fields shown read-only elsewhere and hidden here.
const TaskSpecEditor = ({ form, tx, categories = [], sections = SECTIONS, numbered = true, descriptionLabel, locked = [] }) => {
  const isLocked = (k) => locked.includes(k)
  const { spec, update, setParameter, errors, options, notes } = form
  let n = 0
  const step = () => (numbered ? ++n : null)
  const { min, max } = tx.taskTime
  const groups = [
    ['diversity', 'Operator profile', 'Who performs it — balanced across the dataset. Leave “Any” to not constrain.'],
    ['environment', 'Conditions', 'Environment the capture must happen in.'],
  ]

  const timeField = () => (
    <Field label="Estimated time" required error={errors.estimated_time_minutes}>
      {/* the allowed range sits centred under the stepper */}
      <div className="ts-stepper-wrap">
      <div className="ts-stepper">
        <button type="button" aria-label="Less time"
          onClick={() => update({ estimated_time_minutes: Math.max(min, Number(spec.estimated_time_minutes || min) - 1) })}>−</button>
        <input type="number" min={min} max={max} value={spec.estimated_time_minutes} aria-label="Estimated minutes"
          onChange={(e) => update({ estimated_time_minutes: e.target.value === '' ? '' : Number(e.target.value) })} />
        <span>min</span>
        <button type="button" aria-label="More time"
          onClick={() => update({ estimated_time_minutes: Math.min(max, Number(spec.estimated_time_minutes || min) + 1) })}>+</button>
      </div>
      {!errors.estimated_time_minutes && <div className="field-hint">{min}–{max} minutes</div>}
      </div>
    </Field>
  )

  // Section renderers, shown in the order given by `sections` (numbered in
  // that order too).
  const blocks = {
    setup: () => (
      <Section n={step()} title="Capture setup" hint="Who performs the task and how it's recorded.">
        <Field label="Agent / hardware" required error={errors.agent_type_id}>
          <div className="ts-agents" role="radiogroup" aria-label="Agent">
            {options.agents.map((a) => {
              const on = spec.agent_type_id === a.item_id
              return (
                <button key={a.item_id} type="button" role="radio" aria-checked={on}
                  className={`ts-agent${on ? ' on' : ''}`} onClick={() => update({ agent_type_id: a.item_id })}>
                  <AgentIcon code={a.code} />
                  <span>{a.name}</span>
                </button>
              )
            })}
          </div>
        </Field>
        <Field label="Collection types" required error={errors.collection_type_ids}
          hint={spec.agent_type_id ? undefined : 'Pick an agent first.'}>
          <MultiChips items={options.collections} values={spec.collection_type_ids} label="Collection types"
            onChange={(ids) => update({ collection_type_ids: ids })} />
        </Field>
        {/* locked: exactly the skills the chosen collection type x agent rules
            need (Task Taxonomy > Supported capture setups) - not hand-picked here.
            Older tasks keep any extra skill they were saved with, shown locked too. */}
        <Field label="Required operator skills" error={errors.additional_skill_ids}>
          {(() => {
            const derived = options.derivedSkills
            const kept = options.skills.filter((x) => spec.additional_skill_ids.includes(x.item_id)
              && !derived.some((d) => d.item_id === x.item_id))
            const all = [...derived, ...kept]
            const agent = options.agents.find((x) => x.item_id === spec.agent_type_id)
            const cols = options.collections.filter((c) => spec.collection_type_ids.includes(c.item_id)).map((c) => c.name)
            const lock = (
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3"
                strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" />
              </svg>
            )
            if (!agent || !cols.length) {
              return <div className="ts-skills empty">{lock}<span>Filled in from the agent and collection types you pick.</span></div>
            }
            return (
              <div className="ts-skills">
                <div className="ts-skills-head">
                  <span className="ts-skills-lock">{lock} Set by capture setup</span>
                </div>
                {all.length ? (
                  <div className="ts-skills-list">
                    {all.map((x) => (
                      <span key={x.item_id} className="ts-skill">
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <circle cx="12" cy="9" r="5" /><path d="M8.5 13.2 7 21l5-3 5 3-1.5-7.8" />
                        </svg>
                        {x.name}
                      </span>
                    ))}
                  </div>
                ) : <span className="ts-skills-none">No special skills needed for this setup.</span>}
              </div>
            )
          })()}
        </Field>
      </Section>
  ),

    where: () => (
      <Section n={step()} title="Location" hint={isLocked('domain') ? 'Room and the objects involved - the domain stays the original\'s.' : 'Domain, room, the objects involved and what the task trains.'}>
        {!isLocked('domain') && <Field label="Domain" required error={errors.domain_id}>
          <div className="ts-domains" role="radiogroup" aria-label="Domain">
            {options.domains.map((d) => {
              const on = spec.domain_id === d.item_id
              return (
                <button key={d.item_id} type="button" role="radio" aria-checked={on}
                  className={`ts-domain${on ? ' on' : ''}`} onClick={() => update({ domain_id: d.item_id })}>
                  <span className="ts-domain-name">{d.name}</span>
                  <span className="ts-domain-prefix">{d.meta?.key_prefix}</span>
                </button>
              )
            })}
          </div>
        </Field>}
        {spec.domain_id ? (
          <>
            <Field label="Room / sub-environment" required error={errors.room_id}>
              <SingleChips items={options.rooms} value={spec.room_id} label="Room"
                onChange={(id) => update({ room_id: id })} />
            </Field>
            <Field label="Interaction objects" optional error={errors.object_ids}>
              <MultiChips items={options.objects} values={spec.object_ids} label="Objects"
                emptyText={spec.room_id ? 'No objects are mapped to this room yet.' : 'Pick a room to see its objects.'}
                onChange={(ids) => update({ object_ids: ids })} />
            </Field>
            {!isLocked('focus') && (
            <Field label="Operational focus" required error={errors.operational_focus_id}
              hint={options.suggestedFocus.size ? 'Dotted ones are suggested by the objects you picked.' : undefined}>
              <SingleChips items={options.focus} value={spec.operational_focus_id} label="Operational focus"
                suggested={options.suggestedFocus} onChange={(id) => update({ operational_focus_id: id })} />
            </Field>
            )}
          </>
        ) : (
          <p className="subtle text-sm" style={{ margin: 0 }}>Pick a domain to choose the room, objects and focus.</p>
        )}
      </Section>
  ),

    params: () => (
      <Section n={step()} title="Operator & conditions" hint="Only the parameters that apply to this agent and collection are shown.">
        {!spec.agent_type_id ? (
          <p className="subtle text-sm" style={{ margin: 0 }}>Pick an agent first.</p>
        ) : options.parameterKinds.length === 0 ? (
          <p className="subtle text-sm" style={{ margin: 0 }}>No parameters apply to this setup.</p>
        ) : groups.map(([group, title, hint]) => {
          const kinds = options.parameterKinds.filter((k) => tx.kind(k)?.group === group)
          if (!kinds.length) return null
          return (
            <div key={group} className="ts-param-group">
              <div className="ts-param-title">{title}<span>{hint}</span></div>
              {kinds.map((kind) => (
                <Field key={kind} label={tx.kind(kind).label} error={errors[`parameters.${kind}`]}>
                  <SingleChips items={tx.items(kind)} value={spec.parameters[kind] ?? null} allowAny
                    label={tx.kind(kind).label} onChange={(id) => setParameter(kind, id)} />
                </Field>
              ))}
            </div>
          )
        })}
      </Section>
  ),

    // replicating: only what may differ on this copy
    copy: () => (
      <Section n={step()} title="This copy" hint="Optional note for this copy, and its time if the variation changes it.">
        <Textarea label={descriptionLabel || 'Description for this copy'} optional rows={3} maxLength={10000} value={spec.description}
          placeholder="Leave empty to keep the original's description."
          onChange={(e) => update({ description: e.target.value })} error={errors.description} />
        <div className="ts-detail-grid">{timeField()}</div>
      </Section>
  ),

    details: () => (
      <Section n={step()} title="Task details" hint="What the recorder reads before starting.">
        <Input label="Title" required maxLength={500} value={spec.title}
          placeholder="e.g. Chop vegetables with a chef's knife"
          onChange={(e) => update({ title: e.target.value })} error={errors.title} />
        <Textarea label={descriptionLabel || 'Description'} required rows={4} maxLength={10000} value={spec.description}
          placeholder="Exactly what the performer should do, step by step."
          onChange={(e) => update({ description: e.target.value })} error={errors.description} />
        <div className="ts-detail-grid">
          <Select label="Category" required value={spec.category_id} error={errors.category_id}
            onChange={(e) => update({ category_id: e.target.value })}
            options={categories.filter((c) => c.is_active || String(c.task_category_id) === String(spec.category_id))
              .map((c) => ({ value: c.task_category_id, label: titleCase(c.name) }))} />
          <Field label="Priority">
            <div className="ts-segment" role="radiogroup" aria-label="Priority">
              {PRIORITIES.map((p) => (
                <button key={p} type="button" role="radio" aria-checked={spec.priority === p}
                  className={spec.priority === p ? `on p-${p}` : ''} onClick={() => update({ priority: p })}>{p}</button>
              ))}
            </div>
          </Field>
          {timeField()}
        </div>
      </Section>
  ),
  }

  return (
    <div className="ts-editor">
      {notes.length > 0 && (
        <div className="alert warning text-sm ts-notes" role="status">{notes.join(' ')}</div>
      )}

      {sections.map((key) => <React.Fragment key={key}>{blocks[key]?.()}</React.Fragment>)}
    </div>
  )
}

export default TaskSpecEditor
