import { Check, CircleX, Clock3, ClipboardCheck, Package, PackageCheck, Truck } from "lucide-react";

const stages = [
  { status: "placed", title: "Order placed", icon: ClipboardCheck },
  { status: "processing", title: "Processing", icon: Package },
  { status: "shipped", title: "Shipped", icon: Truck },
  { status: "delivered", title: "Delivered", icon: PackageCheck },
];

const dateFormat = new Intl.DateTimeFormat("en-IN", {
  day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
});

export default function OrderTimeline({ order }) {
  const events = new Map((order.statusHistory || []).map((entry) => [entry.status, entry]));
  const cancelled = order.status === "cancelled";
  const current = stages.findIndex((stage) => stage.status === order.status);
  const pending = order.status === "payment_pending" ||
    (!cancelled && order.paymentMethod === "razorpay" && order.paymentStatus !== "paid");
  const visible = cancelled
    ? [
        ...stages.filter((stage) => events.has(stage.status)),
        { status: "cancelled", title: "Order cancelled", icon: CircleX },
      ]
    : stages;
  const reason = events.get("cancelled")?.reason;

  return (
    <section aria-label="Order tracking" className="py-5">
      <h2 className="font-bold text-ink">Order tracking</h2>
      {pending ? (
        <p className="mt-3 flex items-center gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          <Clock3 size={18} className="shrink-0" aria-hidden="true" />
          Awaiting payment confirmation. Fulfillment hasn’t started.
        </p>
      ) : (
        <ol className="mt-4 md:flex">
          {visible.map(({ status, title, icon }, index) => {
            const active = status === order.status;
            const complete = cancelled ? !active : index < current;
            const timestamp = events.get(status)?.timestamp ||
              (status === "cancelled" ? order.cancelledAt : null);
            const Icon = complete ? Check : icon;
            const tone = complete ? "bg-success text-white"
              : !active ? "border border-line bg-soft text-ink-muted"
              : cancelled ? "bg-danger text-white ring-4 ring-red-50"
              : "bg-rarewolf-primary text-white ring-4 ring-rarewolf-primary-light";
            return (
              <li
                key={status}
                aria-current={active ? "step" : undefined}
                className="relative flex min-w-0 flex-1 gap-3 pb-5 last:pb-0 md:flex-col md:items-center md:gap-2 md:pb-0 md:text-center"
              >
                {index < visible.length - 1 && (
                  <span aria-hidden="true" className={`absolute left-4 top-8 h-[calc(100%-2rem)] w-0.5 md:left-1/2 md:top-4 md:h-0.5 md:w-full ${complete ? "bg-success" : "bg-line"}`} />
                )}
                <span className={`relative grid h-8 w-8 shrink-0 place-items-center rounded-full ${tone}`}>
                  <Icon size={17} aria-hidden="true" />
                </span>
                <div>
                  <p className={`text-sm font-semibold ${active ? "text-rarewolf-primary" : complete ? "text-success" : "text-ink-muted"}`}>
                    <span className="sr-only">{complete ? "Completed" : active ? "Current" : "Upcoming"} </span>
                    {title}
                  </p>
                  {timestamp ? (
                    <time className="mt-1 block text-xs text-ink-secondary" dateTime={timestamp}>
                      {dateFormat.format(new Date(timestamp))}
                    </time>
                  ) : (complete || active) && (
                    <p className="mt-1 text-xs text-ink-muted">Time not recorded</p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {cancelled && reason && (
        <p className="mt-4 wrap-anywhere rounded-lg bg-red-50 p-3 text-sm text-danger">
          <strong>Cancellation reason</strong> · {reason}
        </p>
      )}
    </section>
  );
}
