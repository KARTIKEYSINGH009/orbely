"use client";

import { useFormStatus } from "react-dom";

// Submit button that disables itself while its server action is
// running. Plain server-action forms re-submit on a double click:
// the Workspaces page showed a false "name is required" error when
// Create workspace was clicked twice, because the second submit ran
// after the first one had already created the workspace and cleared
// the form. Disabling while pending stops the double submit at the
// button; the server action itself is unchanged.
export default function SubmitButton({
  children,
  pendingLabel,
  className,
}: {
  children: React.ReactNode;
  pendingLabel?: string;
  className: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      aria-disabled={pending}
      className={`${className}${pending ? " cursor-wait opacity-60" : ""}`}
    >
      {pending && pendingLabel ? pendingLabel : children}
    </button>
  );
}
