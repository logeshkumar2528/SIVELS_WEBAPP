import axiosInstance from '../../../../Core/src/api/axiosInstance';
import { backOfficeService } from '../../../back_office/src/back-office/api/backOfficeService';
import approvalDocumentService from '../../../../Core/src/features/approval-documents/services/approvalDocumentService';
import operationsApplicationService from './operationsApplicationService';
import operationsLoanBasicDetailsService from './operationsLoanBasicDetailsService';

const BASE_ENDPOINT = '/OperationsForeclosure';

function unwrap(payload) {
  const value = payload?.data ?? payload;
  return value?.value ?? value?.data ?? value?.result ?? value;
}

function unwrapRecord(payload) {
  const value = unwrap(payload);
  if (Array.isArray(value)) return value[0] || null;
  return value && typeof value === 'object' ? value : null;
}

function readValue(record, ...keys) {
  for (const key of keys) {
    if (record?.[key] !== undefined && record?.[key] !== null && record?.[key] !== '') return record[key];
  }
  return null;
}

function toRecords(value) {
  const source = value?.value ?? value?.data ?? value?.result ?? value;
  if (Array.isArray(source)) return source;
  if (Array.isArray(source?.items)) return source.items;
  if (Array.isArray(source?.records)) return source.records;
  return source && typeof source === 'object' ? [source] : [];
}

function sameIdentifier(left, right) {
  return left !== null
    && left !== undefined
    && right !== null
    && right !== undefined
    && String(left).trim() === String(right).trim();
}

function getProductName(product) {
  const nestedProduct = readValue(product, 'product', 'Product', 'loanProduct', 'LoanProduct', 'productMaster', 'ProductMaster');
  return readValue(
    product,
    'loanProductName',
    'LoanProductName',
    'productName',
    'ProductName',
    'name',
    'Name',
  ) || readValue(nestedProduct, 'loanProductName', 'LoanProductName', 'productName', 'ProductName', 'name', 'Name');
}

function getCustomerRecord(value) {
  const source = unwrapRecord(value);
  return source.application || source.Application || source.customer || source.Customer || source;
}

function formatAddressValue(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  if (typeof value !== 'object') return String(value);
  const fullAddress = readValue(value, 'fullAddress', 'FullAddress');
  if (fullAddress) return String(fullAddress);
  const parts = [
    readValue(value, 'addressLine1', 'AddressLine1', 'doorNo', 'DoorNo'),
    readValue(value, 'addressLine2', 'AddressLine2', 'streetName', 'StreetName'),
    readValue(value, 'landmark', 'Landmark'),
    readValue(value, 'city', 'City', 'district', 'District'),
    readValue(value, 'state', 'State'),
    readValue(value, 'pincode', 'Pincode', 'pinCode', 'PinCode'),
  ];
  return parts.filter((part) => part !== null && part !== undefined && String(part).trim() !== '').join(', ') || null;
}

function getCustomerAddress(customer) {
  const directAddress = readValue(
    customer,
    'registeredAddress',
    'RegisteredAddress',
    'customerAddress',
    'CustomerAddress',
    'address',
    'Address',
    'permanentAddress',
    'PermanentAddress',
    'currentAddress',
    'CurrentAddress',
  );
  const formattedDirectAddress = formatAddressValue(directAddress);
  if (formattedDirectAddress) return formattedDirectAddress;

  const addresses = readValue(customer, 'addresses', 'Addresses');
  if (Array.isArray(addresses) && addresses.length) {
    const preferredAddress = addresses.find((address) => String(readValue(address, 'addressType', 'AddressType', 'type', 'Type') || '').toLowerCase().includes('permanent'))
      || addresses.find((address) => String(readValue(address, 'addressType', 'AddressType', 'type', 'Type') || '').toLowerCase().includes('current'))
      || addresses[0];
    const formattedAddress = formatAddressValue(preferredAddress);
    if (formattedAddress) return formattedAddress;
  }

  return [
    formatAddressValue(readValue(customer, 'permanentAddress', 'PermanentAddress', 'currentAddress', 'CurrentAddress')),
    readValue(customer, 'permanentCity', 'PermanentCity', 'currentCity', 'CurrentCity', 'city', 'City'),
    readValue(customer, 'permanentState', 'PermanentState', 'currentState', 'CurrentState', 'state', 'State'),
    readValue(customer, 'permanentPinCode', 'PermanentPinCode', 'currentPinCode', 'CurrentPinCode', 'pinCode', 'PinCode'),
  ].filter((part) => part !== null && part !== undefined && String(part).trim() !== '').join(', ') || null;
}

/**
 * Resolve a queue row against the customer, product-details and loan-identifier
 * APIs. A calculation is allowed only when the customer and selected product
 * identifiers are confirmed to belong together.
 */
export async function resolveForeclosureLoanIdentity(agentCustomerId, applicationProductDetailsId) {
  if (!agentCustomerId || applicationProductDetailsId == null || String(applicationProductDetailsId).trim() === '') {
    return {
      identityStatus: 'incomplete',
      identityError: 'Customer and product context are required.',
    };
  }

  const [customerResult, productResult, identifierResult] = await Promise.allSettled([
    operationsApplicationService.getApplicationById(agentCustomerId),
    backOfficeService.getApplicationProductDetailsByCustomer(agentCustomerId),
    approvalDocumentService.getLoanIdentifierByCustomer(agentCustomerId),
  ]);

  const customer = customerResult.status === 'fulfilled' ? getCustomerRecord(customerResult.value) : null;
  const productRecords = productResult.status === 'fulfilled' ? toRecords(productResult.value) : [];
  const identifier = identifierResult.status === 'fulfilled' ? unwrapRecord(identifierResult.value) : null;
  const customerId = readValue(customer, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId');
  const customerMatches = sameIdentifier(customerId, agentCustomerId);
  const matchingProduct = productRecords.find((product) => sameIdentifier(
    readValue(product, 'applicationProductDetailsId', 'ApplicationProductDetailsId', 'productId', 'ProductId'),
    applicationProductDetailsId,
  ));
  const customerProductRecords = toRecords(readValue(customer, 'applicationProductDetails', 'ApplicationProductDetails', 'products', 'Products'));
  const matchingCustomerProduct = customerProductRecords.find((product) => sameIdentifier(
    readValue(product, 'applicationProductDetailsId', 'ApplicationProductDetailsId', 'productId', 'ProductId'),
    applicationProductDetailsId,
  ));
  const directCustomerProductId = readValue(customer, 'applicationProductDetailsId', 'ApplicationProductDetailsId', 'productId', 'ProductId');
  const customerProductId = directCustomerProductId ?? readValue(matchingCustomerProduct, 'applicationProductDetailsId', 'ApplicationProductDetailsId', 'productId', 'ProductId');
  const productMatches = Boolean(matchingProduct || matchingCustomerProduct || sameIdentifier(customerProductId, applicationProductDetailsId));
  const identifierProductId = readValue(identifier, 'applicationProductDetailsId', 'ApplicationProductDetailsId', 'productId', 'ProductId');
  const identifierMatches = identifierProductId == null || sameIdentifier(identifierProductId, applicationProductDetailsId);
  const customerProduct = matchingCustomerProduct || customer;
  const loanAccountNumber = readValue(
    customerProduct,
    'loanAccountNumber',
    'LoanAccountNumber',
  ) || readValue(matchingProduct, 'loanAccountNumber', 'LoanAccountNumber') || readValue(identifier, 'loanAccountNumber', 'LoanAccountNumber');
  const customerName = readValue(customer, 'fullName', 'FullName', 'name', 'Name', 'customerName', 'CustomerName');
  const customerCode = readValue(customer, 'customerCode', 'CustomerCode');
  const customerAddress = getCustomerAddress(customer);
  const contactNumber = readValue(
    customer,
    'mobileNumber',
    'MobileNumber',
    'contactNumber',
    'ContactNumber',
    'phoneNumber',
    'PhoneNumber',
    'mobile',
    'Mobile',
    'phone',
    'Phone',
    'contactNo',
    'ContactNo',
  );
  const profileImagePath = readValue(customer, 'profileImagePath', 'ProfileImagePath');
  const loanProductName = getProductName(matchingProduct)
    || getProductName(matchingCustomerProduct)
    || readValue(customer, 'loanProductName', 'LoanProductName', 'productName', 'ProductName');

  let identityStatus = 'verified';
  let identityError = '';
  if (customerResult.status !== 'fulfilled') {
    identityStatus = 'unverified';
    identityError = 'The customer application could not be verified.';
  } else if (!customerMatches) {
    identityStatus = 'customer-mismatch';
    identityError = 'The selected customer does not match the customer returned by the application API.';
  } else if (!productMatches || !identifierMatches) {
    identityStatus = 'product-mismatch';
    identityError = 'The selected product does not match the customer application or loan identifier.';
  } else if (productResult.status !== 'fulfilled' || !matchingProduct && !matchingCustomerProduct && customerProductId == null) {
    identityStatus = 'unverified';
    identityError = 'The selected application product could not be verified.';
  }

  return {
    identityStatus,
    identityError,
    customerName,
    customerCode,
    customerAddress,
    contactNumber,
    profileImagePath,
    loanAccountNumber,
    loanProductName,
    agentCustomerId: String(agentCustomerId),
    applicationProductDetailsId,
  };
}

function readBackendMessage(data) {
  if (data == null) return '';
  if (typeof data === 'string') return data.trim();
  // Approve gate and other BE envelopes: { message: { message: "..." } }
  const nested = data?.message?.message ?? data?.Message?.message ?? data?.Message?.Message;
  if (typeof nested === 'string' && nested.trim()) return nested.trim();
  const direct = data?.message ?? data?.Message ?? data?.title ?? data?.Title ?? data?.error ?? data?.Error;
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  if (direct && typeof direct === 'object') {
    const inner = direct.message ?? direct.Message;
    if (typeof inner === 'string' && inner.trim()) return inner.trim();
  }
  return '';
}

export function getForeclosureApiErrorMessage(error, fallback = 'Unable to complete the foreclosure request.') {
  const status = error?.response?.status;
  const data = error?.response?.data;
  const backendMessage = readBackendMessage(data);

  if (status === 400) return backendMessage || 'Validation failed. Please check the foreclosure inputs.';
  if (status === 401) return backendMessage || 'Session expired. Please sign in again.';
  if (status === 403) return backendMessage || 'You do not have access to this foreclosure action.';
  if (status === 404) return backendMessage || 'The foreclosure record was not found.';
  if (status === 500) return backendMessage || 'Server error. Please try again later.';
  if (error?.request && !error?.response) return 'Network error. Please check your connection.';
  return backendMessage || error?.message || fallback;
}

const operationsForeclosureService = {
  async getDisbursementDate(agentCustomerId, applicationProductDetailsId) {
    const records = await operationsLoanBasicDetailsService.getDisbursementsByCustomer(agentCustomerId);
    const matchingRecords = records.filter((record) => (
      record
      && record.isActive !== false
      && record.IsActive !== false
      && sameIdentifier(
        readValue(record, 'applicationProductDetailsId', 'ApplicationProductDetailsId'),
        applicationProductDetailsId,
      )
    ));
    const dates = [...new Set(matchingRecords
      .map((record) => readValue(record, 'disbursementDate', 'DisbursementDate'))
      .filter((value) => value !== null && value !== undefined && String(value).trim() !== '')
      .map((value) => String(value)))];

    // Do not invent a business rule for multiple distinct disbursements.
    return dates.length === 1 ? dates[0] : null;
  },

  async preview({ agentCustomerId, applicationProductDetailsId, foreclosureDate }) {
    const response = await axiosInstance.get(`${BASE_ENDPOINT}/preview`, {
      params: {
        agentCustomerId,
        applicationProductDetailsId,
        foreclosureDate,
      },
    });
    return unwrapRecord(response);
  },

  async calculate(payload) {
    const response = await axiosInstance.post(`${BASE_ENDPOINT}/calculate`, payload);
    return unwrapRecord(response) || unwrap(response);
  },

  async update(operationsForeclosureCalculationId, payload) {
    const response = await axiosInstance.put(
      `${BASE_ENDPOINT}/${encodeURIComponent(operationsForeclosureCalculationId)}`,
      payload,
    );
    return unwrapRecord(response) || unwrap(response);
  },

  async getByCustomer(agentCustomerId, applicationProductDetailsId) {
    try {
      const response = await axiosInstance.get(
        `${BASE_ENDPOINT}/by-customer/${encodeURIComponent(agentCustomerId)}`,
        { params: { applicationProductDetailsId } },
      );
      return unwrapRecord(response);
    } catch (error) {
      if (error?.response?.status === 404) return null;
      throw error;
    }
  },

  async getById(operationsForeclosureCalculationId) {
    const response = await axiosInstance.get(
      `${BASE_ENDPOINT}/${encodeURIComponent(operationsForeclosureCalculationId)}`,
    );
    return unwrapRecord(response);
  },
};

export default operationsForeclosureService;
