import React, { useId } from 'react'

const Textarea = React.forwardRef(function Textarea(
  { label, hint, error, required, optional, id, className = '', ...rest },
  ref,
) {
  const autoId = useId()
  const ta = id || autoId
  return (
    <div className={`field ${className}`}>
      {label && (
        <label htmlFor={ta} className="field-label">
          {label}
          {required && <span className="required" aria-hidden="true">*</span>}
          {optional && <span className="field-optional">optional</span>}
        </label>
      )}
      <textarea
        ref={ref}
        id={ta}
        className="textarea"
        aria-invalid={!!error || undefined}
        {...rest}
      />
      {hint && !error && <span className="field-hint">{hint}</span>}
      {error && <span className="field-error" role="alert">{error}</span>}
    </div>
  )
})

export default Textarea
