import React, { useId } from 'react'

/**
 * Form text input with label, hint, and error message slots.
 *
 *   <Input label="Email" required value={...} onChange={...} error={errors.email} />
 *
 * Accepts everything an <input> accepts plus:
 *   label, hint, error, required, optional, leftIcon, rightIcon
 */
const Input = React.forwardRef(function Input(
  {
    label,
    hint,
    error,
    required,
    optional,
    leftIcon,
    rightIcon,
    id,
    className = '',
    ...rest
  },
  ref,
) {
  const autoId = useId()
  const inputId = id || autoId
  const describedBy = []
  if (hint)  describedBy.push(`${inputId}-hint`)
  if (error) describedBy.push(`${inputId}-error`)

  const inputEl = (
    <input
      ref={ref}
      id={inputId}
      className="input"
      aria-invalid={!!error || undefined}
      aria-describedby={describedBy.join(' ') || undefined}
      {...rest}
    />
  )

  return (
    <div className={`field ${className}`}>
      {label && (
        <label htmlFor={inputId} className="field-label">
          {label}
          {required && <span className="required" aria-hidden="true">*</span>}
          {optional && <span className="field-optional">optional</span>}
        </label>
      )}
      {(leftIcon || rightIcon) ? (
        <div className={`input-affix${leftIcon ? ' has-left' : ''}`} aria-invalid={!!error || undefined}>
          {leftIcon}
          {inputEl}
          {rightIcon}
        </div>
      ) : inputEl}
      {hint && !error && <span id={`${inputId}-hint`} className="field-hint">{hint}</span>}
      {error && <span id={`${inputId}-error`} className="field-error" role="alert">{error}</span>}
    </div>
  )
})

export default Input
