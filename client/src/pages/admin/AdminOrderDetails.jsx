import ConfirmDialog from "../../components/common/ConfirmDialog";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, PackageCheck } from "lucide-react";
import { toast } from "sonner";
import OrderTimeline from "../../components/common/OrderTimeline";
import Button from "../../components/common/Button";
import Loader from "../../components/common/Loader";
import { getAdminOrder, updateAdminOrderStatus } from "../../services/adminService";

const currency = (amount) => `₹${Number(amount || 0).toLocaleString("en-IN")}`;

function StatusControl({ order, onChange, saving }) {
  const [cancelMode, setCancelMode] = useState(false);
  const [reason, setReason] = useState("");
  const next = { placed: "processing", processing: "shipped", shipped: "delivered" }[order.status];
  const canAdvance = next && (order.paymentMethod === "cod" || order.paymentStatus === "paid");
  const canCancel = order.status === "placed" &&
    (order.paymentMethod === "cod" || order.paymentStatus !== "paid");
  const target = canAdvance && !cancelMode ? next : "cancelled";

  if (!canAdvance && !canCancel) {
    return (
      <p className="border-t border-line py-4 text-sm text-ink-secondary">
        {["delivered", "cancelled"].includes(order.status)
          ? "This order is closed. No further status changes are available."
          : "Online payment must be confirmed before fulfillment."}
      </p>
    );
  }

  return (
    <form
      className="flex flex-wrap items-end gap-3 border-t border-line py-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!saving) onChange(target, target === "cancelled" ? reason.trim() || undefined : undefined);
      }}
    >
      <div className="min-w-0 flex-auto self-center">
        <p className="text-sm text-ink-secondary">Next action</p>
        <p className="mt-1 font-semibold text-ink">
          {target === "cancelled" ? "Cancel order" : `Mark as ${next}`}
        </p>
      </div>
      {target === "cancelled" && (
        <label className="w-full min-w-0 text-sm font-medium lg:w-auto lg:flex-1">
          Reason visible to customer (optional)
          <input
            className="mt-1 block h-11 w-full rounded-lg border border-line px-3"
            value={reason}
            maxLength={200}
            disabled={saving}
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
      )}
      {canAdvance && canCancel && (
        <Button type="button" variant="secondary" disabled={saving} onClick={() => setCancelMode(!cancelMode)}>
          {cancelMode ? "Back" : "Cancel order"}
        </Button>
      )}
      <Button type="submit" loading={saving} variant={target === "cancelled" ? "danger" : "primary"}>
        Update Status
      </Button>
    </form>
  );
}

const AdminOrderDetails = () => {
  const { orderId } = useParams();
  return <AdminOrderView key={orderId} orderId={orderId} />;
};

const AdminOrderView = ({ orderId }) => {
  const [order, setOrder] = useState(null);
  const [loading, setLoading] = useState(true);
  const [pendingStatus, setPendingStatus] = useState("");
  const [proposal, setProposal] = useState(null);
  const [error, setError] = useState("");
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    let active = true;
    Promise.resolve()
      .then(() => {
        if (active) setLoading(true);
        return getAdminOrder(orderId);
      })
      .then((response) => {
        if (active) {
          setOrder(response.data.order);
          setError("");
        }
      })
      .catch((requestError) => {
        if (active) setError(requestError.message || "Order could not be loaded.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [orderId, retryKey]);

  const changeStatus = async (status, reason) => {
    if (pendingStatus) return;
    setPendingStatus(status);
    try {
      const { data } = await updateAdminOrderStatus(orderId, status, reason);
      // The PATCH response contains the user ID. Keep the populated customer from GET.
      setOrder({ ...data.order, user: order.user });
      setProposal(null);
      toast.success(status === "cancelled" ? "Order cancelled and stock restored." : `Order marked ${status}.`);
    } catch (requestError) {
      toast.error(requestError.message || "Order status could not be updated.");
      setProposal((current) => ({ ...current, failed: true }));
      throw requestError;
    } finally {
      setPendingStatus("");
    }
  };

  if (loading) return <div className="flex min-h-64 items-center justify-center"><Loader label="Loading order" /></div>;
  if (error || !order) return <section className="space-y-4"><Link to="/admin/orders" className="inline-flex items-center gap-2 text-sm font-semibold text-rarewolf-primary"><ArrowLeft size={16} />Back to orders</Link><div role="alert" className="rounded-xl border border-danger/30 bg-white p-5 text-sm text-danger">{error || "Order not found."} <Button size="sm" variant="secondary" className="ml-3" onClick={() => { setLoading(true); setRetryKey((key) => key + 1); }}>Retry</Button></div></section>;

  const address = order.deliveryAddress || {};
  const cancelling = proposal?.status === "cancelled";

  return (
    <section className="space-y-5">
      <ConfirmDialog
        open={Boolean(proposal)}
        title={cancelling ? "Cancel order?" : "Update order status?"}
        message={cancelling
          ? "Cancel this order and return reserved stock? This cannot be undone."
          : proposal?.status === "delivered" && order.paymentMethod === "cod"
            ? "Confirm that cash has been collected. This will mark the order as delivered and paid."
            : `Mark this order as ${proposal?.status}? You cannot move it back to ${order.status}.`}
        variant={cancelling ? "danger" : "default"}
        confirmText={cancelling ? "Cancel order" : "Update status"}
        cancelText={cancelling ? "Keep order" : "Cancel"}
        loading={Boolean(pendingStatus)}
        onConfirm={() => changeStatus(proposal.status, proposal.reason)}
        onClose={() => {
          if (proposal?.failed) setRetryKey((key) => key + 1);
          setProposal(null);
        }}
      />
      <Link to="/admin/orders" className="inline-flex items-center gap-2 text-sm font-semibold text-rarewolf-primary hover:underline"><ArrowLeft size={16} />Back to orders</Link>
      <header>
        <p className="text-sm font-semibold uppercase tracking-[0.16em] text-rarewolf-primary">Order operations</p>
        <h1 className="mt-1 text-2xl font-bold text-ink sm:text-3xl">Order #{order._id.slice(-8).toUpperCase()}</h1>
        <p className="mt-1 text-sm text-ink-secondary">Created {new Date(order.createdAt).toLocaleString("en-IN")}</p>
      </header>
      <div className="rounded-xl border border-line bg-white px-5 shadow-card">
        <OrderTimeline order={order} />
        <StatusControl key={order._id + order.status} order={order} onChange={(status, reason) => setProposal({ status, reason })} saving={Boolean(pendingStatus)} />
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-5">
          <section className="overflow-hidden rounded-xl border border-line bg-white shadow-card"><div className="flex items-center gap-2 border-b border-line px-5 py-4"><PackageCheck size={18} className="text-rarewolf-primary" /><h2 className="font-bold text-ink">Items</h2></div><div className="divide-y divide-line">{order.items?.map((item, index) => <div key={`${item.slug}-${index}`} className="flex items-center gap-4 p-4"><img src={item.image || "/images/product-placeholder.svg"} alt="" className="h-16 w-16 rounded-lg bg-soft object-contain" /><div className="min-w-0 flex-1"><p className="font-semibold text-ink">{item.name}</p><p className="text-sm text-ink-secondary">{currency(item.unitPrice)} × {item.quantity}</p></div><p className="font-semibold text-ink">{currency(item.lineTotal)}</p></div>)}</div><div className="space-y-2 border-t border-line bg-soft/50 px-5 py-4 text-sm"><div className="flex justify-between text-ink-secondary"><span>Subtotal</span><span>{currency(order.subtotal)}</span></div><div className="flex justify-between text-ink-secondary"><span>Shipping</span><span>{currency(order.shippingAmount)}</span></div><div className="flex justify-between border-t border-line pt-2 text-base font-bold text-ink"><span>Total</span><span>{currency(order.totalAmount)}</span></div></div></section>
          <section className="rounded-xl border border-line bg-white p-5 shadow-card"><h2 className="font-bold text-ink">Delivery address snapshot</h2><p className="mt-3 font-semibold text-ink">{address.fullName}</p><p className="mt-1 text-sm leading-6 text-ink-secondary">{address.addressLine1}<br />{[address.city, address.state, address.pinCode].filter(Boolean).join(", ")}<br />{address.country}</p><p className="mt-2 text-sm text-ink-secondary">{address.phone}</p></section>
        </div>

        <aside className="space-y-5"><section className="rounded-xl border border-line bg-white p-5 shadow-card"><h2 className="font-bold text-ink">Customer</h2><p className="mt-3 font-medium text-ink">{order.user?.fullName || "Customer"}</p><p className="mt-1 break-all text-sm text-ink-secondary">{order.user?.email || "—"}</p></section><section className="rounded-xl border border-line bg-white p-5 shadow-card"><h2 className="font-bold text-ink">Status and payment</h2><dl className="mt-3 space-y-3 text-sm"><div className="flex justify-between gap-3"><dt className="text-ink-secondary">Order status</dt><dd className="font-semibold capitalize text-ink">{order.status.replace("_", " ")}</dd></div><div className="flex justify-between gap-3"><dt className="text-ink-secondary">Payment method</dt><dd className="font-semibold uppercase text-ink">{order.paymentMethod}</dd></div><div className="flex justify-between gap-3"><dt className="text-ink-secondary">Payment status</dt><dd className="font-semibold capitalize text-ink">{order.paymentStatus.replace("_", " ")}</dd></div></dl><p className="mt-4 border-t border-line pt-3 text-xs leading-5 text-ink-muted">Online payments are verified by the server before an order is marked paid. Pending Razorpay orders expire automatically after 30 minutes; COD remains pending until collected.</p></section></aside>
      </div>
    </section>
  );
};

export default AdminOrderDetails;
