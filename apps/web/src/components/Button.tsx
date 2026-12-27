import type { ComponentProps } from 'react';

type ButtonProps = Omit<ComponentProps<'button'>, 'className'> & {
  /** One primary button per screen: what the page is for. */
  readonly variant?: 'primary' | 'secondary';
};

/** `type` defaults to `button`, so that only a button that says so submits a form. */
export function Button({ variant = 'primary', type = 'button', ...props }: ButtonProps) {
  return <button {...props} type={type} className={`button button--${variant}`} />;
}
