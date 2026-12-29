import { apiRequest, buildQuery } from '../http';
import type {
  PaymentConfirmResponse,
  PaymentStatusOut,
  PaymentTransactionOut,
  RegistrationOut,
  WalletTicketOut,
} from '../types';

export const paymentsWalletApi = {
  /** Server-side HMAC-SHA256 verification for event ticket payment. */
  confirmPayment: (payload: {
    provider_order_id: string;
    provider_payment_id: string;
    razorpay_signature: string;
  }) =>
    apiRequest<PaymentConfirmResponse>('/payments/confirm', {
      method: 'POST',
      body: payload,
    }),

  /** Releases held seat immediately on cancellation or bank failure. */
  failPayment: (providerOrderId: string, reason?: string) =>
    apiRequest<{ status: string; seat_released: boolean }>('/payments/fail', {
      method: 'POST',
      body: { provider_order_id: providerOrderId, reason: reason || 'cancelled_by_user' },
    }),

  confirmFestPassPayment: (payload: {
    provider_order_id: string;
    provider_payment_id: string;
    razorpay_signature: string;
  }) =>
    apiRequest<PaymentConfirmResponse>('/payments/fest-confirm', {
      method: 'POST',
      body: payload,
    }),

  failFestPassPayment: (providerOrderId: string, reason?: string) =>
    apiRequest<{ status: string; seat_released: boolean }>('/payments/fest-fail', {
      method: 'POST',
      body: { provider_order_id: providerOrderId, reason: reason || 'cancelled_by_user' },
    }),

  /** Authoritative payment status poll (used when connection drops mid-confirm). */
  getPaymentStatus: (providerOrderId: string) =>
    apiRequest<PaymentStatusOut>(`/payments/status${buildQuery({ provider_order_id: providerOrderId })}`),

  // Student-only Wallet endpoints (return 403 for faculty/college_admin/founder)
  getWalletTickets: () =>
    apiRequest<WalletTicketOut[]>('/wallet/tickets'),

  getWalletTransactions: () =>
    apiRequest<PaymentTransactionOut[]>('/wallet/transactions'),

  getMyRegistrations: () =>
    apiRequest<RegistrationOut[]>('/wallet/my-registrations'),
};
