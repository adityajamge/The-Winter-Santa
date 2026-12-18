import type { ComponentPropsWithRef } from 'react';
import './button.css';

type ButtonProps = ComponentPropsWithRef<'button'> & {
  loading?: boolean;
  loadingLabel?: string;
};

/** Connect loading to the request owned by this button (including form submissions). */
export function Button({ className, children, loading = false, loadingLabel, disabled, type = 'button', 'aria-label': ariaLabel, ...props }: ButtonProps) {
  return (
    <button
      {...props}
      type={type}
      className={['site-button', className].filter(Boolean).join(' ')}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      aria-label={loading ? loadingLabel ?? ariaLabel : ariaLabel}
      data-loading={loading || undefined}
    >
      {children}
    </button>
  );
}

/** For navigation and external links styled like buttons. */
export function ButtonLink({ className, ...props }: ComponentPropsWithRef<'a'>) {
  return <a {...props} className={['site-button', className].filter(Boolean).join(' ')} />;
}
