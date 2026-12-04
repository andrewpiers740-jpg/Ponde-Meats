import { NextRequest, NextResponse } from 'next/server';
import { checkAdminPasscode } from '@/lib/adminAuth';
import { getOrder, markOrderSent, newPaymentToken } from '@/lib/orderStore';
import { parsePaymentDetail } from '@/lib/order';
import { sendEmail } from '@/lib/mailer';
import { paymentDetailsEmail } from '@/utils/emailTemplates';

/** Admin-only: the one place where payment details are sent to a customer. */
export async function POST(req: NextRequest) {
  if (!checkAdminPasscode(req)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized: Invalid Passcode' }, { status: 401 });
  }

  try {
    const { orderNumber, paymentBlob, notes } = await req.json();

    if (!orderNumber || !paymentBlob || !String(paymentBlob).trim()) {
      return NextResponse.json({ ok: false, error: 'orderNumber and paymentBlob are required' }, { status: 400 });
    }

    const order = await getOrder(orderNumber);
    if (!order) {
      return NextResponse.json({ ok: false, error: 'Order not found' }, { status: 404 });
    }

    // The token that unlocks the customer's payment page is created here, by the admin action,
    // and is only ever placed in this email.
    const token = order.paymentToken || newPaymentToken();
    const parsed = parsePaymentDetail(paymentBlob);
    const emailPayload = paymentDetailsEmail({ ...order, paymentToken: token }, parsed, notes);

    const emailResult = await sendEmail({
      to: order.email,
      subject: emailPayload.subject,
      html: emailPayload.html,
    });

    if (!emailResult.sent) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'The email could not be sent, so the order was NOT marked as "payment details sent". Check the email settings and try again.',
        },
        { status: 502 }
      );
    }

    const updatedOrder = await markOrderSent(orderNumber, paymentBlob, token);

    return NextResponse.json({
      ok: true,
      message: 'Payment details email dispatched successfully to customer',
      emailResult,
      order: updatedOrder,
      parsed,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
