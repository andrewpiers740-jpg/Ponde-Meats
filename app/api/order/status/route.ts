import { NextRequest, NextResponse } from 'next/server';
import { getOrder } from '@/lib/orderStore';

const digits = (s: string) => s.replace(/\D/g, '');

/**
 * Public order tracking. The caller must give the order number AND the email or phone number
 * used on the order. Never returns payment details, tokens or contact information.
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const orderNumber = (searchParams.get('order') || '').trim();
  const contact = (searchParams.get('contact') || '').trim();

  const notFound = NextResponse.json(
    { ok: false, error: 'We could not find an order matching those details. Please check your order number and the email or phone number you used.' },
    { status: 404 }
  );

  if (!orderNumber || !contact) return notFound;

  const order = await getOrder(orderNumber);
  if (!order) return notFound;

  const emailMatch = contact.includes('@') && order.email.trim().toLowerCase() === contact.toLowerCase();
  const phoneMatch = !contact.includes('@') && digits(contact).length >= 8 && digits(order.phone || '') === digits(contact);
  if (!emailMatch && !phoneMatch) return notFound;

  return NextResponse.json({
    ok: true,
    order: {
      orderNumber: order.orderNumber,
      status: order.status,
      paymentMethod: order.paymentMethod,
      total: order.total,
      preferredDeliveryDate: order.preferredDeliveryDate,
      items: order.items.map((i) => ({ name: i.name, quantity: i.quantity })),
      paymentDetailsSent: Boolean(order.paymentDetailsSent),
    },
  });
}
