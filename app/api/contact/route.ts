import { NextRequest, NextResponse } from 'next/server';
import { randomBytes } from 'crypto';
import { SITE } from '@/src/config/site';
import { PRODUCTS } from '@/src/config/products';
import { saveOrder, getOrder, OrderRecord, OrderItem } from '@/lib/orderStore';
import { saveEnquiry, EnquiryRecord } from '@/lib/enquiryStore';
import { sendEmail } from '@/lib/mailer';
import { customerOrderConfirmationEmail, shopOrderNotificationEmail } from '@/utils/emailTemplates';
import {
  escapeHtml as esc,
  cleanText,
  cleanLine,
  isValidEmail,
  isValidPhone,
  rateLimited,
  clientIp,
} from '@/lib/sanitize';

const MAX_BODY_BYTES = 60_000;
const AU_STATES = ['SA', 'NSW', 'VIC', 'QLD', 'WA', 'TAS', 'NT', 'ACT'];
const PAYMENT_METHODS = ['Bank Transfer (OSKO)', 'PayID'];
const PROMO_RATE = 0.05;

const round2 = (n: number) => Number(n.toFixed(2));

function bad(message: string, status = 400) {
  return NextResponse.json({ ok: false, error: message }, { status });
}

/** Catalogue lookup keyed by the cart line id: `${product.id}-${variant.id}`. */
function findCatalogLine(lineId: string) {
  for (const p of PRODUCTS) {
    for (const v of p.variants) {
      if (`${p.id}-${v.id}` === lineId) return { product: p, variant: v };
    }
  }
  return null;
}

async function uniqueOrderNumber(): Promise<string | null> {
  for (let i = 0; i < 12; i++) {
    const n = String(10000 + (randomBytes(4).readUInt32BE(0) % 90000));
    if (!(await getOrder(n))) return n;
  }
  return null;
}

export async function POST(req: NextRequest) {
  try {
    const declared = Number(req.headers.get('content-length') || 0);
    if (declared > MAX_BODY_BYTES) return bad('Request is too large.', 413);

    const raw = await req.text();
    if (raw.length > MAX_BODY_BYTES) return bad('Request is too large.', 413);

    let data: Record<string, unknown>;
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('shape');
      data = parsed as Record<string, unknown>;
    } catch {
      return bad('Invalid request.');
    }

    // Hidden spam-trap field: real visitors never fill it in. Pretend success.
    if (typeof data.website === 'string' && data.website.trim() !== '') {
      return NextResponse.json({ ok: true, message: 'Received' });
    }

    const formName = data.formName === 'order' ? 'order' : data.formName === 'wholesale' ? 'wholesale' : 'contact';
    const ip = clientIp(req.headers);

    // 1. ORDER SUBMISSION
    if (formName === 'order') {
      if (rateLimited(`order:${ip}`, 6, 10 * 60_000)) {
        return bad('Too many orders from your connection. Please wait a few minutes or call us.', 429);
      }

      const customerName = cleanLine(data.customerName, 100);
      const email = cleanLine(data.email, 254).toLowerCase();
      const phone = cleanLine(data.phone, 25);
      const address = cleanLine(data.address, 200);
      const suburb = cleanLine(data.suburb, 80);
      const state = cleanLine(data.state, 3).toUpperCase() || 'SA';
      const postcode = cleanLine(data.postcode, 4);
      const preferredDeliveryDate = cleanLine(data.preferredDeliveryDate, 40);
      const notes = cleanText(data.notes, 1000);
      const paymentMethod = PAYMENT_METHODS.includes(String(data.paymentMethod))
        ? String(data.paymentMethod)
        : 'Bank Transfer (OSKO)';
      const channel = data.channel === 'whatsapp' ? 'whatsapp' : 'email';

      if (!customerName || !email || !phone || !address || !suburb || !postcode) {
        return bad('Please complete all required fields: Name, Email, Phone and Delivery Address.');
      }
      if (!isValidEmail(email)) return bad('Please enter a valid email address.');
      if (!isValidPhone(phone)) return bad('Please enter a valid phone number.');
      if (!AU_STATES.includes(state)) return bad('Please choose a valid Australian state.');
      if (!/^\d{4}$/.test(postcode)) return bad('Please enter a valid 4-digit postcode.');

      // Rebuild every line, price and total from the catalogue: client values are ignored.
      if (!Array.isArray(data.items) || data.items.length === 0 || data.items.length > 60) {
        return bad('Your cart is empty or invalid.');
      }
      const merged = new Map<string, OrderItem>();
      for (const entry of data.items as Array<Record<string, unknown>>) {
        const lineId = typeof entry?.id === 'string' ? entry.id : '';
        const qty = Math.floor(Number(entry?.quantity));
        const found = findCatalogLine(lineId);
        if (!found || !Number.isFinite(qty) || qty < 1 || qty > 999) {
          return bad('One of the items in your cart is no longer available. Please refresh and try again.');
        }
        const existing = merged.get(lineId);
        if (existing) {
          existing.quantity = Math.min(999, existing.quantity + qty);
        } else {
          merged.set(lineId, {
            id: lineId,
            name: found.product.name,
            variantName: found.variant.name,
            quantity: qty,
            price: found.variant.price,
          });
        }
      }
      const items = Array.from(merged.values());

      const subtotal = round2(items.reduce((sum, it) => sum + it.price * it.quantity, 0));
      if (subtotal < SITE.orderRules.minOrder) {
        return bad(`Minimum order value is $${SITE.orderRules.minOrder}.`);
      }
      const baseDiscount = subtotal * (SITE.orderRules.altPaymentDiscountPercent / 100);
      const promoDiscount = data.promoApplied === true ? subtotal * PROMO_RATE : 0;
      const discount = round2(baseDiscount + promoDiscount);
      const shipping = subtotal >= SITE.orderRules.freeShippingThreshold ? 0 : SITE.orderRules.flatShippingFee;
      const total = round2(Math.max(0, subtotal - discount + shipping));

      const orderNumber = await uniqueOrderNumber();
      if (!orderNumber) return bad('Could not reserve an order number. Please try again.', 503);

      const order: OrderRecord = {
        id: orderNumber,
        orderNumber,
        createdAt: new Date().toISOString(),
        customerName,
        email,
        phone,
        address,
        suburb,
        state,
        postcode,
        preferredDeliveryDate: preferredDeliveryDate || undefined,
        notes: notes || undefined,
        items,
        subtotal,
        discount,
        shipping,
        total,
        paymentMethod,
        channel,
        status: 'Pending Payment',
      };

      await saveOrder(order);

      const customerMail = customerOrderConfirmationEmail(order);
      await sendEmail({ to: order.email, subject: customerMail.subject, html: customerMail.html });

      const shopMail = shopOrderNotificationEmail(order);
      await sendEmail({
        to: process.env.ORDER_EMAIL || SITE.contact.orderEmail,
        subject: shopMail.subject,
        html: shopMail.html,
        replyTo: order.email,
      });

      return NextResponse.json({
        ok: true,
        orderNumber: order.orderNumber,
        subtotal,
        discount,
        shipping,
        total,
        message: 'Order saved and confirmation email queued successfully',
      });
    }

    // 2. WHOLESALE OR CONTACT ENQUIRY
    if (rateLimited(`enquiry:${ip}`, 5, 10 * 60_000)) {
      return bad('Too many messages from your connection. Please wait a few minutes or call us.', 429);
    }

    const name = cleanLine(data.name || data.customerName, 100);
    const email = cleanLine(data.email, 254).toLowerCase();
    const phone = cleanLine(data.phone, 25);
    const message = cleanText(data.message, 5000);
    if (!name || !email || !message) return bad('Please provide your name, email and a message.');
    if (!isValidEmail(email)) return bad('Please enter a valid email address.');
    if (phone && !isValidPhone(phone)) return bad('Please enter a valid phone number.');

    const enquiryId = `enq-${Date.now().toString().slice(-6)}${randomBytes(2).toString('hex')}`;
    const enquiry: EnquiryRecord = {
      id: enquiryId,
      createdAt: new Date().toISOString(),
      type: formName === 'wholesale' ? 'wholesale' : 'contact',
      name,
      email,
      phone: phone || undefined,
      businessName: cleanLine(data.businessName, 150) || undefined,
      categoryInterest: cleanLine(data.categoryInterest, 200) || undefined,
      volumeInterest: cleanLine(data.volumeInterest, 100) || undefined,
      subject:
        cleanLine(data.subject, 150) ||
        (formName === 'wholesale' ? 'New Wholesale Account Inquiry' : 'Customer Inquiry'),
      message,
      status: 'new',
    };

    await saveEnquiry(enquiry);

    const destination =
      formName === 'wholesale'
        ? process.env.WHOLESALE_EMAIL || SITE.contact.wholesaleEmail
        : process.env.CONTACT_EMAIL || SITE.contact.email;

    await sendEmail({
      to: destination,
      subject: `[${enquiry.type.toUpperCase()}] ${enquiry.subject} - ${enquiry.name}`,
      html: `
        <div style="font-family:sans-serif; padding:20px; color:#1a1a1a;">
          <h2 style="color:#881326;">New ${enquiry.type === 'wholesale' ? 'Wholesale Account' : 'General'} Inquiry</h2>
          <p><strong>Name:</strong> ${esc(enquiry.name)}</p>
          <p><strong>Email:</strong> ${esc(enquiry.email)}</p>
          <p><strong>Phone:</strong> ${esc(enquiry.phone) || 'N/A'}</p>
          ${enquiry.businessName ? `<p><strong>Business Name:</strong> ${esc(enquiry.businessName)}</p>` : ''}
          ${enquiry.categoryInterest ? `<p><strong>Category Interest:</strong> ${esc(enquiry.categoryInterest)}</p>` : ''}
          ${enquiry.volumeInterest ? `<p><strong>Volume Interest:</strong> ${esc(enquiry.volumeInterest)}</p>` : ''}
          <p><strong>Message:</strong></p>
          <div style="background:#f4f4f4; padding:15px; border-radius:5px; white-space:pre-wrap;">${esc(enquiry.message)}</div>
          <p style="margin-top:20px;"><a href="https://${SITE.domain}/admin/enquiries/${encodeURIComponent(enquiry.id)}">View and reply in Admin Portal</a></p>
        </div>
      `,
      replyTo: enquiry.email,
    });

    return NextResponse.json({
      ok: true,
      enquiryId: enquiry.id,
      message: 'Enquiry received successfully',
    });
  } catch (err: unknown) {
    console.error('API /api/contact error:', err instanceof Error ? err.message : String(err));
    return NextResponse.json(
      { ok: false, error: 'Something went wrong on our side. Please try again or call us.' },
      { status: 500 }
    );
  }
}
