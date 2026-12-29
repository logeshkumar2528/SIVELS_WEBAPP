/**
 * SectionReviewBar.jsx
 * --------------------
 * Edit / Approve / Reject bar shown at the top of every section in the Credit Manager workspace.
 * Approve is blocked while the section is flagged or a Back Office resolution awaits review.
 */

import React from 'react';
import iconMap from '../../../back_office/src/back-office/config/iconMap';

export default function SectionReviewBar({
  section,
  status,
  flagCount,
  awaitingReviewCount = 0,
  isEditing,
  canEdit,
  hideEdit = false,
  compact = false,
  onToggleEdit,
  onApprove,
  onUnapprove,
  onReject,
  onClearFlags,
  hideStatus = false,
  hideApprovalActions = false,
  hideApprovalCheckbox = false,
  useApprovalCheckbox = false,
  hideReject = false,
  iconOnlyReject = false,
}) {
  const CheckCircleIcon = iconMap['CheckCircle'];
  const XCircleIcon = iconMap['XCircle'];
  const isApproved = status === 'APPROVED';
  const isFlagged = status === 'FLAGGED';
  const approveBlockedTitle = isFlagged
    ? 'Clear this section’s flags before approving it.'
    : awaitingReviewCount > 0
      ? 'Accept or reject the Back Office resolution for this section first.'
      : undefined;

  const actionsMarkup = canEdit && (
    <div className="cm-section-bar-actions">
      {status && !hideStatus && (
        <span className={`cm-step-status cm-step-status--${status.toLowerCase()}`}>
          {isApproved ? '✓ Approved' : '⚑ Rejected'}
        </span>
      )}
      {!hideApprovalActions && !useApprovalCheckbox && (isApproved ? (
        <button type="button" className="stc-btn-doc stc-btn-doc--outline" onClick={onUnapprove}>
          <span>Undo Approval</span>
        </button>
      ) : (
        <button
          type="button"
          className="stc-btn-doc cm-btn-approve"
          onClick={onApprove}
          disabled={!!approveBlockedTitle}
          title={approveBlockedTitle}
        >
          {CheckCircleIcon && <CheckCircleIcon size={14} />}
          <span>Approve</span>
        </button>
      ))}
      {!hideApprovalCheckbox && useApprovalCheckbox && (
        <label className="cm-section-approval-checkbox-label">
          <input
            type="checkbox"
            className="cm-section-approval-checkbox"
            checked={isApproved}
            disabled={!canEdit || !isEditing || isFlagged || (!isApproved && Boolean(approveBlockedTitle))}
            onChange={(event) => (event.target.checked ? onApprove() : onUnapprove())}
            aria-label={isApproved ? 'Unapprove section' : 'Approve section'}
          />
          <span>{isApproved ? 'Approved' : 'Approve'}</span>
        </label>
      )}
      {isFlagged && (
        <button type="button" className="stc-btn-doc stc-btn-doc--outline" onClick={onClearFlags}>
          <span>Clear Flags</span>
        </button>
      )}
      {!hideEdit && <button
          type="button"
          className={`stc-btn-doc ${isEditing ? 'stc-btn-doc--primary' : 'stc-btn-doc--outline'}`}
          onClick={onToggleEdit}
        >
          <span>{isEditing ? 'Done Editing' : 'Edit'}</span>
        </button>}
      {!hideReject && <button type="button" className={`stc-btn-doc cm-btn-reject${iconOnlyReject ? ' cm-btn-reject--icon' : ''}`} onClick={onReject} title={iconOnlyReject ? 'Reject' : undefined} aria-label={iconOnlyReject ? 'Reject' : undefined}>
        {XCircleIcon && <XCircleIcon size={14} />}
        {!iconOnlyReject && <span>{isFlagged ? 'Add Flag' : 'Reject'}</span>}
      </button>}
    </div>
  );

  if (compact) {
    return actionsMarkup || (!hideStatus && status ? (
      <span className={`cm-step-status cm-step-status--${status.toLowerCase()}`}>
        {isApproved ? '✓ Approved' : '⚑ Rejected'}
      </span>
    ) : null);
  }

  return (
    <div className={`cm-section-bar${isEditing ? ' is-editing' : ''}`}>
      <div className="cm-section-bar-info">
        <span className="cm-section-bar-num">{section.visibleNum}</span>
        <div>
          <strong>{section.title}</strong>
          <span>
            {isEditing
              ? 'Editing — your changes are saved with the section’s own Save buttons.'
              : isFlagged
                ? `${flagCount} flag${flagCount === 1 ? '' : 's'} for the Back Office`
                : awaitingReviewCount > 0
                  ? `${awaitingReviewCount} Back Office resolution${awaitingReviewCount === 1 ? '' : 's'} to review below`
                  : isApproved
                    ? 'Approved by you'
                    : useApprovalCheckbox && hideReject
                      ? 'Review this section, then use the approval checkbox.'
                      : 'Review this section, then approve or reject it.'}
          </span>
        </div>
        {status && (
          <span className={`cm-step-status cm-step-status--${status.toLowerCase()}`}>
            {isApproved ? '✓ Approved' : '⚑ Rejected'}
          </span>
        )}
      </div>

      {actionsMarkup}
    </div>
  );
}
