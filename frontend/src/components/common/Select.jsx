import React, { useId } from 'react'

const Select = React.forwardRef(function Select(
  {
    label,
    hint,
    error,
    required,
    options = [],     // [{value, label, disabled?}]
    placeholder = 'Select…',
    id,
    children,
    className = '',
    ...rest
  },
  ref,
) {
  const autoId = useId()
  const selectId = id || autoId

  // A native <select> whose `value` doesn't match any <option> silently
  // falls back to displaying the FIRST option as if it were selected - e.g.
  // an imported CSV row with an invalid task_type would show "General" even
  // though nothing valid is actually selected, and re-picking "General"
  // fires no onChange since the browser already thinks it's chosen. Inject
  // a hidden option carrying the real (invalid) value so the select shows
  // blank instead of a misleading default, and any real pick registers.
  const hasMatch = children || options.some((o) => String(o.value) === String(rest.value))

  return (
    <div className={`field ${className}`}>
      {label && (
        <label htmlFor={selectId} className="field-label">
          {label}
          {required && <span className="required" aria-hidden="true">*</span>}
        </label>
      )}
      <select
        ref={ref}
        id={selectId}
        className="select"
        aria-invalid={!!error || undefined}
        {...rest}
      >
        {placeholder && <option value="">{placeholder}</option>}
        {!placeholder && !hasMatch && rest.value !== undefined && (
          <option value={rest.value} disabled hidden />
        )}
        {children ?? options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>
        ))}
      </select>
      {hint && !error && <span className="field-hint">{hint}</span>}
      {error && <span className="field-error" role="alert">{error}</span>}
    </div>
  )
})

export default Select
