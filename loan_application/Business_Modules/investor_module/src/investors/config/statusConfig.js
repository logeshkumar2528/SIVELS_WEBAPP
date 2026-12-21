/**
 * statusConfig.js
 * Status badge configurations for the Investors module.
 */

export const STATUS_CONFIG = {
  Active: {
    label: 'Active',
    textVar: 'var(--sivels-status-active-text)',
    bgVar: 'var(--sivels-status-active-bg)',
    borderVar: 'var(--sivels-status-active-border)',
  },
  'Up to Date': {
    label: 'Up to Date',
    textVar: 'var(--sivels-status-approved-text)',
    bgVar: 'var(--sivels-status-approved-bg)',
    borderVar: 'var(--sivels-status-approved-border)',
  },
  Completed: {
    label: 'Completed',
    textVar: 'var(--sivels-status-closed-text)',
    bgVar: 'var(--sivels-status-closed-bg)',
    borderVar: 'var(--sivels-status-closed-border)',
  },
  Pending: {
    label: 'Pending',
    textVar: 'var(--sivels-status-pending-text)',
    bgVar: 'var(--sivels-status-pending-bg)',
    borderVar: 'var(--sivels-status-pending-border)',
  },
  Closed: {
    label: 'Closed',
    textVar: 'var(--sivels-status-closed-text)',
    bgVar: 'var(--sivels-status-closed-bg)',
    borderVar: 'var(--sivels-status-closed-border)',
  },
};

export default STATUS_CONFIG;
