import { useState } from "react";
import { Mail } from "lucide-react";
import { toast } from "sonner";

export default function OrderEmailSwitch({ enabled, locked = false, admin = false, onSave }) {
  const [saving, setSaving] = useState(false);
  const title = admin ? "Store-wide order emails" : "Order emails";
  const active = enabled && !locked;

  const toggle = async () => {
    if (locked || saving) return;
    setSaving(true);
    try {
      await onSave(!enabled);
      toast.success(`${title} turned ${enabled ? "off" : "on"}.`);
    } catch (error) {
      toast.error(error.message || "Unable to save email settings.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="flex items-center gap-4 rounded-xl border border-line bg-white p-5 shadow-card">
      <Mail size={21} aria-hidden="true" className="hidden shrink-0 text-rarewolf-primary sm:block" />
      <div className="min-w-0 flex-1">
        <h2 className="font-bold text-ink">{title}</h2>
        <p id="order-email-description" className="mt-1 text-sm text-ink-secondary">
          {locked
            ? "Disabled by ORDER_EMAILS_ENABLED on the server."
            : admin
              ? "Send confirmation, delivery and cancellation emails only to customers who allow them."
              : "Get emails when your order is confirmed, delivered or cancelled. Security emails stay on."}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-label={title}
        aria-describedby="order-email-description"
        aria-checked={active}
        aria-busy={saving}
        disabled={saving || locked}
        onClick={toggle}
        className="flex min-h-11 shrink-0 flex-col items-center gap-1 rounded-lg text-xs font-semibold text-ink-secondary disabled:opacity-60"
      >
        <span className={`flex h-6 w-11 items-center rounded-full p-1 ${active ? "justify-end bg-rarewolf-primary" : "bg-ink-muted"}`}>
          <span className="h-4 w-4 rounded-full bg-white" />
        </span>
        {saving ? "Saving…" : active ? "On" : "Off"}
      </button>
    </section>
  );
}
