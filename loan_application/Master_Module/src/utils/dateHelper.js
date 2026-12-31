/**
 * Formats timestamps in Indian Standard Time (Asia/Kolkata).
 * Example: "04/09/2026 04:15 PM"
 */
export {
  formatDate,
  formatDdMmYyyy,
  formatTime,
  formatDateTimeSlash as formatDateTime,
  formatDateTime as formatDateTimeFriendly,
  toIstDateInput,
  getDateTimestamp,
  getIstTodayDateString,
  normalizeDateOfBirth,
} from '../../../Core/src/utils/dateHelper';
