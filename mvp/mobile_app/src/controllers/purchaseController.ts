/**
 * Компонент mob_purchase_controller: оркестрация сценария покупки абонемента.
 * Выбор тарифа -> расчёт с промокодом -> создание заказа (Idempotency-Key) -> платёж -> активация абонемента.
 */

import type { OrderDto, PaymentConfirmResponse, PaymentDto, QuoteResponse } from "@contracts/api";
import { mobApiClient } from "../infrastructure/apiClient";

export function generateIdempotencyKey(): string {
  if (typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `mob-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

export const purchaseController = {
  async fetchQuote(tariffId: string, promoCode?: string): Promise<QuoteResponse> {
    return mobApiClient.orders.quote({
      tariff_id: tariffId,
      promo_code: promoCode?.trim() ? promoCode.trim().toUpperCase() : null,
    });
  },

  async startCheckout(
    tariffId: string,
    promoCode: string | undefined,
    idempotencyKey: string,
  ): Promise<{ order: OrderDto; payment: PaymentDto }> {
    const order = await mobApiClient.orders.create(
      {
        tariff_id: tariffId,
        promo_code: promoCode?.trim() ? promoCode.trim().toUpperCase() : null,
      },
      idempotencyKey,
    );
    const payment = await mobApiClient.payments.create(order.order_id);
    return { order, payment };
  },

  async completePayment(
    paymentId: string,
    outcome: "succeeded" | "failed",
    reason?: string,
  ): Promise<PaymentConfirmResponse> {
    return mobApiClient.payments.confirm(paymentId, {
      outcome,
      reason: reason ?? null,
    });
  },
};
