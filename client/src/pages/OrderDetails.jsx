import ConfirmDialog from "../components/common/ConfirmDialog";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { CheckCircle2, Download, MapPin, PackageCheck } from "lucide-react";
import { toast } from "sonner";
import { useDispatch, useSelector } from "react-redux";
import { setCart } from "../features/cart/cartSlice";

import Button from "../components/common/Button";
import Loader from "../components/common/Loader";
import OrderTimeline from "../components/common/OrderTimeline";
import {
  selectIsAuthenticated,
  selectUser,
} from "../features/auth/authSelector";
import {
  cancelOrder,
  createRazorpayPayment,
  downloadReceipt,
  getOrder,
  reorder,
  verifyRazorpayPayment,
} from "../services/orderService";
import { openRazorpayCheckout } from "../lib/razorpay";

function BuyAgain({ orderId }) {
  const dispatch = useDispatch();
  const submitting = useRef(false);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");

  const handleReorder = async () => {
    if (submitting.current || result?.added) return;
    submitting.current = true;
    setLoading(true);
    setResult(null);
    setError("");
    try {
      const { data } = await reorder(orderId);
      if (data.added) dispatch(setCart(data.cart));
      setResult(data);
    } catch (requestError) {
      setError(requestError.message || "Could not update your cart.");
    } finally {
      setLoading(false);
      submitting.current = false;
    }
  };

  return (
    <section aria-label="Buy again" className="mt-6 rounded-xl bg-soft p-4">
      <div className="flex flex-wrap items-center gap-3">
        {!result?.added && (
          <Button size="sm" loading={loading} onClick={handleReorder}>
            Buy Again
          </Button>
        )}
        {(result?.added || error) && (
          <Link
            to="/cart"
            className="inline-flex h-9 items-center rounded-lg bg-rarewolf-primary px-3 text-sm font-semibold text-white hover:bg-rarewolf-primary-hover"
          >
            View Cart
          </Link>
        )}
        <p className="text-sm text-ink-secondary">
          Prices and availability may have changed. Review your cart before
          checkout.
        </p>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      )}
      {result && (
        <div role="status" className="mt-3 text-sm">
          <p
            className={
              result.added
                ? "font-semibold text-success"
                : "font-semibold text-danger"
            }
          >
            {result.added
              ? `Added ${result.added} ${result.added === 1 ? "product" : "products"} to your cart.`
              : "No products added. Your cart is unchanged."}
          </p>
          {result.skipped.length > 0 && (
            <>
              <p className="mt-2 font-medium">Couldn’t add</p>
              <ul className="list-disc space-y-1 pl-5 text-ink-secondary">
                {result.skipped.map(({ name, quantity, reason }, index) => (
                  <li key={index}>
                    {name} × {quantity} — {reason}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </section>
  );
}

const OrderDetails = ({ confirmation = false }) => {
  const { orderId } = useParams();
  return <OrderView key={orderId} orderId={orderId} confirmation={confirmation} />;
};

const OrderView = ({ orderId, confirmation }) => {
  const location = useLocation();
  const isAuthenticated = useSelector(selectIsAuthenticated);
  const user = useSelector(selectUser);
  const [orderResult, setOrderResult] = useState(() => ({
    orderId: location.state?.order?._id || null,
    order: location.state?.order || null,
    error: "",
  }));
  const [cancelling, setCancelling] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [retryingPayment, setRetryingPayment] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const busy = cancelling || retryingPayment;

  useEffect(() => {
    if (!isAuthenticated || busy || confirmCancel) return undefined;
    let isMounted = true;
    getOrder(orderId)
      .then((response) => {
        if (isMounted) {
          setOrderResult({
            orderId,
            order: response?.data?.order || null,
            error: "",
          });
        }
      })
      .catch((requestError) => {
        if (isMounted) {
          setOrderResult({
            orderId,
            order: null,
            error: requestError.message || "Order details could not be loaded.",
          });
        }
      });
    return () => {
      isMounted = false;
    };
  }, [isAuthenticated, orderId, retryKey, busy, confirmCancel]);

  const currentResult = orderResult.orderId === orderId ? orderResult : null;
  const order = currentResult?.order || null;
  const error = currentResult?.error || "";
  const loading = !currentResult;
  const awaitingPayment =
    order?.paymentMethod === "razorpay" &&
    order.status === "payment_pending" &&
    order.paymentStatus === "pending";
  const canCancel =
    awaitingPayment ||
    (order?.status === "placed" && order.paymentMethod === "cod");

  useEffect(() => {
    if (busy || (!awaitingPayment && order?.paymentStatus !== "refund_pending"))
      return;
    const timer = setInterval(() => {
      if (!document.hidden) setRetryKey((key) => key + 1);
    }, 30000);
    return () => clearInterval(timer);
  }, [awaitingPayment, busy, order?.paymentStatus]);

  const handleDownload = async () => {
    if (busy || downloading || !order.receiptFilename) return;
    setDownloading(true);
    try {
      await downloadReceipt(orderId, order.receiptFilename);
    } catch (error) {
      toast.error(
        error.response?.status === 409
          ? "This receipt is no longer available. Refresh your order."
          : "Could not download the receipt. Please try again.",
      );
    } finally {
      setDownloading(false);
    }
  };

  const handleCancel = async () => {
    if (busy || !canCancel) return;
    setCancelling(true);
    try {
      const response = await cancelOrder(orderId);
      setOrderResult({
        orderId,
        order: response?.data?.order || null,
        error: "",
      });
      toast.success("Your order has been cancelled.");
    } catch (requestError) {
      toast.error(requestError.message || "Unable to cancel this order.");
      throw requestError;
    } finally {
      setCancelling(false);
    }
  };

  const handleRetryPayment = async () => {
    if (busy || !awaitingPayment) return;
    setRetryingPayment(true);
    try {
      const response = await createRazorpayPayment(orderId);
      const payment = response?.data;
      if (payment?.alreadyPaid) {
        setOrderResult({ orderId, order: payment.order, error: "" });
        toast.success("Payment verified successfully.");
        return;
      }
      const completed = await openRazorpayCheckout({
        order: payment.order,
        payment,
        user,
        onSuccess: async (paymentDetails) => {
          const verification = await verifyRazorpayPayment(
            orderId,
            paymentDetails,
          );
          const paidOrder = verification?.data?.order;
          if (!paidOrder?._id)
            throw new Error("Payment confirmation could not be loaded.");
          setOrderResult({ orderId, order: paidOrder, error: "" });
        },
      });
      if (completed) {
        toast.success("Payment verified successfully.");
      } else {
        toast.info("Checkout closed. Check your order before trying again.");
      }
    } catch (requestError) {
      toast.error(requestError.message || "Unable to complete online payment.");
    } finally {
      setRetryingPayment(false);
    }
  };

  if (!isAuthenticated) {
    return (
      <section className="rounded-2xl border border-line bg-white p-8 text-center">
        <h1 className="font-bold text-ink">Sign in to view this order</h1>
        <Link
          to="/login"
          state={{ from: location.pathname }}
          className="mt-4 inline-block text-sm font-semibold text-rarewolf-primary"
        >
          Sign in
        </Link>
      </section>
    );
  }
  if (loading)
    return (
      <div className="flex min-h-64 items-center justify-center">
        <Loader label="Loading order" />
      </div>
    );
  if (error && !order) {
    return (
      <section
        role="alert"
        className="rounded-2xl border border-line bg-white p-8 text-center"
      >
        <p className="text-sm text-danger">{error}</p>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          className="mt-4"
          onClick={() => {
            setOrderResult({ orderId: null, order: null, error: "" });
            setRetryKey((current) => current + 1);
          }}
        >
          Try again
        </Button>
        <Link
          to="/orders"
          className="ml-3 text-sm font-semibold text-rarewolf-primary"
        >
          Order history
        </Link>
      </section>
    );
  }
  if (!order) return null;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <ConfirmDialog
        open={confirmCancel}
        title="Cancel order?"
        message={
          awaitingPayment
            ? "We’ll check Razorpay first. Once cancelled, this order cannot be paid."
            : "Reserved stock will be returned to the catalogue."
        }
        variant="danger"
        cancelText="Keep order"
        confirmText="Cancel order"
        loading={cancelling}
        onConfirm={handleCancel}
        onClose={() => setConfirmCancel(false)}
      />
      {confirmation && order.status === "payment_pending" && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-center sm:p-8">
          <p className="text-sm font-semibold uppercase tracking-wider text-amber-700">
            Payment pending
          </p>
          <h1 className="mt-1 text-2xl font-bold text-ink">
            Complete payment to confirm your order
          </h1>
          <p className="mt-2 text-sm text-ink-secondary">
            Your items are reserved. You can retry payment or cancel after we
            check the payment status with Razorpay.
          </p>
        </section>
      )}
      {confirmation &&
        order.status !== "cancelled" &&
        order.status !== "payment_pending" && (
          <section className="rounded-2xl border border-green-200 bg-green-50 p-6 text-center sm:p-8">
            <CheckCircle2 size={42} className="mx-auto text-success" />
            <p className="mt-3 text-sm font-semibold uppercase tracking-wider text-success">
              Order placed
            </p>
            <h1 className="mt-1 text-2xl font-bold text-ink">
              Thank you for your order!
            </h1>
            <p className="mt-2 text-sm text-ink-secondary">
              Order #{order._id.slice(-8).toUpperCase()} · Payment:{" "}
              {order.paymentMethod === "razorpay"
                ? "Razorpay"
                : "Cash on Delivery"}
            </p>
          </section>
        )}

      <section className="rounded-2xl border border-line bg-white p-5 shadow-card sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
          <div>
            <h1 className="text-xl font-bold text-ink">Order details</h1>
            <p className="mt-1 text-sm text-ink-muted">
              #{order._id.slice(-8).toUpperCase()} · Created {new Date(order.createdAt).toLocaleString("en-IN")}
            </p>
          </div>
          <span
            className={`rounded-full px-3 py-1 text-xs font-semibold capitalize ${order.status === "cancelled" ? "bg-red-50 text-danger" : order.status === "payment_pending" ? "bg-amber-50 text-amber-700" : "bg-green-50 text-success"}`}
          >
            {order.status.replace("_", " ")}
          </span>
        </div>

        <OrderTimeline order={order} />
        <ul className="divide-y divide-line border-t border-line">
          {order.items?.map((item, index) => (
            <li
              key={`${item.slug}-${index}`}
              className="flex items-center gap-3 py-4"
            >
              <img
                src={item.image || "/images/product-placeholder.svg"}
                alt=""
                className="h-16 w-16 rounded-lg bg-soft object-contain"
              />
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-ink">{item.name}</p>
                <p className="mt-1 text-xs text-ink-secondary">
                  Qty {item.quantity} × ₹
                  {Number(item.unitPrice).toLocaleString("en-IN")}
                </p>
              </div>
              <p className="shrink-0 text-sm font-semibold text-ink">
                ₹{Number(item.lineTotal).toLocaleString("en-IN")}
              </p>
            </li>
          ))}
        </ul>

        <div className="grid gap-5 border-t border-line pt-5 sm:grid-cols-2">
          <div>
            <h2 className="flex items-center gap-2 font-semibold text-ink">
              <MapPin size={16} /> Delivery address
            </h2>
            <address className="mt-2 text-sm not-italic leading-6 text-ink-secondary">
              {order.deliveryAddress.fullName}
              <br />
              {order.deliveryAddress.addressLine1}
              <br />
              {order.deliveryAddress.city}, {order.deliveryAddress.state}{" "}
              {order.deliveryAddress.pinCode}
              <br />
              {order.deliveryAddress.phone}
              <br />
              {order.deliveryAddress.country}
            </address>
          </div>
          <div>
            <h2 className="flex items-center gap-2 font-semibold text-ink">
              <PackageCheck size={16} /> Payment and total
            </h2>
            <p className="mt-2 text-sm text-ink-secondary">
              {order.paymentMethod === "razorpay"
                ? "Razorpay"
                : "Cash on Delivery"}{" "}
              · Payment {order.paymentStatus.replace("_", " ")}
            </p>
            <p className="mt-2 text-lg font-bold text-ink">
              ₹{Number(order.totalAmount).toLocaleString("en-IN")}
            </p>
          </div>
        </div>

        {["delivered", "cancelled"].includes(order.status) && (
          <BuyAgain key={orderId} orderId={orderId} />
        )}

        <div className="mt-6 flex flex-wrap gap-3 border-t border-line pt-5">
          <Link
            to="/orders"
            className="inline-flex h-10 items-center rounded-lg border border-line px-4 text-sm font-semibold text-ink hover:bg-soft"
          >
            All orders
          </Link>
          {order.receiptFilename && (
            <Button
              variant="secondary"
              loading={downloading}
              disabled={busy}
              onClick={handleDownload}
              className="max-sm:w-full"
            >
              {!downloading && <Download size={16} />}
              {downloading ? "Downloading…" : "Download Receipt"}
            </Button>
          )}
          {awaitingPayment && order.paymentDeadlinePassed && (
            <p role="status" className="w-full text-sm text-ink-secondary">
              The payment window has closed. We’re checking the final status
              with Razorpay.
            </p>
          )}
          {awaitingPayment && !order.paymentDeadlinePassed && (
            <Button
              type="button"
              size="sm"
              loading={retryingPayment}
              disabled={busy}
              onClick={handleRetryPayment}
            >
              Retry Payment
            </Button>
          )}
          {canCancel && (
            <Button
              type="button"
              variant="danger"
              size="sm"
              loading={cancelling}
              disabled={busy}
              onClick={() => setConfirmCancel(true)}
            >
              Cancel Order
            </Button>
          )}
          <Link
            to="/products"
            className="inline-flex h-10 items-center rounded-lg px-3 text-sm font-semibold text-rarewolf-primary hover:underline"
          >
            Continue shopping
          </Link>
        </div>
      </section>
    </div>
  );
};

export default OrderDetails;
