import checkoutLogo from "../assets/rarewolf-checkout.png?inline";

let scriptPromise;

const loadRazorpay = () => {
  if (typeof window.Razorpay === "function") return Promise.resolve();
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    const fail = () => {
      script.remove();
      reject(new Error("Razorpay checkout could not be loaded."));
    };
    script.onload = () => {
      if (typeof window.Razorpay === "function") resolve();
      else fail();
    };
    script.onerror = fail;
    document.head.appendChild(script);
  }).catch((error) => {
    scriptPromise = null;
    throw error;
  });

  return scriptPromise;
};

const getThemeColor = (variable, fallback) =>
  getComputedStyle(document.documentElement)
    .getPropertyValue(variable)
    .trim() || fallback;

export const openRazorpayCheckout = async ({
  order,
  payment,
  user,
  onSuccess,
}) => {
  const { keyId, payment: gatewayOrder } = payment || {};
  if (
    !keyId ||
    !gatewayOrder?.id ||
    !gatewayOrder.currency ||
    !Number.isSafeInteger(gatewayOrder.amount) ||
    gatewayOrder.amount <= 0
  ) {
    throw new Error(
      "Razorpay payment details could not be loaded. Please try again from your order.",
    );
  }
  await loadRazorpay();

  return new Promise((resolve, reject) => {
    let settled = false;
    let verifying = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      callback(value);
    };
    const checkout = new window.Razorpay({
      key: keyId,
      amount: gatewayOrder.amount,
      currency: gatewayOrder.currency,
      order_id: gatewayOrder.id,
      name: "RareWolf",
      description: "Secure Order Payment",
      image: checkoutLogo,
      prefill: {
        name: order.deliveryAddress?.fullName || "",
        contact: order.deliveryAddress?.phone || "",
        email: user?.email || "",
      },
      theme: {
        color: getThemeColor("--color-rarewolf-primary", "#b5121b"),
        backdrop_color: getThemeColor("--color-footer", "#1c1f1f"),
      },
      config: {
        display: {
          language: "en",
          blocks: {
            upi: {
              name: "Pay using UPI",
              instruments: [{ method: "upi" }],
            },
          },
          sequence: ["block.upi"],
          preferences: { show_default_blocks: true },
        },
      },
      // Route retries through the server's payment and deadline checks.
      retry: { enabled: false },
      timeout: 600,
      handler: async (response) => {
        if (settled || verifying) return;
        verifying = true;
        try {
          await onSuccess(response);
          finish(resolve, true);
        } catch (error) {
          finish(reject, error);
        }
      },
      modal: {
        backdropclose: false,
        escape: true,
        handleback: true,
        confirm_close: true,
        animation: true,
        ondismiss: () => {
          if (!verifying) finish(resolve, false);
        },
      },
    });

    checkout.open();
  });
};
