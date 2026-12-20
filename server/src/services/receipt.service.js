import { buffer } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import PDFDocument from "pdfkit";
import ApiError from "../utils/ApiError.js";

const logo = fileURLToPath(new URL("../assets/rarewolf.png", import.meta.url));
const font = (name) => fileURLToPath(import.meta.resolve(`dejavu-fonts-ttf/ttf/${name}.ttf`));
const currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const date = new Intl.DateTimeFormat("en-IN", {
    day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata",
});
const paymentLabels = {
    pending: "Payment pending",
    unpaid: "Unpaid",
    paid: "Paid",
    refund_pending: "Refund pending",
    refund_failed: "Refund failed",
    refunded: "Refunded",
};

// Match the order number shown in the customer's order history.
const numberOf = (order) => order._id.toString().slice(-8).toUpperCase();

export const receiptFilename = (order) => {
    if (!["placed", "processing", "shipped", "delivered", "cancelled"].includes(order.status)) return null;
    const confirmed = order.paymentMethod === "cod" ||
        (order.paymentMethod === "razorpay" &&
            ["paid", "refund_pending", "refund_failed", "refunded"].includes(order.paymentStatus));
    return confirmed ? `rarewolf-order-RW-${numberOf(order)}.pdf` : null;
};

export const generateReceipt = async (order) => {
    const filename = receiptFilename(order);
    if (!filename) throw new ApiError(409, "A receipt is unavailable for this order.");

    const number = `RW-${numberOf(order)}`;
    const doc = new PDFDocument({
        size: "A4", margin: 0, autoFirstPage: false,
        info: { Title: `Order Receipt ${number}`, Author: "RareWolf" },
    });
    doc.registerFont("regular", font("DejaVuSansCondensed"));
    doc.registerFont("bold", font("DejaVuSansCondensed-Bold"));

    const red = "#c81024", ink = "#19191d", muted = "#5d6068", border = "#e5e5e5";
    const left = 32, right = 563, bottom = 769;
    let y, page = 0;
    const text = (value, x, top, width, size = 10, bold = false, color = ink, align = "left") => {
        doc.font(bold ? "bold" : "regular").fontSize(size).fillColor(color)
            .text(String(value), x, top, { width, align, lineGap: 2 });
        return doc.y;
    };
    const rule = (top) => doc.moveTo(left, top).lineTo(right, top).lineWidth(0.7).stroke(border);
    const startPage = () => {
        doc.addPage();
        page++;
        doc.image(logo, left, 29, { fit: [25, 25] });
        const brandX = left + 30;
        text("Rare", brandX, 31, 65, 18, true);
        text("Wolf", brandX + doc.widthOfString("Rare"), 31, 65, 18, true, red);
        text("Order Receipt", 300, 33, right - 300, 14, true, ink, "right");
        doc.moveTo(left, 70).lineTo(right, 70).lineWidth(1.2).stroke(red);
        text(`${number}   /   Page ${page}`, left, 803, right - left, 8, false, muted, "center");
        y = 90;
    };
    const tableHeader = () => {
        text("Product", left, y, 246, 10, true);
        text("Qty", 282, y, 38, 10, true, ink, "right");
        text("Unit price", 327, y, 108, 10, true, ink, "right");
        text("Amount", 442, y, 121, 10, true, ink, "right");
        y += 20;
        rule(y);
    };

    startPage();
    const address = order.deliveryAddress;
    text("Customer", left, y, 240, 10, false, muted);
    const nameEnd = text(address.fullName, left, y + 16, 245, 11, true);
    const detailTop = Math.max(nameEnd + 8, y + 54);
    text("Delivery address", left, detailTop, 245, 10, false, muted);
    const addressEnd = text([
        address.addressLine1, `${address.city}, ${address.state} ${address.pinCode}`, address.country,
    ].join("\n"), left, detailTop + 16, 245);

    text("Order ID", 304, y, 250, 10, false, muted);
    text(number, 304, y + 16, 250, 11, true);
    text(date.format(order.createdAt), 304, y + 34, 250, 10, false, muted);
    text("Order status", 304, detailTop, 250, 10, false, muted);
    text(order.status[0].toUpperCase() + order.status.slice(1), 304, detailTop + 16, 250, 10, true);
    y = detailTop + 34;
    if (order.cancelledAt) {
        text("Cancelled on", 304, y, 85, 10, false, muted);
        y = text(date.format(order.cancelledAt), 389, y, 170);
    }
    y = Math.max(y, addressEnd) + 21;
    tableHeader();

    // Use only immutable order lines. Keep each wrapped row and the final totals together.
    const discount = Math.round((order.subtotal + order.shippingAmount - order.totalAmount) * 100) / 100;
    const totals = [["Subtotal", order.subtotal], ["Delivery charges", order.shippingAmount]];
    if (discount > 0) totals.splice(1, 0, ["Discount", -discount]);
    const totalsHeight = 132 + totals.length * 25;
    for (const [index, item] of order.items.entries()) {
        const name = item.name.replace(/\s+/g, " ").trim();
        const height = doc.font("regular").fontSize(10).heightOfString(name, { width: 246, lineGap: 2 }) + 14;
        const reserve = index === order.items.length - 1 ? totalsHeight : 0;
        if (y + height + reserve > bottom) {
            startPage();
            tableHeader();
        }
        text(name, left, y + 7, 246);
        text(item.quantity, 282, y + 7, 38, 10, false, ink, "right");
        text(currency.format(item.unitPrice), 327, y + 7, 108, 10, false, ink, "right");
        text(currency.format(item.lineTotal), 442, y + 7, 121, 10, false, ink, "right");
        y += height;
        rule(y);
    }
    y += 15;
    for (const [label, amount] of totals) {
        text(label, left, y, 200, 11);
        text(currency.format(amount), 360, y, right - 360, 11, false, ink, "right");
        y += 25;
    }
    rule(y + 2);
    text("Order total", left, y + 21, 200, 12, true);
    text(currency.format(order.totalAmount), 350, y + 18, right - 350, 15, true, ink, "right");

    const payment = order.status === "cancelled" && order.paymentStatus === "pending"
        ? "No payment recorded" : paymentLabels[order.paymentStatus] ?? "Unconfirmed";
    const paid = order.paymentStatus === "paid";
    const badgeWidth = doc.font("bold").fontSize(9).widthOfString(payment) + 16;
    doc.roundedRect(right - badgeWidth, y + 47, badgeWidth, 18, 9).fill(paid ? "#dcf8e5" : "#f3f3f3");
    text(payment, right - badgeWidth, y + 50, badgeWidth, 9, true, paid ? "#087a39" : muted, "center");
    text("Payment via", left, y + 49, 100, 10, false, muted);
    text(order.paymentMethod === "cod" ? "Cash on Delivery" : "Razorpay",
        left + doc.widthOfString("Payment via "), y + 49, 180, 10, false, muted);
    rule(y + 82);
    text("Thank you for shopping with RareWolf.", left, y + 99, right - left, 10, false, muted, "center");
    doc.end();
    return { filename, pdf: await buffer(doc) };
};
