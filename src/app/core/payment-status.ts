import { HospitalPaymentStatus, PractitionerPaymentStatus, ShiftStatus } from './models';

export type Tone = 'success' | 'info' | 'warn' | 'danger' | 'neutral';
export interface StatusMeta {
  label: string;
  hint: string;
  tone: Tone;
}

export const PRACTITIONER_PAYMENT_META: Record<PractitionerPaymentStatus, StatusMeta> = {
  ESCROW_FUNDED: { label: 'Escrow funded', hint: 'Shift confirmed — the hospital’s funds are locked safely.', tone: 'info' },
  PENDING_CHECKOUT: { label: 'Pending checkout', hint: 'On duty — awaiting reception QR / arrival-code checkout.', tone: 'warn' },
  PROCESSING_PAYOUT: { label: 'Processing payout', hint: 'Checkout verified — your transfer has been initiated.', tone: 'info' },
  PAID_SAME_DAY: { label: 'Paid same day', hint: 'Settled to your bank / UPI.', tone: 'success' },
  ON_HOLD_DISPUTE: { label: 'On hold', hint: 'Flagged for an attendance / timing review.', tone: 'danger' },
};

export const HOSPITAL_PAYMENT_META: Record<HospitalPaymentStatus, StatusMeta> = {
  UNPAID_DRAFT: { label: 'Unpaid draft', hint: 'Fund this shift to confirm the booking.', tone: 'neutral' },
  ESCROW_LOCKED: { label: 'Escrow locked', hint: 'Payment received and held in escrow.', tone: 'info' },
  RELEASED_TO_STAFF: { label: 'Released to staff', hint: 'Shift completed — GST invoice available.', tone: 'success' },
  REFUNDED_CANCELLED: { label: 'Refunded', hint: 'Shift cancelled within the free policy window.', tone: 'neutral' },
};

export const SHIFT_STATUS_META: Record<ShiftStatus, StatusMeta> = {
  OPEN: { label: 'Open', hint: '', tone: 'info' },
  CONFIRMED: { label: 'Confirmed', hint: '', tone: 'info' },
  IN_PROGRESS: { label: 'In progress', hint: '', tone: 'warn' },
  COMPLETED: { label: 'Completed', hint: '', tone: 'success' },
  CANCELLED: { label: 'Cancelled', hint: '', tone: 'neutral' },
  NO_SHOW: { label: 'No-show', hint: '', tone: 'danger' },
};
