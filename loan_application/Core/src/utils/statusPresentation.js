const STATUS_VARIANTS = Object.freeze({
  NEW: 'new',
  RECEIVED: 'new',
  NEW_APPLICATION: 'new',
  PENDING: 'pending',
  BACK_OFFICE_VERIFICATION_PENDING: 'pending',
  CREDIT_MANAGER_APPROVAL_PENDING: 'pending',
  CREDIT_HEAD_APPROVAL_PENDING: 'pending',
  AWAITING_ACTION: 'pending',
  IN_PROGRESS: 'progress',
  UNDER_REVIEW: 'progress',
  BACK_OFFICE_VERIFICATION_IN_PROGRESS: 'progress',
  CHECKER_IN_PROGRESS: 'progress',
  CHECKER_VERIFICATION_IN_PROGRESS: 'progress',
  CREDIT_MANAGER_REVIEW_IN_PROGRESS: 'progress',
  CREDIT_HEAD_REVIEW_IN_PROGRESS: 'progress',
  MAKER_VERIFICATION_IN_PROGRESS: 'progress',
  SUBMITTED: 'submitted',
  SUBMITTED_TO_CHECKER: 'submitted',
  RESUBMITTED_TO_CHECKER: 'submitted',
  LOGGED_TO_HO: 'submitted',
  APPROVED: 'approved',
  VERIFIED: 'approved',
  SUCCESSFUL: 'approved',
  CHECKER_APPROVED: 'approved',
  CREDIT_MANAGER_APPROVED: 'approved',
  CREDIT_HEAD_APPROVED: 'approved',
  SETTLEMENT_PENDING: 'approved',
  SETTLEMENT_RECORDED: 'approved',
  SETTLEMENT_VERIFIED: 'approved',
  CLOSED: 'closed',
  COMPLETED: 'closed',
  RETURNED: 'returned',
  RETURNED_TO_MAKER: 'returned',
  RETURNED_TO_RM: 'returned',
  FURTHER_DISBURSEMENT_RETURNED: 'returned',
  REJECTED: 'rejected',
  APPLICATION_REJECTED: 'rejected',
  FAILED: 'rejected',
  DRAFT: 'draft',
  NOT_STARTED: 'draft',
  PREVIEWED: 'draft',
  LOAN_DISBURSEMENT: 'disbursed',
  LOAN_ACTIVATED: 'disbursed',
  DISBURSED: 'disbursed',
  CANCELLED: 'cancelled',
  ACTIVE: 'active',
  INACTIVE: 'inactive',
});

function normalizeStatus(value) {
  return String(value ?? '').trim().toUpperCase().replace(/[\s-]+/g, '_');
}

/**
 * Presentation-only mapping for backend status codes. It never changes the
 * status value, label, workflow transition, permission or API payload.
 */
export function getSivelsStatusVariant(value) {
  return STATUS_VARIANTS[normalizeStatus(value)] || 'draft';
}

export function getSivelsStatusClassName(value) {
  return `status-badge--${getSivelsStatusVariant(value)}`;
}
