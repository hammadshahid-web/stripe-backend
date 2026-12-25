import { Injectable } from '@nestjs/common';
import type Stripe from 'stripe';

@Injectable()
export class E2eCheckoutStore {
  private readonly sessions = new Map<string, Stripe.Checkout.Session>();
  private sequence = 0;
  create(
    params: Stripe.Checkout.SessionCreateParams,
    frontendUrl: string,
  ): Stripe.Checkout.Session {
    this.sequence += 1;
    const id = `cs_test_e2e_${this.sequence}`;
    const session = {
      id,
      object: 'checkout.session',
      mode: params.mode ?? 'payment',
      status: 'open',
      payment_status: 'unpaid',
      customer_email: params.customer_email ?? null,
      customer_details: params.customer_email
        ? {
            email: params.customer_email,
            name: null,
            phone: null,
            tax_exempt: 'none',
            tax_ids: [],
          }
        : null,
      amount_total: params.line_items?.[0]?.price_data?.unit_amount ?? 1000,
      currency: params.line_items?.[0]?.price_data?.currency ?? 'usd',
      metadata: params.metadata ?? {},
      payment_intent: `pi_${id}`,
      url: `${frontendUrl.replace(/\/$/, '')}/e2e-test/checkout?session_id=${encodeURIComponent(id)}`,
      expires_at: params.expires_at ?? Math.floor(Date.now() / 1000) + 1800,
      success_url: params.success_url ?? '',
      cancel_url: params.cancel_url ?? '',
      livemode: false,
      created: Math.floor(Date.now() / 1000),
    } as unknown as Stripe.Checkout.Session;
    this.sessions.set(id, session);
    return session;
  }
  get(id: string) {
    return this.sessions.get(id) ?? null;
  }
  clear() {
    this.sessions.clear();
    this.sequence = 0;
  }
  markPaid(id: string, email?: string) {
    const session = this.sessions.get(id);
    if (!session) return null;
    const paid = {
      ...session,
      payment_status: 'paid',
      status: 'complete',
      customer_email: email ?? session.customer_email,
      customer_details: email
        ? { email, name: null, phone: null, tax_exempt: 'none', tax_ids: [] }
        : session.customer_details,
    } as Stripe.Checkout.Session;
    this.sessions.set(id, paid);
    return paid;
  }
}
