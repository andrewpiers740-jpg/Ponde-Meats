# Auth.md

Ponde Meats – Authentication Guide

## 1. Public Storefront & Orders
- **Customer Checkout**: No password required. Customers provide Name, Email, Phone, and Delivery Address.
- **Payment details**: Payment details are never shown automatically. After an order is placed, our team sends them directly to the customer by email or WhatsApp; the secure payment page link in that message carries a private token. Agents cannot retrieve payment details.
- **Order tracking**: `/order-tracking/` requires the order number plus the email or phone number used on the order.

## 2. Admin Reply Portal (`/admin`)
- **Passcode Gate**: Gated by `X-Admin-Passcode` HTTP header.
- **Server Enforcement**: All `/api/admin/*` endpoints strictly validate this header against `ADMIN_PASSCODE` env var.
