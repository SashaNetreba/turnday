import type { ComponentProps } from 'react';

type FieldProps = Omit<ComponentProps<'input'>, 'className'> & { readonly label: string };

/** A labelled input. For a hint, give the hint's id as `aria-describedby`: two fields can share one. */
export function Field({ label, ...input }: FieldProps) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <input {...input} className="field-input" />
    </label>
  );
}
