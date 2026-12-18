const actionButton =
  "inline-flex min-h-6 items-center justify-center gap-1 rounded-md border px-2.5 py-0.5 text-[11px] leading-4 font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)] disabled:cursor-not-allowed disabled:opacity-50 [&>svg]:size-3";
export const primaryButton = `${actionButton} border-[var(--primary)] bg-[var(--primary)] text-white enabled:hover:bg-[var(--primary-strong)]`;
export const secondaryButton = `${actionButton} border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] enabled:hover:bg-[var(--muted)]`;
export const dangerButton = `${actionButton} border-red-600 bg-red-600 text-white enabled:hover:bg-red-700`;
export const dangerGhostButton = `${actionButton} border-red-300 bg-[var(--card)] text-red-600 enabled:hover:bg-red-50`;
