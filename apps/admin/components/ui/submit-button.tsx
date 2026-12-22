"use client";

import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { type ButtonSize, type ButtonVariant, buttonClasses } from "@/components/ui/button";

type SubmitButtonProps = {
  children: ReactNode;
  /** Label while the parent form's server action runs. */
  pendingLabel?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  name?: string;
  value?: string;
  disabled?: boolean;
  "aria-label"?: string;
};

/**
 * Submit button for an inline `<form action>` — disabled with a pending label
 * while the action runs, so a double click can't submit twice.
 */
export function SubmitButton({
  children,
  pendingLabel = "Saving…",
  variant = "primary",
  size = "md",
  className,
  name,
  value,
  disabled,
  "aria-label": ariaLabel,
}: SubmitButtonProps) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      name={name}
      value={value}
      aria-label={ariaLabel}
      aria-busy={pending || undefined}
      disabled={disabled || pending}
      className={buttonClasses(variant, className, size)}
    >
      {pending ? pendingLabel : children}
    </button>
  );
}
