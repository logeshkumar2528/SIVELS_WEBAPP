import { apiFetch } from '../../../../Core/src/api/apiFetch';
import { API_BASE_URL } from '../../../../Core/src/api/apiConfig';
const API_BASE = API_BASE_URL;

function unwrap(data) {
  if (Array.isArray(data)) return data[0] || null;
  if (Array.isArray(data?.value)) return data.value[0] || null;
  if (Array.isArray(data?.items)) return data.items[0] || null;
  if (Array.isArray(data?.data)) return data.data[0] || null;
  return data || null;
}

function getApplicationId(record) {
  return record?.applicationId || record?.applicationNumber || record?.agentCustomerId || record?.customerId || '';
}

function normalizeProductDetailsId(value) {
  const normalized = String(value ?? '').trim();
  if (!normalized || !/^\d+$/.test(normalized) || Number(normalized) <= 0) return '';
  return String(Number(normalized));
}

export async function loadApplicationHeader(applicationId, applicationProductDetailsId = '') {
  const response = await apiFetch(`${API_BASE}/AgentAddCustomer/${encodeURIComponent(applicationId)}`);
  if (!response.ok) {
    const error = new Error(`Failed to load application (${response.status})`);
    error.status = response.status;
    throw error;
  }

  const customer = unwrap(await response.json());
  if (!customer) throw new Error('Application was not found');

  let agent = null;
  const agentId = customer.agentId || customer.AgentId;
  if (agentId) {
    const agentResponse = await apiFetch(`${API_BASE}/AgentMaster/${encodeURIComponent(agentId)}`);
    if (agentResponse.ok) agent = unwrap(await agentResponse.json());
  }

  const requestedProductId = normalizeProductDetailsId(applicationProductDetailsId);
  const recordProductId = normalizeProductDetailsId(
    customer.applicationProductDetailsId ||
      customer.ApplicationProductDetailsId ||
      customer.applicationProductDetails?.applicationProductDetailsId ||
      customer.applicationProductDetails?.ApplicationProductDetailsId ||
      customer.ApplicationProductDetails?.applicationProductDetailsId ||
      customer.ApplicationProductDetails?.ApplicationProductDetailsId,
  );

  if (applicationProductDetailsId && !requestedProductId) {
    throw new Error('A valid application product identity is required to open Field Verification.');
  }

  if (requestedProductId && recordProductId && requestedProductId !== recordProductId) {
    throw new Error('The selected application product does not match the application record. Please select the application again.');
  }

  return {
    applicationId: String(getApplicationId(customer) || applicationId),
    agentCustomerId: customer.agentCustomerId || customer.AgentCustomerId || '',
    fieldVerificationAgentCustomerId: customer.agentCustomerId || customer.AgentCustomerId || '',
    customerCode: customer.customerCode || customer.CustomerCode || '',
    agentId: agentId || '',
    customerName: customer.fullName || customer.FullName || customer.customerName || '',
    mobile: customer.mobileNumber || customer.MobileNumber || customer.mobile || '',
    email: customer.email || customer.Email || customer.emailAddress || '',
    agentName: customer.agentName || customer.AgentName || '',
    branch: customer.branch || customer.Branch || agent?.branch || agent?.Branch || '',
    createdDate: customer.createdAt || customer.CreatedAt || customer.createdDate || customer.CreatedDate || '',
    applicationNumber: customer.applicationNumber || customer.ApplicationNumber || '',
    loanType: customer.loanProductName || customer.loanPurposeName || customer.LoanPurposeName || customer.loanType || '',
    loanAmount: customer.expectedLoanAmount || customer.ExpectedLoanAmount || customer.loanAmount || customer.LoanAmount || '',
    applicationProductDetailsId: requestedProductId || recordProductId || '',
  };
}

// Field verification always works on one chosen application; it never guesses one from a list.
export function requireApplicationId(applicationId) {
  const normalized = String(applicationId ?? '').trim();
  if (!normalized || normalized === '__field-verification-loading__' || !/^\d+$/.test(normalized) || Number(normalized) <= 0) {
    throw new Error('Open Field Verification from an application in New Applications.');
  }
  return normalized;
}

export function requireApplicationProductDetailsId(applicationProductDetailsId) {
  const normalized = String(applicationProductDetailsId ?? '').trim();
  if (!normalized || !/^\d+$/.test(normalized) || Number(normalized) <= 0) {
    throw new Error('Select an application with a valid product identity before opening Field Verification.');
  }
  return String(Number(normalized));
}
