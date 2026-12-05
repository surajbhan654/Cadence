import React from 'react'

/**
 * Search input with leading icon. Uncontrolled by default; pass `value`/`onChange`
 * for controlled usage. `style` sizes the box (e.g. its flex in a filters row).
 */
const SearchInput = ({ placeholder = 'Search…', value, onChange, className = '', style, ...rest }) => (
  <div className={`input-affix search-input ${className}`} style={style}>
    <span aria-hidden="true" style={{ color: 'var(--color-text-subtle)' }}>🔎</span>
    <input
      type="search"
      className="input"
      placeholder={placeholder}
      value={value}
      onChange={onChange}
      {...rest}
    />
  </div>
)

export default SearchInput
