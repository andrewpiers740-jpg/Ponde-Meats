import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { getOrder } from '@/lib/orderStore';
import { parsePaymentDetail } from '@/lib/order';

const NOT_AVAILABLE =
  'Payment details are not available for this order yet. Our team will send them to you directly by email or WhatsApp.';

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/**
 * Public endpoint behind the "payment details" link that an admin emails to a customer.
 * Payment details are NEVER returned automatically: the order must have been marked as
 * "details sent" by an admin, the admin must have entered the details, and the caller must
 * present the secret token that was only ever included in the admin's message.
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const orderNumber = searchParams.get('order');
  const token = searchParams.get('token');

  if (!orderNumber || !token) {
    return NextResponse.json({ ok: false, error: NOT_AVAILABLE }, { status: 404 });
  }

  const order = await getOrder(orderNumber);
  if (
    !order ||
    !order.paymentDetailsSent ||
    !order.customPaymentDetails ||
    !order.paymentToken ||
    !safeEqual(token, order.paymentToken)
  ) {
    // Same response for every failure so order numbers cannot be probed.
    return NextResponse.json({ ok: false, error: NOT_AVAILABLE }, { status: 404 });
  }

  const parsed = parsePaymentDetail(order.customPaymentDetails);

  return NextResponse.json({
    ok: true,
    order: {
      orderNumber: order.orderNumber,
      customerName: order.customerName,
      total: order.total,
      subtotal: order.subtotal,
      discount: order.discount,
      shipping: order.shipping,
      paymentMethod: order.paymentMethod,
      status: order.status,
      items: order.items,
    },
    parsed,
  });
}
