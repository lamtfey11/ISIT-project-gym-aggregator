/**
 * Компонент mob_payment_adapter: адаптер платёжного SDK эквайера.
 * Данные карты (номер, срок, CVC) существуют только внутри локальной формы оплаты
 * и не сохраняются в состоянии приложения или базе данных (требование C-01).
 */

export interface PaymentSdkSession {
  readonly paymentId: string;
  readonly orderId: string;
  readonly amountKop: number;
  readonly confirmationToken: string;
  readonly gymName: string;
  readonly tariffTitle: string;
}

export interface CardDraftValidation {
  readonly valid: boolean;
  readonly error?: string;
}

export function formatCardNumber(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 16);
  return digits.replace(/(\d{4})(?=\d)/g, "$1 ").trim();
}

export function formatCardExpiry(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 4);
  if (digits.length <= 2) {
    return digits;
  }
  return `${digits.slice(0, 2)}/${digits.slice(2)}`;
}

export function validateCardDraft(cardNumber: string, expiry: string, cvc: string): CardDraftValidation {
  const cleanNumber = cardNumber.replace(/\D/g, "");
  if (cleanNumber.length < 16) {
    return { valid: false, error: "Введите 16 цифр номера карты" };
  }
  if (!/^(0[1-9]|1[0-2])\/\d{2}$/.test(expiry)) {
    return { valid: false, error: "Укажите срок действия в формате ММ/ГГ" };
  }
  if (!/^\d{3}$/.test(cvc)) {
    return { valid: false, error: "Укажите 3-значный код CVC" };
  }
  return { valid: true };
}
