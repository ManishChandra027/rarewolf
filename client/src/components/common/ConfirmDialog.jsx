import { createPortal } from "react-dom";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { CircleHelp, TriangleAlert } from "lucide-react";
import Button from "./Button";

export default function ConfirmDialog({ open, ...props }) {
  return open ? createPortal(<Confirmation {...props} />, document.body) : null;
}

function Confirmation({
  title = "Confirm action",
  message = "Do you want to continue?",
  confirmText = "Confirm",
  cancelText = "Cancel",
  onConfirm,
  onClose,
  loading = false,
  variant = "default",
}) {
  const dialog = useRef(null);
  const cancel = useRef(null);
  const locked = useRef(false);
  const titleId = useId();
  const messageId = useId();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const busy = loading || submitting;
  const danger = variant === "danger";
  const Icon = danger ? TriangleAlert : CircleHelp;

  useLayoutEffect(() => {
    const element = dialog.current;
    element.showModal();
    // Native close restores focus to the previously focused control.
    return () => element.close();
  }, []);

  useLayoutEffect(() => {
    if (!busy) cancel.current.focus();
    else dialog.current.focus();
  }, [busy]);

  const dismiss = () => {
    if (!busy && !locked.current) onClose();
  };

  // Resolve to close. Reject to display an inline error and allow retry.
  const confirm = async () => {
    if (busy || locked.current) return;
    locked.current = true;
    setSubmitting(true);
    setError("");
    try {
      await onConfirm();
    } catch (failure) {
      locked.current = false;
      setSubmitting(false);
      setError(failure?.message || "Something went wrong. Please try again.");
      return;
    }
    onClose();
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      aria-describedby={messageId}
      aria-busy={busy}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) dismiss();
      }}
      onKeyDown={(event) => {
        if (event.repeat && ["Enter", " "].includes(event.key)) event.preventDefault();
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto overscroll-contain rounded-2xl border border-line bg-surface p-0 text-ink shadow-2xl backdrop:bg-black/50"
    >
      <div className="p-5 sm:p-6">
        <div className="flex items-center gap-3">
          <span className={`grid size-10 shrink-0 place-items-center rounded-full ${danger ? "bg-danger/10 text-danger" : "bg-soft text-ink"}`}>
            <Icon size={21} aria-hidden="true" />
          </span>
          <h2 id={titleId} className="text-lg font-bold tracking-tight">{title}</h2>
        </div>
        <p id={messageId} className="mt-3 wrap-anywhere text-sm leading-6 text-ink-secondary">{message}</p>
        {error && <p role="alert" className="mt-3 wrap-anywhere rounded-lg bg-danger/10 p-3 text-sm text-danger">{error}</p>}
        <div className="mt-5 flex flex-col gap-2 border-t border-line pt-4 sm:flex-row sm:justify-end">
          <Button ref={cancel} variant="secondary" disabled={busy} onClick={dismiss}>
            {cancelText}
          </Button>
          <Button variant={danger ? "danger" : "primary"} loading={busy} onClick={confirm}>
            {confirmText}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
