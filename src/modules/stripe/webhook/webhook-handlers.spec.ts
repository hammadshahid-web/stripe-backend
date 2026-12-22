import { PinoLogger } from 'nestjs-pino';
import Stripe from 'stripe';
import { InMemoryOrdersRepository } from '../../../../test/support/in-memory-orders.repository.js';
import { DeliveryService } from '../../orders/delivery.service.js';
import { OrdersService } from '../../orders/orders.service.js';
import { WebhookHandlers } from './webhook-handlers.js';

describe('WebhookHandlers', () => {
  let repository: InMemoryOrdersRepository;
  let delivery: Pick<DeliveryService, 'sendDownloadEmail'>;
  let orders: OrdersService;
  let handlers: WebhookHandlers;

  const logger = {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  } as unknown as PinoLogger;

  const checkoutEvent = (
    id: string,
    paymentStatus: Stripe.Checkout.Session.PaymentStatus = 'paid',
    sessionId = 'cs_test_order',
  ): Stripe.Event => {
    const session = {
      id: sessionId,
      object: 'checkout.session',
      created: 1_700_000_000,
      metadata: { planId: 'basic' },
      payment_status: paymentStatus,
      payment_intent: 'pi_test_order',
      amount_total: 2_900,
      currency: 'usd',
      customer_details: { email: 'buyer@example.com' },
      customer_email: null,
    } as unknown as Stripe.Checkout.Session;
    return {
      id,
      object: 'event',
      type: 'checkout.session.completed',
      data: { object: session },
    } as unknown as Stripe.Event;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    repository = new InMemoryOrdersRepository();
    delivery = { sendDownloadEmail: vi.fn().mockResolvedValue(undefined) };
    orders = new OrdersService(repository, delivery as DeliveryService, logger);
    handlers = new WebhookHandlers(
      repository,
      orders,
      { syncByStripeAccountId: vi.fn().mockResolvedValue(true) } as never,
      logger,
    );
  });

  it('fulfills a paid checkout.session.completed only once per event and session', async () => {
    const event = checkoutEvent('evt_paid');

    await handlers.process(event);
    await handlers.process(event);
    await handlers.process(checkoutEvent('evt_paid_duplicate', 'paid'));

    expect(delivery.sendDownloadEmail).toHaveBeenCalledTimes(1);
    await expect(repository.findById('cs_test_order')).resolves.toMatchObject({
      planId: 'basic',
      status: 'paid',
      amountTotal: 2_900,
      paymentIntentId: 'pi_test_order',
    });
  });

  it('does nothing for a completed session that is not paid yet', async () => {
    await handlers.process(checkoutEvent('evt_unpaid', 'unpaid'));

    expect(delivery.sendDownloadEmail).not.toHaveBeenCalled();
    await expect(repository.findById('cs_test_order')).resolves.toBeUndefined();
  });
});
