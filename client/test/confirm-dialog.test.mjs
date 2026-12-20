// Run after npm run build with Chrome and Playwright available on NODE_PATH.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");

test("RareWolf confirmations", async (t) => {
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const order = {
    _id: "local", createdAt: new Date(), status: "placed", paymentMethod: "cod",
    paymentStatus: "pending", items: [], deliveryAddress: {}, totalAmount: 150,
  };
  const item = { _id: "item", name: "Oats", isActive: true };
  let admin = false;
  let attempts = 0;
  let release;
  const blocked = new Promise((resolve) => { release = resolve; });
  // Serve the built app entirely in memory, intercepting all API requests.
  await page.route("**/*", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const file = request.isNavigationRequest() ? "/index.html" : path;
    if (!/^\/(assets\/[\w.-]+|index\.html)$/.test(file)) return route.abort();
    return route.fulfill({ path: fileURLToPath(new URL("../dist" + file, import.meta.url)) });
  });
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    if (request.url().endsWith("/local/cancel")) {
      if (++attempts === 1) {
        await blocked;
        return route.fulfill({ status: 409, json: { message: "Please retry" } });
      }
      order.status = "cancelled";
    }
    if (request.url().endsWith("/local/status") && request.method() === "PATCH")
      order.status = request.postDataJSON().status;
    return route.fulfill({ json: { data: {
      user: { _id: "user", role: admin ? "admin" : "user", fullName: "Demo User" },
      order, addresses: [{ _id: "address", city: "Delhi", pinCode: "110001" }],
      categories: [item], products: [item], pagination: { pages: 1 },
    } } });
  });
  const go = (path) => page.goto("http://127.0.0.1:5173" + path);
  const dialog = page.getByRole("dialog");
  const actions = dialog.getByRole("button");
  const focused = (locator) => locator.evaluate((node) => document.activeElement === node);
  const closed = () => dialog.waitFor({ state: "detached" });

  await t.test("mobile cancellation, focus, loading lock and retry", async () => {
    await page.setViewportSize({ width: 320, height: 568 });
    await go("/orders/local");
    const trigger = page.getByRole("button", { name: "Cancel Order", exact: true });
    await trigger.click();
    assert(await focused(actions.first()));
    assert(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth && node.offsetWidth <= innerWidth));
    await page.keyboard.press("Tab");
    assert(await focused(actions.last()));
    await page.keyboard.press("Escape");
    await closed();
    assert(await focused(trigger));
    await trigger.click();
    await page.mouse.click(2, 2);
    await closed();
    await trigger.click();
    await actions.last().evaluate((button) => { button.click(); button.click(); });
    await page.keyboard.press("Escape");
    await page.mouse.click(2, 2);
    assert(await actions.first().isDisabled());
    assert(await actions.last().isDisabled());
    release();
    await dialog.getByRole("alert").waitFor();
    assert.equal(attempts, 1);
    assert(await focused(actions.first()));
    await actions.last().click();
    await closed();
    assert.equal(attempts, 2);
  });

  for (const [path, selector] of [
    ["/account/addresses", '[aria-label="Delete address for Delhi"]'],
    ["/admin/products", '[title="Deactivate product"]'],
    ["/admin/categories", '[title="Deactivate category"]'],
  ]) {
    await t.test(path + " danger prompt", async () => {
      admin = path.startsWith("/admin");
      await go(path);
      await page.locator(selector).first().click();
      assert.match(await actions.last().getAttribute("class"), /bg-danger/);
      await page.keyboard.press("Enter");
      await closed();
    });
  }

  await t.test("desktop admin status update", async () => {
    admin = true;
    order.status = "placed";
    await page.setViewportSize({ width: 1366, height: 768 });
    await go("/admin/orders/local");
    await page.getByRole("button", { name: "Update Status" }).click();
    assert.match(await actions.last().getAttribute("class"), /bg-rarewolf-primary/);
    assert.equal((await actions.first().boundingBox()).y, (await actions.last().boundingBox()).y);
    await actions.last().click();
    await closed();
    assert.equal(order.status, "processing");
  });
});
