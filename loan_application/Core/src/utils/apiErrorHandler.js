export function extractApiErrorMessage(error, fallback = '') {
  const data = error?.response?.data;
  const candidates = [
    typeof data === 'string' ? data : null,
    data?.message,
    data?.Message,
    data?.title,
    data?.Title,
    data?.reason,
    data?.Reason,
    error?.message,
  ];

  const message = candidates.find((value) => typeof value === 'string' && value.trim());
  return message ? message.trim() : fallback;
}

/**
 * Preserve structured backend validation details (for example failedChecks)
 * when callers need to show an actionable submission error.
 */
export function extractApiValidationMessage(error, fallback = '') {
  const message = extractApiErrorMessage(error, fallback);
  const data = error?.response?.data ?? error?.data;
  const failedChecks = Array.isArray(data?.failedChecks) ? data.failedChecks : [];
  const details = failedChecks
    .filter((check) => check && check.passed !== true)
    .map((check) => check.detail || check.label || check.code)
    .filter(Boolean)
    .map((detail) => String(detail).trim())
    .filter((detail, index, values) => values.indexOf(detail) === index);
  if (!details.length) return message;
  const suffix = details.join(' ');
  return message && message.includes(suffix) ? message : `${message}${message ? ' ' : ''}${suffix}`;
}

export const getApiErrorMessage = (error) => {
  if (!error?.response) {
    return { global: "Unable to connect to the server. Please try again." };
  }

  const status = error.response.status;
  const data = error.response.data;

  if (status === 401) {
    return { global: "Your session has expired. Please log in again." };
  }
  if (status === 403) {
    return { global: "You do not have permission to perform this action." };
  }
  if (status === 500) {
    return { global: "Something went wrong on the server. Please try again." };
  }
  if (status === 409) {
    return { global: extractApiErrorMessage(error, "A conflict occurred. This record might already exist.") };
  }
  if (status === 404) {
    return { global: extractApiErrorMessage(error, "The requested resource was not found.") };
  }
  if (status === 400) {
    if (data?.errors && typeof data.errors === 'object') {
      // It's an ASP.NET validation dictionary
      const fieldErrors = {};
      let hasFieldErrors = false;
      for (const [key, value] of Object.entries(data.errors)) {
        // camelCase the key
        const camelKey = key.charAt(0).toLowerCase() + key.slice(1);
        fieldErrors[camelKey] = Array.isArray(value) ? value[0] : value;
        hasFieldErrors = true;
      }
      
      return hasFieldErrors 
        ? { fields: fieldErrors, global: data?.title || "Please fix the validation errors." }
        : { global: extractApiErrorMessage(error, "Validation failed.") };
    }
    
    // Simple message
    return { global: extractApiErrorMessage(error, "Validation failed. Please check your input.") };
  }

  return { global: extractApiErrorMessage(error, "Unable to save customer. Please check the entered details.") };
};
