import React, { useState } from 'react'
import Input from './Input'
import { IconEye, IconEyeOff } from './Icons'

/**
 * Password Input with a show/hide toggle - a thin wrapper around Input so
 * every password field in the app gets the same eye-icon behavior.
 */
const PasswordInput = React.forwardRef(function PasswordInput(props, ref) {
  const [visible, setVisible] = useState(false)

  return (
    <Input
      ref={ref}
      type={visible ? 'text' : 'password'}
      rightIcon={
        <button
          type="button"
          className="input-icon-btn"
          tabIndex={-1}
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? 'Hide password' : 'Show password'}
          title={visible ? 'Hide password' : 'Show password'}
        >
          {visible ? <IconEyeOff width={17} height={17} /> : <IconEye width={17} height={17} />}
        </button>
      }
      {...props}
    />
  )
})

export default PasswordInput
