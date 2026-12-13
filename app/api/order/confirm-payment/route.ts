import { NextRequest, NextResponse } from 'next/server';
import { getOrder, markPaymentConfirmed } from '@/lib/orderStore';
import { sendEmail } from '@/lib/mailer';
import { SITE } from '@/src/config/site';
import { money } from '@/lib/order';
import { timingSafeEqual } from 'crypto';
import { rateLimited, clientIp } from '@/lib/sanitize';

export const runtime = 'nodejs';

// Vercel rejects request bodies over ~4.5MB, so the receipt is capped just under that.
const MAX_RECEIPT_BYTES = 4 * 1024 * 1024;

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

type ReceiptKind = 'jpeg' | 'png' | 'gif' | 'webp' | 'heic' | 'pdf';

/** Identify the file from its first bytes (never trust the browser-reported type). */
function sniff(buf: Buffer): ReceiptKind | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.subarray(0, 4).toString('ascii') === 'GIF8') return 'gif';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
  if (buf.subarray(0, 5).toString('ascii') === '%PDF-') return 'pdf';
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp' && /^(heic|heix|hevc|heim|heis|mif1|msf1)/.test(buf.subarray(8, 12).toString('ascii'))) return 'heic';
  return null;
}

const MIME: Record<ReceiptKind, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  pdf: 'application/pdf',
};
const EXT: Record<ReceiptKind, string> = { jpeg: 'jpg', png: 'png', gif: 'gif', webp: 'webp', heic: 'heic', pdf: 'pdf' };
// Formats an email client will display inline; HEIC and PDF are attached only.
const INLINE: ReceiptKind[] = ['jpeg', 'png', 'gif', 'webp'];

export async function POST(req: NextRequest) {
  try {
    let orderNumber = '';
    let customerName = '';
    let receiptNote = '';
    let token = '';
    let originalName = '';
    let file: Buffer | null = null;

    const contentType = req.headers.get('content-type') || '';
    if (contentType.includes('multipart/form-data')) {
      const form = await req.formData();
      orderNumber = String(form.get('orderNumber') || '').trim();
      customerName = String(form.get('customerName') || '').trim();
      receiptNote = String(form.get('receiptNote') || '').trim();
      token = String(form.get('token') || '').trim();
      const upload = form.get('receipt');
      if (upload && typeof upload !== 'string' && upload.size > 0) {
        if (upload.size > MAX_RECEIPT_BYTES) {
          return NextResponse.json(
            { ok: false, error: 'That file is too large (4MB maximum). Please upload a smaller screenshot or send it on WhatsApp.' },
            { status: 413 }
          );
        }
        originalName = upload.name || '';
        file = Buffer.from(await upload.arrayBuffer());
      }
    } else {
      // Legacy JSON body (no file).
      const data = await req.json();
      orderNumber = String(data.orderNumber || '').trim();
      customerName = String(data.customerName || '').trim();
      receiptNote = String(data.receiptNote || '').trim();
      token = String(data.token || '').trim();
    }

    if (!orderNumber) {
      return NextResponse.json({ ok: false, error: 'Order number is required' }, { status: 400 });
    }

    if (rateLimited(`receipt:${clientIp(req.headers)}`, 10, 10 * 60_000)) {
      return NextResponse.json({ ok: false, error: 'Too many attempts. Please wait a few minutes.' }, { status: 429 });
    }

    // The order must be unlocked by the secret token from the admin-sent payment link.
    const order = await getOrder(orderNumber);
    const expected = order?.paymentToken || '';
    const a = Buffer.from(token);
    const b = Buffer.from(expected);
    if (!order || !expected || a.length !== b.length || !timingSafeEqual(a, b)) {
      return NextResponse.json(
        { ok: false, error: 'This receipt link is not valid. Please use the link in the payment email from our team, or send your receipt on WhatsApp.' },
        { status: 404 }
      );
    }

    // Validate and describe the receipt (if one was sent).
    let kind: ReceiptKind | null = null;
    if (file) {
      kind = sniff(file);
      if (!kind) {
        return NextResponse.json(
          { ok: false, error: 'Please upload the receipt as a JPG, PNG, WebP, HEIC or PDF file.' },
          { status: 415 }
        );
      }
    }

    const note = receiptNote || 'Payment confirmed by customer';
    const safeBase = (originalName || 'receipt').replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 40) || 'receipt';
    const filename = kind ? `receipt-order-${order.orderNumber}-${safeBase}.${EXT[kind]}` : '';

    const receiptHtml = !file
      ? `<p style="margin:12px 0; padding:10px; background:#fef3c7; border:1px solid #fcd34d; border-radius:6px;"><strong>No receipt was attached.</strong> The customer did not upload a screenshot. Please ask for one before confirming payment.</p>`
      : INLINE.includes(kind!)
      ? `<p><strong>Receipt (also attached as ${esc(filename)}):</strong></p><p><img src="cid:receipt-image" alt="Customer payment receipt" style="max-width:100%; border:1px solid #e5e7eb; border-radius:6px;" /></p>`
      : `<p><strong>Receipt attached:</strong> ${esc(filename)} (${kind === 'pdf' ? 'PDF' : 'HEIC image'} files open from the attachment).</p>`;

    const emailResult = await sendEmail({
      to: process.env.ORDER_EMAIL || SITE.contact.orderEmail,
      subject: `[PAYMENT CONFIRMATION${file ? ' + RECEIPT' : ''}] Order #${order.orderNumber} - ${order.customerName}`,
      replyTo: order.email,
      html: `
        <div style="font-family:sans-serif; padding:20px; color:#1a1a1a; max-width:640px;">
          <h2 style="color:#059669;">Payment Confirmation Received</h2>
          <p>Customer <strong>${esc(customerName || order.customerName)}</strong> has submitted a payment confirmation for Order <strong>#${esc(order.orderNumber)}</strong> (${money(order.total)}).</p>
          <p><strong>Note:</strong> ${esc(note)}</p>
          ${receiptHtml}
          <p>Please check the payment has arrived in your bank account before dispatching.</p>
          <p><a href="https://${SITE.domain}/admin/orders/${esc(order.orderNumber)}">Open Order in Admin Hub</a></p>
        </div>
      `,
      attachments:
        file && kind
          ? [
              {
                filename,
                content: file,
                contentType: MIME[kind],
                ...(INLINE.includes(kind) ? { cid: 'receipt-image' } : {}),
              },
            ]
          : undefined,
    });

    if (!emailResult.sent) {
      // Do not tell the customer it worked if the shop never received the receipt.
      return NextResponse.json(
        {
          ok: false,
          error:
            'We could not send your confirmation right now. Please try again in a moment, or send the receipt on WhatsApp instead.',
        },
        { status: 502 }
      );
    }

    const updated = await markPaymentConfirmed(
      order.orderNumber,
      `${note}${file ? ` [Receipt emailed: ${filename}]` : ' [No receipt attached]'}`
    );

    return NextResponse.json({
      ok: true,
      receiptAttached: Boolean(file),
      message: 'Payment confirmation recorded successfully. Our Cowirra SA cold-chain dispatch team will verify and prepare your order.',
      order: updated ? { orderNumber: updated.orderNumber, status: updated.status } : null,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[confirm-payment] error:', msg);
    return NextResponse.json({ ok: false, error: 'Something went wrong sending your confirmation. Please try again or use WhatsApp.' }, { status: 500 });
  }
}
