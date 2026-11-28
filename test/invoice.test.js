const assert = require('node:assert/strict');
const test = require('node:test');

const invoice = require('../lib/invoice');
const pricing = require('../lib/pricing');
const reports = require('../lib/reports');

function orderAtCheckout(items, coupon = '') {
  const { subtotal, discount, tax, total } = pricing.computeTotals(items, coupon);
  return { id: 1001, date: '28/11/2026', items, coupon, subtotal, discount, tax, total };
}

function mixedSlabOrder() {
  return orderAtCheckout([
    { id: 1, sku: 'RICE', name: 'Rice', hsn: '1006', qty: 2, price: 500 },
    { id: 2, sku: 'GHEE', name: 'Ghee', hsn: '0405', qty: 1, price: 1000 }
  ], 'SAVE10');
}

test('checkout caps the coupon and calculates GST on each discounted HSN line', () => {
  const order = mixedSlabOrder();
  const { subtotal, discount, taxable, tax, cgst, sgst, total, lines } =
    pricing.computeTotals(order.items, order.coupon);

  assert.deepEqual({ subtotal, discount, taxable, tax, cgst, sgst, total }, {
    subtotal: 2000, discount: 150, taxable: 1850, tax: 157.25,
    cgst: 78.63, sgst: 78.62, total: 2007.25
  });
  assert.deepEqual(lines.map(line => [line.gstPercent, line.discount, line.taxable, line.tax]), [
    [5, 75, 925, 46.25],
    [12, 75, 925, 111]
  ]);
});

test('invoice HTML prints the billed GST and total without a mismatch notice', () => {
  const html = invoice.render(mixedSlabOrder());

  assert.match(html, /<td>1006<\/td>.*?<td class="r">5%<\/td><td class="r">₹46\.25<\/td>/);
  assert.match(html, /CGST \+ SGST \(Total GST\)<\/td><td class="r">₹157\.25/);
  assert.match(html, /Invoice Total<\/td><td class="r">₹2007\.25/);
  assert.doesNotMatch(html, /Accountant Reconciliation Notice/);
});

test('invoice GST total uses the same line rounding as checkout', () => {
  const order = orderAtCheckout([
    { id: 1, name: 'Sample A', hsn: '0902', qty: 1, price: 0.03 },
    { id: 2, name: 'Sample B', hsn: '0902', qty: 1, price: 0.03 }
  ]);
  const figures = invoice.computeInvoiceFigures(order);

  assert.equal(order.tax, 0.02);
  assert.equal(order.total, 0.08);
  assert.deepEqual(figures.rows.map(row => row.lineTax), [0.01, 0.01]);
  assert.equal(figures.tax, 0.02);
  assert.equal(figures.total, 0.08);
});

test('reconciliation matches the billed figures and excludes cancelled orders', () => {
  const order = mixedSlabOrder();
  const result = reports.getGstReconciliation({
    orders: [order, { ...order, id: 1002, status: 'cancelled' }]
  });

  assert.deepEqual(result, {
    totalChecked: 1,
    mismatchCount: 0,
    totalDelta: 0,
    rows: [{
      orderId: 1001, date: '28/11/2026', customer: 'Walk-in', coupon: 'SAVE10',
      ledgerSubtotal: 2000, ledgerDiscount: 150, ledgerTax: 157.25, ledgerTotal: 2007.25,
      invoiceDiscount: 150, invoiceTax: 157.25, invoiceTotal: 2007.25, delta: 0, matched: true
    }]
  });
});

test('invoice matches the billed total and item GST for a mixed-slab order with a capped coupon', () => {
  const order = mixedSlabOrder();
  const figures = invoice.computeInvoiceFigures(order);

  assert.equal(figures.total, order.total);
  assert.equal(figures.tax, order.tax);
  assert.equal(figures.discount, order.discount);
  assert.deepEqual([figures.cgst, figures.sgst], [78.63, 78.62]);
  assert.deepEqual(figures.rows.map(row => [row.gstPercent, row.lineTax]), [
    [5, 46.25],
    [12, 111]
  ]);
});
