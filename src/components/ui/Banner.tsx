export function Banner({ message, onDismiss }: { message: string; onDismiss?: () => void }) {
  return (
    <div
      role="alert"
      className="card mt-3 flex items-start gap-3 border-danger/40 bg-danger/10 px-4 py-3 text-body text-danger"
    >
      <p className="flex-1">{message}</p>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="pressable -my-3 flex min-h-11 min-w-11 shrink-0 items-center justify-center px-2 py-3 underline"
        >
          dismiss
        </button>
      )}
    </div>
  );
}
