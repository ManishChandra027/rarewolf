import { isIP } from "node:net";

const font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif";
const red = "#b5121b";
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const dates = new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium", timeZone: "Asia/Kolkata",
});
const headings = {
    placed: "Order confirmed",
    delivered: "Order delivered",
    cancelled: "Order cancelled",
};
const payments = {
    pending: "Payment pending", paid: "Paid", unpaid: "Unpaid",
    refund_pending: "Refund pending", refunded: "Refunded", refund_failed: "Refund failed",
};
const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);

function thumbnail(image, origin) {
    if (!image) return "";
    try {
        const url = new URL(image, origin);
        if (url.protocol !== "https:" || url.username || url.password || url.search ||
            !url.hostname.includes(".") || isIP(url.hostname) ||
            /\.(localhost|local|internal|test)$/.test(url.hostname)) return "";
        return url.href;
    } catch {
        return "";
    }
}

const table = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;font:14px/1.5 ${font};color:#202022">`;
const label = `style="margin:0 0 3px;font:bold 11px ${font};letter-spacing:1.5px;color:#68686d"`;
const divider = "border-top:1px solid #e7e4e2;padding:7px 0";

function layout(status, reference, content, link) {
    const cancelled = status === "cancelled";
    return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#f7f5f4">
${table}<tr><td align="center" style="padding:8px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"
 style="max-width:580px;background:#fff;border-radius:10px 10px 0 0;color:#19191c;font:14px/1.5 ${font};text-align:left">
<tr><td align="center" bgcolor="#171717" style="padding:14px 16px;border-radius:10px 10px 0 0;text-align:center;color:#fff">
<strong style="font-size:20px;line-height:25px;letter-spacing:-0.5px">Rare<span style="color:#ff424b">Wolf</span></strong>
<p style="margin:5px 0 0;font-size:12px;line-height:17px;color:#d4d4d4">Everything worth finding.</p>
</td></tr>
<tr><td align="center" style="padding:14px 5% 10px;text-align:center">
<div aria-hidden="true" style="margin:0 auto;width:38px;height:38px;border-radius:50%;font:600 21px/38px ${font};background:${cancelled ? "#fce8e9" : "#e5f5ec"};color:${cancelled ? red : "#078442"}">${cancelled ? "&times;" : "&#10003;"}</div>
<h1 style="margin:6px 0 2px;font:600 17px/23px ${font}">${headings[status]}${status === "placed" ? "!" : ""}</h1>
<p style="margin:0;font-size:12px;line-height:18px;color:#68686d">${escape(reference)}</p>
</td></tr>
<tr><td style="padding:0 5% 14px">
${content}
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:10px 0 0">
<tr><td bgcolor="${red}" style="border-radius:7px"><a href="${escape(link)}" style="display:inline-block;padding:11px 22px;font:bold 15px ${font};color:white;text-decoration:none">View Order</a></td></tr></table>
</td></tr><tr><td style="border-top:1px solid #ebe7e5;padding:9px 5%;color:#68686d;font-size:12px">
<strong>RareWolf</strong> &nbsp;·&nbsp; Order updates</td></tr></table>
</td></tr></table></body></html>`;
}

function breakdown(order, origin, lines) {
    const products = order.items.map((item) => {
        const src = thumbnail(item.image, origin);
        const info = `Qty ${item.quantity} × ${money.format(item.unitPrice)}`;
        const amount = money.format(item.lineTotal);
        lines.push(`${item.name} — ${info} = ${amount}`);
        return `<tr>${src ? `<td width="52" style="${divider}"><img src="${escape(src)}" width="42" height="42" alt="" style="border-radius:6px"></td>` : ""}
<td colspan="${src ? 1 : 2}" style="${divider};overflow-wrap:anywhere"><strong>${escape(item.name)}</strong><br>
<span style="color:#68686d;font-size:13px">${escape(info)}</span></td>
<td align="right" style="${divider};padding-left:8px;white-space:nowrap">${escape(amount)}</td></tr>`;
    }).join("");
    const discount = Math.round((order.subtotal + order.shippingAmount - order.totalAmount) * 100) / 100;
    const rows = [["Subtotal", order.subtotal]];
    if (discount > 0) rows.push(["Discount", -discount]);
    rows.push(["Delivery", order.shippingAmount], ["Order total", order.totalAmount]);
    const totals = rows.map(([name, value], index) => {
        lines.push(`${name}: ${money.format(value)}`);
        const style = index === rows.length - 1
            ? `padding:4px 0;font-weight:bold;font-size:18px;color:${red}`
            : "padding:1px 0";
        return `<tr><td style="${style}">${name}</td><td align="right" style="${style}">${money.format(value)}</td></tr>`;
    }).join("");
    return `${table}${products}</table><div style="${divider}">${table}${totals}</table></div>`;
}

export function orderEmail(order) {
    const { origin } = new URL(process.env.CLIENT_URL);
    const link = new URL(`/orders/${encodeURIComponent(order._id)}`, origin).href;
    const number = order._id.toString().slice(-8).toUpperCase();
    const reference = `ORDER #${number}  ·  ${dates.format(order.createdAt)}`;
    const heading = headings[order.status];
    if (!heading) throw new Error("Unsupported order email event");
    const address = order.deliveryAddress;
    const first = address.fullName.trim().split(/\s+/)[0];
    const message = {
        placed: "Thank you for shopping with RareWolf. We've received your order and will keep you updated on its progress.",
        delivered: "Your order has been delivered.",
        cancelled: "Your order has been cancelled.",
    }[order.status];
    const greeting = `Hi ${first},`;
    const lines = [heading, reference, "", greeting, message, ""];
    let content = `<p style="margin:0 0 6px">${escape(greeting)}</p><p style="margin:0 0 12px">${escape(message)}</p>`;
    if (order.status === "placed") content += breakdown(order, origin, lines);
    if (order.status === "cancelled") {
        const reason = order.statusHistory?.find((entry) => entry.status === "cancelled")?.reason;
        if (reason) {
            lines.push(`Reason: ${reason}`);
            content += `<p style="margin:0 0 10px"><strong>Reason</strong> · ${escape(reason)}</p>`;
        }
    }
    const method = order.paymentMethod === "cod" ? "Cash on Delivery" : "Razorpay";
    const payment = order.status === "cancelled" && order.paymentStatus === "pending"
        ? "No payment recorded" : payments[order.paymentStatus] || "Unconfirmed";
    lines.push("", `${method} · ${payment}`);
    content += `<div style="${divider}"><p ${label}>PAYMENT</p>${method} · ${payment}</div>`;
    if (order.status === "placed") {
        const delivery = [address.fullName, address.addressLine1, `${address.city}, ${address.state} ${address.pinCode}`, address.country];
        lines.push("", "Deliver to", ...delivery);
        content += `<div style="${divider}"><p ${label}>DELIVER TO</p>${delivery.map(escape).join(", ")}</div>`;
    }
    lines.push("", `View Order: ${link}`, "", "RareWolf");
    return {
        subject: `RareWolf · ${heading} · #${number}`,
        html: layout(order.status, reference, content, link),
        text: lines.join("\n"),
    };
}
