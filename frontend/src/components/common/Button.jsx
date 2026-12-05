import React from 'react'

/**
 * Polymorphic-ish Button.
 *  variant: 'primary' | 'secondary' | 'ghost' | 'danger' | 'link'
 *  size:    'sm' | 'md' | 'lg'
 *  loading: shows spinner + disables
 *  leftIcon / rightIcon: ReactNode (an emoji, svg, etc.)
 */
const Button = React.forwardRef(function Button(
  {
    children,
    variant = 'primary',
    size = 'md',
    loading = false,
    disabled = false,
    leftIcon,
    rightIcon,
    block = false,
    type = 'button',
    className = '',
    ...rest
  },
  ref,
) {
  const cls = [
    'btn',
    `btn-${variant}`,
    size === 'sm' && 'btn-sm',
    size === 'lg' && 'btn-lg',
    block && 'btn-block',
    className,
  ].filter(Boolean).join(' ')

  return (
    <button
      ref={ref}
      type={type}
      className={cls}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <span className="spinner" aria-hidden="true" /> : leftIcon}
      {children && <span>{children}</span>}
      {rightIcon}
    </button>
  )
})

export default Button
