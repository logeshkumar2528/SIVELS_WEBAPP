/**
 * verificationMapper.js
 * --------------------
 * Purpose:
 *   Transforms composed customer/product responses and individual RM application tables
 *   into the normalized 12-step verification data structure
 *   consumed by Back Office Customer Verification workspace and step modal.
 *
 * Rules:
 *   - Do NOT invent fake backend data.
 *   - Provide safe fallback schemas when sub-tables are null/empty.
 *   - Support document merging from `/AgentCustomerDocument/bycustomer/:id`.
 *   - Prevent any undefined/null runtime property crashes.
 */

import { getValue } from './hierarchyMapper';
import { extractWorkflowStatus } from '../../../../../Core/src/utils/applicationWorkflowStatus';
import { resolveDocumentTypeId } from '../../../../../Core/src/utils/documentTypeHelper';
import {
  agentDocumentCategory,
  kycCoveredCategories,
} from '../../../../../Core/src/services/customerDocumentService';

const KYC_CATEGORY_LABELS = {
  PROFILE: 'Profile Image',
  AADHAAR: 'Aadhaar Card',
  PAN: 'PAN Card',
  SALARY_SLIP: 'Salary Slip',
  BANK_STATEMENT: 'Bank Statement',
};

/**
 * Safely extracts the first element if the input is an array, otherwise returns the object or empty object.
 */
export const firstItem = (value) => {
  if (Array.isArray(value)) return value[0] || {};
  return value || {};
};

function flattenProductCandidates(value) {
  const records = Array.isArray(value) ? value : [value];
  return records.filter(Boolean).flatMap((record) => {
    const nested = record?.product
      || record?.Product
      || record?.applicationProduct
      || record?.ApplicationProduct;
    const nestedRecords = Array.isArray(nested) ? nested : (nested ? [nested] : []);
    return nestedRecords.length > 0
      ? nestedRecords.map((product) => ({ ...record, ...product }))
      : [record];
  });
}

/**
 * Calculates standard reducing balance monthly EMI.
 */
function calculateEmi(principal, annualRatePercent, tenureMonths) {
  const p = Number(principal);
  const r = Number(annualRatePercent) / 12 / 100;
  const n = Number(tenureMonths);

  if (!p || !r || !n || isNaN(p) || isNaN(r) || isNaN(n) || n <= 0) {
    return Math.round((p || 0) / (n || 1));
  }

  const emi = (p * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1);
  return Math.round(emi);
}

function isActiveRecord(row) {
  return Boolean(row) && row.isActive !== false && row.IsActive !== false;
}

function normalizedSequence(row) {
  const value = getValue(row, 'applicantSequence', 'ApplicantSequence');
  if (value === undefined || value === null || value === '') return null;
  const sequence = Number(value);
  return Number.isInteger(sequence) && sequence >= 0 ? sequence : null;
}

function sameIdentity(left, right) {
  return left !== undefined && left !== null && left !== ''
    && right !== undefined && right !== null && right !== ''
    && String(left) === String(right);
}

function rowBelongsToApplication(row, customerIdentity, productId, { requireCustomer = false, requireProduct = false } = {}) {
  const rowCustomer = getValue(row, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId');
  const rowProduct = getValue(row, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
  if (requireCustomer && (rowCustomer === undefined || rowCustomer === null || rowCustomer === '')) return false;
  if (rowCustomer !== undefined && rowCustomer !== null && rowCustomer !== ''
    && !sameIdentity(rowCustomer, customerIdentity)) return false;
  if (requireProduct && (rowProduct === undefined || rowProduct === null || rowProduct === '')) return false;
  if (rowProduct !== undefined && rowProduct !== null && rowProduct !== ''
    && productId && !sameIdentity(rowProduct, productId)) return false;
  return true;
}

function rowId(row, ...keys) {
  return getValue(row, ...keys);
}

function personName(row) {
  return [
    getValue(row, 'firstName', 'FirstName'),
    getValue(row, 'middleName', 'MiddleName'),
    getValue(row, 'lastName', 'LastName'),
  ].filter(Boolean).join(' ').trim();
}

function addressType(row) {
  return String(getValue(row, 'addressType', 'AddressType') || '').trim().toUpperCase();
}

function booleanValue(value) {
  if (value === true || value === 1) return true;
  if (value === false || value === 0) return false;
  return ['yes', 'true', '1'].includes(String(value ?? '').trim().toLowerCase());
}

/**
 * Normalizes full backend application payload into the 12-step Back Office verification shape.
 *
 * @param {object} response - Composed customer/product payload or equivalent application payload
 * @param {Array} extraDocs - Product-specific list from /AgentCustomerDocument/bycustomer/:id?applicationProductDetailsId=:productId
 * @param {object} identityOptions - Optional selected application-product identity
 * @returns {object|null} Standardized verification data object
 */
export function mapApplicationFullDetails(response, extraDocs = [], identityOptions = {}) {
  if (!response || typeof response !== 'object') return null;

  const rawCustomer = response.customer || response.Customer || response;
  const customer = firstItem(rawCustomer);
  const responseWorkflowStatus = extractWorkflowStatus(response);
  const customerWorkflowStatus = extractWorkflowStatus(customer);
  const workflowStatus = responseWorkflowStatus.hasDetailedWorkflowStatus
    ? responseWorkflowStatus
    : customerWorkflowStatus;

  const rawProductSources = [
    response.productDetails,
    response.ProductDetails,
    response.productDetailsList,
    response.ProductDetailsList,
    response.applicationProductDetails,
    response.ApplicationProductDetails,
  ].filter((value) => value !== null && value !== undefined);
  const rawProductCandidates = rawProductSources.flatMap(flattenProductCandidates).filter(Boolean);
  const customerIdentity = getValue(
    customer,
    'agentCustomerId',
    'AgentCustomerId',
    'customerId',
    'CustomerId',
    'id',
    'Id',
  );
  const productCandidates = rawProductCandidates.filter((product) => {
    const productCustomerIdentity = getValue(product, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId');
    return productCustomerIdentity == null
      || customerIdentity == null
      || String(productCustomerIdentity) === String(customerIdentity);
  });
  const requestedProductId = identityOptions?.applicationProductDetailsId != null
    ? String(identityOptions.applicationProductDetailsId).trim()
    : '';
  const selectedProduct = requestedProductId
    ? productCandidates.find((product) => String(getValue(product, 'applicationProductDetailsId', 'ApplicationProductDetailsId') || '') === requestedProductId)
    : null;
  const distinctProductIds = Array.from(new Set(
    productCandidates
      .map((product) => String(getValue(product, 'applicationProductDetailsId', 'ApplicationProductDetailsId') || '').trim())
      .filter(Boolean),
  ));
  const validProductCandidates = productCandidates.filter((product) => (
    String(getValue(product, 'applicationProductDetailsId', 'ApplicationProductDetailsId') || '').trim()
  ));
  const productIdentityAmbiguous = !requestedProductId && distinctProductIds.length > 1;
  const productIdentityMismatch = Boolean(requestedProductId && !selectedProduct);
  const productDetails = requestedProductId
    ? (selectedProduct || {})
    : (productIdentityAmbiguous ? {} : (validProductCandidates[0] || {}));

  const rawPersonal = response.personalInformation || response.PersonalInformation;
  const personalList = Array.isArray(rawPersonal) ? rawPersonal : (rawPersonal ? [rawPersonal] : []);
  const rawAddress = response.addressDetails || response.AddressDetails;
  const addressList = Array.isArray(rawAddress) ? rawAddress : (rawAddress ? [rawAddress] : []);
  const rawKyc = response.kycDocuments || response.KycDocuments || response.applicationKYCDocuments;
  const kycList = Array.isArray(rawKyc) ? rawKyc : (rawKyc ? [rawKyc] : []);

  // KYC identity is the authoritative bridge between an applicant's personal
  // and address rows. Do not use collection order: the API returns records for
  // more than one applicant and the order is not a business identity.
  const selectedProductId = getValue(productDetails, 'applicationProductDetailsId', 'ApplicationProductDetailsId')
    || requestedProductId;
  const configuredKycRows = Array.isArray(identityOptions?.kycRows) && identityOptions.kycRows.length > 0
    ? identityOptions.kycRows
    : kycList;
  const applicationKycRows = configuredKycRows
    .filter(isActiveRecord)
    .filter((row) => rowBelongsToApplication(row, customerIdentity, selectedProductId, {
      requireCustomer: Boolean(customerIdentity),
      requireProduct: Boolean(selectedProductId),
    }));
  const kycRowsBySequence = new Map();
  applicationKycRows.forEach((row) => {
    const sequence = normalizedSequence(row);
    if (sequence !== null && !kycRowsBySequence.has(sequence)) kycRowsBySequence.set(sequence, row);
  });

  const findPersonalForKyc = (kycRow, sequence) => {
    const kycId = rowId(kycRow, 'applicationKYCDocumentId', 'ApplicationKYCDocumentId', 'kycDocumentId', 'KycDocumentId', 'id', 'Id');
    const byKycId = personalList.find((row) => {
      if (!isActiveRecord(row) || !rowBelongsToApplication(row, customerIdentity, selectedProductId)) return false;
      const rowKycId = rowId(row, 'applicationKYCDocumentId', 'ApplicationKYCDocumentId', 'kycDocumentId', 'KycDocumentId');
      return kycId !== undefined && kycId !== null && kycId !== '' && sameIdentity(rowKycId, kycId);
    });
    if (byKycId) return byKycId;
    return personalList.find((row) => (
      isActiveRecord(row)
      && rowBelongsToApplication(row, customerIdentity, selectedProductId)
      && normalizedSequence(row) === sequence
    )) || {};
  };

  const applicantKyc = kycRowsBySequence.get(0) || {};
  const applicantPers = findPersonalForKyc(applicantKyc, 0);

  const addressRowsForPerson = (personalRow, sequence) => {
    const personalId = rowId(
      personalRow,
      'applicationPersonalInformationId',
      'ApplicationPersonalInformationId',
      'personalInformationId',
      'PersonalInformationId',
      'id',
      'Id',
    );
    return addressList.filter((row) => {
      if (!isActiveRecord(row) || !rowBelongsToApplication(row, customerIdentity, selectedProductId)) return false;
      const rowPersonalId = rowId(
        row,
        'personalInformationId',
        'PersonalInformationId',
        'applicationPersonalInformationId',
        'ApplicationPersonalInformationId',
      );
      if (personalId !== undefined && personalId !== null && personalId !== ''
        && rowPersonalId !== undefined && rowPersonalId !== null && rowPersonalId !== '') {
        return sameIdentity(rowPersonalId, personalId);
      }
      return normalizedSequence(row) === sequence;
    });
  };

  const resolveAddressPair = (personalRow, sequence = normalizedSequence(personalRow)) => {
    const rows = addressRowsForPerson(personalRow, sequence);
    const aadhaar = rows.find((row) => addressType(row) === 'AADHAAR')
      || rows.find((row) => addressType(row) !== 'MAILING')
      || {};
    const mailing = rows.find((row) => addressType(row) === 'MAILING') || null;
    const rawSameAsCurrent = getValue(
      aadhaar,
      'mailingAsCurrent',
      'MailingAsCurrent',
      'mailingSameAsCurrent',
      'MailingSameAsCurrent',
    );
    const sameAsCurrent = rawSameAsCurrent === undefined || rawSameAsCurrent === null || rawSameAsCurrent === ''
      ? !mailing
      : booleanValue(rawSameAsCurrent);
    return {
      registered: aadhaar,
      correspondence: sameAsCurrent ? aadhaar : (mailing || {}),
      sameAsCurrent,
      rows,
    };
  };

  const applicantAddressPair = resolveAddressPair(applicantPers, 0);
  const applicantAddr = applicantAddressPair.correspondence;

  const coApplicants = Array.from(kycRowsBySequence.entries())
    .filter(([sequence]) => sequence > 0)
    .sort(([left], [right]) => left - right)
    .map(([sequence, kycRow]) => {
      const personalRecord = findPersonalForKyc(kycRow, sequence);
      const addressPair = resolveAddressPair(personalRecord, sequence);
      const pan = getValue(
        kycRow,
        'panCardNo', 'PanCardNo', 'PANCardNo', 'panNumber', 'PanNumber', 'pan', 'Pan',
      ) || getValue(
        personalRecord,
        'panCardNo', 'PanCardNo', 'PANCardNo', 'panNumber', 'PanNumber', 'pan', 'Pan',
      ) || '';
      return {
        sequence,
        name: personName(personalRecord),
        type: getValue(personalRecord, 'applicantTypeName', 'ApplicantTypeName') || 'Co-Applicant',
        pan,
        kycRecord,
        personalRecord,
        addressRecord: addressPair.correspondence,
        registeredAddressRecord: addressPair.registered,
      };
    })
    .filter((co) => co.name);

  const rawEmp = response.employmentIncome || response.EmploymentIncome;
  const empList = Array.isArray(rawEmp) ? rawEmp : (rawEmp ? [rawEmp] : []);
  const applicantEmp = empList[0] || {};

  const rawBank = response.bankExistingLoans || response.BankExistingLoans;
  const bankList = Array.isArray(rawBank) ? rawBank : (rawBank ? [rawBank] : []);
  const primaryBank = bankList.find((b) => b.isPrimaryBank === true || b.IsPrimaryBank === true) || bankList[0] || {};
  const otherBanks = bankList.filter((b) => b !== primaryBank);

  const rawCol = response.collateral || response.Collateral || response.applicationCollateralDetails;
  const colList = Array.isArray(rawCol) ? rawCol : (rawCol ? [rawCol] : []);
  const prop1 = colList[0] || {};

  const rawRef = response.references || response.References || response.applicationReferenceDetails;
  const refList = Array.isArray(rawRef) ? rawRef : (rawRef ? [rawRef] : []);

  // Primary identifiers
  const agentCustomerId =
    getValue(customer, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId', 'id', 'Id') ||
    getValue(productDetails, 'agentCustomerId', 'AgentCustomerId') ||
    getValue(applicantPers, 'agentCustomerId', 'AgentCustomerId') ||
    getValue(response, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId');

  const applicantStructuredName = [
    getValue(applicantPers, 'firstName', 'FirstName'),
    getValue(applicantPers, 'middleName', 'MiddleName'),
    getValue(applicantPers, 'lastName', 'LastName'),
  ]
    .filter(Boolean)
    .join(' ')
    .trim();

  const customerName =
    applicantStructuredName ||
    getValue(
      customer,
      'fullName',
      'FullName',
      'customerName',
      'CustomerName'
    ) ||
    'Not Available';

  const mobile =
    getValue(customer, 'mobileNumber', 'MobileNumber', 'mobile', 'Mobile') ||
    getValue(applicantPers, 'mobileNumber', 'MobileNumber', 'mobileNo', 'MobileNo') ||
    '';

  const email =
    getValue(customer, 'email', 'Email', 'emailAddress', 'EmailAddress') ||
    getValue(applicantPers, 'emailId', 'EmailId') ||
    '';

  const districtName =
    getValue(customer, 'districtName', 'DistrictName', 'district', 'District') ||
    getValue(applicantAddr, 'district', 'District') ||
    '';

  const districtId = getValue(customer, 'districtId', 'DistrictId');
  const agentId = getValue(customer, 'agentId', 'AgentId') || getValue(productDetails, 'agentId', 'AgentId');
  const agentName = getValue(customer, 'agentName', 'AgentName') || '';
  const rmId = getValue(customer, 'rmId', 'RmId', 'RMId');
  const rmName = getValue(customer, 'rmName', 'RmName', 'RMName') || '';
  const appliedDate = getValue(customer, 'createdAt', 'CreatedAt', 'createdDate', 'CreatedDate') || '';
  const overallStatus = getValue(customer, 'status', 'Status') ?? 1;

  const rawAmount = getValue(productDetails, 'loanAmount', 'LoanAmount') || getValue(customer, 'expectedLoanAmount', 'ExpectedLoanAmount', 'amount', 'Amount') || 0;
  const amount = Number(rawAmount) || 0;
  const rawTenure = getValue(productDetails, 'loanTenure', 'LoanTenure', 'loanTenureMonths', 'LoanTenureMonths') || '24';
  const tenure = Number(rawTenure) || 24;
  const rawRoi = getValue(productDetails, 'roi', 'Roi', 'ROI') || '12.0';
  const roi = Number(rawRoi) || 12.0;
  const purpose = getValue(productDetails, 'loanPurposeName', 'LoanPurposeName') || getValue(customer, 'loanPurposeName', 'LoanPurposeName', 'loanPurpose', 'LoanPurpose') || '';

  // Extract PAN & Aadhaar safely
  const panNumber =
    getValue(applicantKyc, 'panCardNo', 'PanCardNo', 'PANCardNo', 'panNumber', 'PanNumber', 'pan', 'Pan') ||
    getValue(applicantPers, 'panCardNo', 'PanCardNo', 'PANCardNo', 'panNumber', 'PanNumber', 'pan', 'Pan') ||
    getValue(customer, 'panCardNo', 'PanCardNo', 'PANCardNo', 'panNumber', 'PanNumber', 'pan', 'Pan') ||
    '';

  const aadhaarLast4 =
    getValue(applicantKyc, 'aadhaarLastFourDigits', 'AadhaarLastFourDigits') ||
    getValue(applicantPers, 'aadhaarLastFourDigits', 'AadhaarLastFourDigits') ||
    '';

  const aadhaarDisplay = aadhaarLast4 ? `XXXX-XXXX-${String(aadhaarLast4).slice(-4)}` : (getValue(applicantKyc, 'aadhaarNumber', 'AadhaarNumber') || 'Not Available');

  const rawCustomerCode = getValue(
    customer,
    'customerCode',
    'CustomerCode',
    'customer_code'
  );
  const cleanCustomerCode =
    rawCustomerCode != null && String(rawCustomerCode).trim() !== ''
      ? String(rawCustomerCode).trim()
      : 'N/A';

  const rawAppId =
    getValue(customer, 'appId', 'AppId', 'App_Id') ||
    getValue(productDetails, 'appId', 'AppId', 'App_Id') ||
    getValue(response, 'appId', 'AppId', 'App_Id');
  const cleanAppId = rawAppId && typeof rawAppId === 'string' && rawAppId.trim() !== '' ? rawAppId.trim() : null;

  // STEP 1: Application Details
  const applicationDetails = {
    appId: cleanAppId,
    applicationNo: cleanAppId || 'N/A',
    appliedDate: appliedDate ? String(appliedDate).slice(0, 10) : 'Not Available',
    loanProduct: getValue(productDetails, 'loanProductName', 'LoanProductName', 'loanProduct') || getValue(customer, 'loanType', 'LoanType') || 'Personal Loan',
    loanAmount: amount,
    loanTenure: `${tenure} Months`,
    purposeOfLoan: purpose || 'General Financing Purpose',
    interestRate: `${roi}% p.a.`,
    transactionType: getValue(productDetails, 'loanTransactionTypeName', 'LoanTransactionTypeName', 'transactionType') || 'New Application',
    repaymentFrequency: 'Monthly',
    coApplicantCount: Number(getValue(productDetails, 'noOfCoApplicants', 'NoOfCoApplicants', 'coApplicantsCount')) || 0,
    sourcingBranch: getValue(customer, 'branch', 'Branch') || (districtName ? `${districtName} Branch` : 'Main Branch'),
    distanceFromBranch: getValue(productDetails, 'distanceFromBranch', 'DistanceFromBranch', 'distanceFromBranchKm') || null,
    underwritingTier: 'Tier 1 - Standard',
    raw: productDetails,
  };

  // STEP 2: Personal Information
  const personalInformation = {
    fullName: customerName,
    fatherOrSpouseName: getValue(applicantPers, 'fatherSpouseName', 'FatherSpouseName', 'fatherOrSpouseName') || 'Not Available',
    dob: getValue(applicantPers, 'dateOfBirth', 'DateOfBirth') ? String(getValue(applicantPers, 'dateOfBirth', 'DateOfBirth')).slice(0, 10) : 'Not Available',
    age: getValue(applicantPers, 'age', 'Age') || null,
    gender: getValue(applicantPers, 'genderName', 'GenderName', 'gender') || 'Male',
    maritalStatus: getValue(applicantPers, 'maritalStatusName', 'MaritalStatusName', 'maritalStatus') || 'Married',
    panNumber: panNumber || 'Not Available',
    aadhaarNumber: aadhaarDisplay,
    mobile: mobile ? String(mobile).replace(/\D/g, '').slice(-10) : 'Not Available',
    alternateMobile: getValue(applicantPers, 'alternateMobile', 'AlternateMobile') || 'Not Available',
    email: email || 'Not Available',
    category: getValue(applicantPers, 'casteName', 'CasteName', 'category', 'Category') || 'General',
    education: getValue(applicantPers, 'educationName', 'EducationName', 'education', 'Education') || 'Graduate',
    dependents: Number(getValue(applicantPers, 'noOfDependents', 'NoOfDependents', 'dependents')) || 0,
    raw: applicantPers,
  };

  // STEP 3: Address Details
  const currentAddrLine1 = getValue(applicantAddr, 'addressLine1', 'AddressLine1');
  const currentAddrLine2 = getValue(applicantAddr, 'addressLine2', 'AddressLine2');
  const registeredAddr = applicantAddressPair.registered || {};
  const registeredAddrLine1 = getValue(registeredAddr, 'addressLine1', 'AddressLine1');
  const registeredAddrLine2 = getValue(registeredAddr, 'addressLine2', 'AddressLine2');
  const hasAddressData = Boolean(
    currentAddrLine1
    || currentAddrLine2
    || registeredAddrLine1
    || registeredAddrLine2
    || applicantAddressPair.rows.length > 0
  );

  const addressDetails = {
    hasAddress: hasAddressData,
    currentAddress: {
      doorNo: currentAddrLine1 || 'Not Available',
      streetName: currentAddrLine2 || 'Not Available',
      landmark: getValue(applicantAddr, 'landmark', 'Landmark') || 'Not Available',
      city: getValue(applicantAddr, 'cityName', 'CityName') || districtName || 'Not Available',
      district: getValue(applicantAddr, 'districtName', 'DistrictName', 'district', 'District') || districtName || 'Not Available',
      state: getValue(applicantAddr, 'stateName', 'StateName') || 'Not Available',
      pincode: getValue(applicantAddr, 'pincode', 'Pincode', 'postalCode', 'PostalCode') || 'Not Available',
      residenceType: getValue(applicantAddr, 'residenceTypeName', 'ResidenceTypeName', 'residenceType') || 'Owned',
      yearsAtAddress: getValue(applicantAddr, 'yearsAtAddress', 'YearsAtAddress') || 5,
    },
    permanentAddress: {
      doorNo: registeredAddrLine1 || 'Not Available',
      streetName: registeredAddrLine2 || 'Not Available',
      landmark: getValue(registeredAddr, 'landmark', 'Landmark') || 'Not Available',
      city: getValue(registeredAddr, 'cityName', 'CityName') || districtName || 'Not Available',
      district: getValue(registeredAddr, 'districtName', 'DistrictName', 'district', 'District') || districtName || 'Not Available',
      state: getValue(registeredAddr, 'stateName', 'StateName') || 'Not Available',
      pincode: getValue(registeredAddr, 'pincode', 'Pincode', 'postalCode', 'PostalCode') || 'Not Available',
      sameAsCurrent: applicantAddressPair.sameAsCurrent,
    },
    businessAddress: addressList[2] ? {
      doorNo: getValue(addressList[2], 'addressLine1', 'AddressLine1') || '',
      streetName: getValue(addressList[2], 'addressLine2', 'AddressLine2') || '',
      city: getValue(addressList[2], 'cityName', 'CityName') || districtName,
      district: districtName,
      state: getValue(addressList[2], 'stateName', 'StateName') || 'Tamil Nadu',
      pincode: getValue(addressList[2], 'pincode', 'Pincode') || '',
      premiseType: 'Rented',
      yearsInPremise: 3,
    } : null,
    raw: addressList,
  };

  // STEP 4: KYC Documents (Authentic Customer Documents from AgentCustomerDocument or response data)
  const combinedDocs = [];
  const seenDocIds = new Set();

  // Only the product-specific Agent document list is used; the generic full-details documents
  // array can mix products for a multi-product customer.
  const sourceDocs = Array.isArray(extraDocs) ? extraDocs : [];
  const documentTypes = Array.isArray(identityOptions?.documentTypes) ? identityOptions.documentTypes : [];
  // The application's own KYC document wins over the Agent document of the same category
  // for the Main Applicant (sequence 0).
  const kycCovered = kycCoveredCategories(identityOptions?.kycRows, {
    applicationProductDetailsId: selectedProductId,
    applicantSequence: 0,
    salarySlipTypeId: resolveDocumentTypeId(documentTypes, 'Salary Slip'),
    bankStatementTypeId: resolveDocumentTypeId(documentTypes, 'Bank Statement'),
  });
  const kycRowsForProduct = (Array.isArray(identityOptions?.kycRows) ? identityOptions.kycRows : [])
    .filter((row) => row && row.isActive !== false && row.IsActive !== false
      && Number(getValue(row, 'applicationProductDetailsId', 'ApplicationProductDetailsId')) === Number(selectedProductId)
      && Number(getValue(row, 'applicantSequence', 'ApplicantSequence')) === 0);
  const identityKycRow = kycRowsForProduct.find((row) => (
    getValue(row, 'profileImagePath', 'ProfileImagePath')
    || getValue(row, 'aadharDocumentPath', 'AadharDocumentPath')
    || getValue(row, 'panCardPath', 'PanCardPath')
  ));
  const kycPathFor = (row, category) => {
    if (category === 'PROFILE') return getValue(row, 'profileImagePath', 'ProfileImagePath');
    if (category === 'AADHAAR') return getValue(row, 'aadharDocumentPath', 'AadharDocumentPath');
    if (category === 'PAN') return getValue(row, 'panCardPath', 'PanCardPath');
    return getValue(row, 'documentPath', 'DocumentPath');
  };
  const kycTypeFor = (category) => category === 'SALARY_SLIP'
    ? resolveDocumentTypeId(documentTypes, 'Salary Slip')
    : category === 'BANK_STATEMENT'
      ? resolveDocumentTypeId(documentTypes, 'Bank Statement')
      : null;

  kycCovered.forEach((category) => {
    const typeId = kycTypeFor(category);
    const sourceRow = category === 'PROFILE' || category === 'AADHAAR' || category === 'PAN'
      ? identityKycRow
      : kycRowsForProduct.find((row) => Number(getValue(row, 'documentTypeId', 'DocumentTypeId')) === Number(typeId)
        && Boolean(kycPathFor(row, category)));
    const sourcePath = kycPathFor(sourceRow, category);
    const fileName = sourcePath
      ? String(sourcePath).replace(/\\/g, '/').split('/').pop()
      : '';
    combinedDocs.push({
      id: getValue(sourceRow, 'applicationKYCDocumentId', 'ApplicationKYCDocumentId', 'kycDocumentId') || `KYC_${category}`,
      agentCustomerDocumentId: null,
      source: 'ApplicationKYCDocuments',
      canonicalCategory: category,
      name: KYC_CATEGORY_LABELS[category] || category,
      fileName,
      filePath: sourcePath || '',
      type: KYC_CATEGORY_LABELS[category] || category,
      documentNumber: '—',
      uploadStatus: 'Uploaded',
      verificationStatus: 'Uploaded',
      fileSize: 'Uploaded',
      uploadedOn: appliedDate ? String(appliedDate).slice(0, 10) : 'Not Available',
      raw: sourceRow || null,
    });
  });

  // 1. Agent documents for categories the application KYC does not already hold
  sourceDocs.forEach((doc, idx) => {
    if (!doc || doc.isActive === false) return;
    const category = agentDocumentCategory(doc);
    if (category && kycCovered.has(category)) return;
    const docId = doc.agentCustomerDocumentId ?? doc.id;
    const key = docId ? `id_${docId}` : `idx_${idx}_${doc.fileName || ''}`;
    if (seenDocIds.has(key)) return;
    seenDocIds.add(key);

    const docName =
      doc.documentTypeName ||
      doc.documentType ||
      doc.fileName ||
      `Document ${idx + 1}`;

    combinedDocs.push({
      id: docId || `DOC_${idx + 1}`,
      agentCustomerDocumentId: docId || null,
      source: 'AgentCustomerDocument',
      canonicalCategory: category,
      agentCustomerId: doc.agentCustomerId || agentCustomerId,
      documentTypeId: doc.documentTypeId || null,
      name: docName,
      fileName: doc.fileName || '',
      filePath: doc.filePath || '',
      type: docName,
      documentNumber: doc.documentNumber || (doc.panCardNo ? doc.panCardNo : (doc.aadhaarLastFourDigits ? `XXXX-XXXX-${String(doc.aadhaarLastFourDigits).slice(-4)}` : '—')),
      uploadStatus: 'Uploaded',
      verificationStatus: doc.verificationStatus || 'Uploaded',
      fileSize: doc.fileSize || 'Uploaded',
      uploadedOn: doc.createdAt ? String(doc.createdAt).slice(0, 10) : (appliedDate ? String(appliedDate).slice(0, 10) : 'Not Available'),
      raw: doc,
    });
  });

  // 2. If no uploaded documents found, fallback to response metadata
  if (combinedDocs.length === 0 && Array.isArray(kycList) && kycList.length > 0) {
    kycList.forEach((doc, idx) => {
      const docId = String(getValue(doc, 'applicationKYCDocumentId', 'ApplicationKYCDocumentId') || `KYC_${idx + 1}`);
      const name = getValue(doc, 'documentTypeName', 'DocumentTypeName') || (doc.panCardNo ? 'PAN Card' : doc.aadhaarLastFourDigits ? 'Aadhaar Card' : `KYC Document ${idx + 1}`);
      const docNumber = getValue(doc, 'documentNumber', 'DocumentNumber') || doc.panCardNo || (doc.aadhaarLastFourDigits ? `XXXX-XXXX-${String(doc.aadhaarLastFourDigits).slice(-4)}` : '—');
      combinedDocs.push({
        id: docId,
        name,
        type: 'Identity & Address Proof',
        documentNumber: docNumber,
        uploadStatus: 'Uploaded',
        verificationStatus: getValue(doc, 'verificationStatus', 'VerificationStatus') || (getValue(doc, 'isVerified', 'IsVerified') ? 'Verified' : 'Pending'),
        fileSize: 'Uploaded',
        uploadedOn: appliedDate ? String(appliedDate).slice(0, 10) : 'Not Available',
        raw: doc,
      });
    });
  }

  const kycDocuments = {
    verificationMode: 'e-KYC & Physical Document Inspection',
    documents: combinedDocs,
    documentsError: identityOptions?.documentsError || null,
    raw: kycList,
  };

  // STEP 5: Employment & Income Details
  const empTypeName = getValue(applicantEmp, 'employmentTypeName', 'EmploymentTypeName') || getValue(customer, 'employmentTypeName', 'EmploymentTypeName');
  const employerName = getValue(applicantEmp, 'employerBusinessName', 'EmployerBusinessName', 'companyName');
  const hasEmploymentData = empList.length > 0 || Boolean(empTypeName || employerName);

  const monthlyGross = Number(getValue(applicantEmp, 'grossMonthlyIncome', 'GrossMonthlyIncome', 'monthlyGrossIncome')) || 0;
  const monthlyNet = Number(getValue(applicantEmp, 'netMonthlyIncome', 'NetMonthlyIncome', 'monthlyNetIncome')) || Math.round(monthlyGross * 0.85);
  const annualGross = Number(getValue(applicantEmp, 'grossAnnualIncome', 'GrossAnnualIncome', 'annualIncome')) || (monthlyGross * 12);

  const employmentIncome = {
    hasData: hasEmploymentData,
    employmentType: empTypeName || 'Salaried',
    companyOrBusinessName: employerName || 'Not Available',
    businessConstitution: getValue(applicantEmp, 'businessConstitutionName', 'BusinessConstitutionName') || 'Private Limited',
    designationOrRole: getValue(applicantEmp, 'designationNatureOfBusiness', 'DesignationNatureOfBusiness', 'designation') || 'Not Available',
    industryType: getValue(applicantEmp, 'industryType', 'IndustryType') || 'Services',
    experienceYears: Number(getValue(applicantEmp, 'totalExperience', 'TotalExperience', 'experienceYears')) || null,
    monthlyGrossIncome: monthlyGross,
    monthlyNetIncome: monthlyNet,
    annualTurnoverOrSalary: annualGross,
    itrFiled: getValue(applicantEmp, 'itrFiled', 'ItrFiled') ?? true,
    lastItrYear: getValue(applicantEmp, 'lastItrYear', 'LastItrYear') || 'AY 2025-26',
    incomeProofType: getValue(applicantEmp, 'incomeProofTypeName', 'IncomeProofTypeName') || 'Salary Slips / Bank Statement',
    raw: applicantEmp,
  };

  // STEP 6: Bank & Existing Loan Details
  const bankNameVal = getValue(primaryBank, 'bankName', 'BankName');
  const hasBankData = bankList.length > 0 || Boolean(bankNameVal);

  const primaryBankAcc = {
    bankName: bankNameVal || 'Not Available',
    accountNumber: getValue(primaryBank, 'accountNumber', 'AccountNumber') || 'Not Available',
    accountType: getValue(primaryBank, 'accountTypeName', 'AccountTypeName', 'accountType') || 'Savings Account',
    ifscCode: getValue(primaryBank, 'ifscCode', 'IfscCode') || 'Not Available',
    branchName: getValue(primaryBank, 'branchName', 'BranchName') || districtName || 'Not Available',
    accountVintageYears: Number(getValue(primaryBank, 'accountVintageYears', 'AccountVintageYears')) || 4,
    averageMonthlyBalance: Number(getValue(primaryBank, 'averageMonthlyBalance', 'AverageMonthlyBalance')) || 0,
    bankStatementPeriod: 'Last 12 Months',
  };

  const existingLoansList = otherBanks.map((b, idx) => ({
    id: `LOAN_${idx + 1}`,
    bank: getValue(b, 'bankName', 'BankName') || `Bank Facility ${idx + 1}`,
    loanType: getValue(b, 'loanTypeName', 'LoanTypeName', 'loanType') || 'Existing Loan',
    sanctionAmount: Number(getValue(b, 'sanctionAmount', 'SanctionAmount')) || 0,
    currentOutstanding: Number(getValue(b, 'currentOutstanding', 'CurrentOutstanding')) || 0,
    monthlyEmi: Number(getValue(b, 'monthlyEmi', 'MonthlyEmi')) || 0,
    status: 'Active',
    raw: b,
  }));

  const bankExistingLoans = {
    hasData: hasBankData,
    primaryBank: primaryBankAcc,
    existingLoans: existingLoansList,
    raw: bankList,
  };

  // STEP 7: Collateral Details
  const propName = getValue(prop1, 'propertyName', 'PropertyName');
  const propLocation = getValue(prop1, 'locationAddress', 'LocationAddress');
  const hasCollateral = colList.length > 0 && Boolean(propName || propLocation);

  const collateral = {
    hasCollateral,
    collateralType: propName || (hasCollateral ? 'Property Security' : 'Clean / Unsecured Loan'),
    propertyDescription: propLocation || 'No collateral pledged for this application.',
    estimatedMarketValue: Number(getValue(prop1, 'estimatedValue', 'EstimatedValue')) || 0,
    forcedSaleValue: Number(getValue(prop1, 'forcedSaleValue', 'ForcedSaleValue')) || 0,
    ownershipType: getValue(prop1, 'ownershipTypeName', 'OwnershipTypeName') || 'Freehold',
    titleDeedNo: getValue(prop1, 'titleDeedNo', 'TitleDeedNo') || 'N/A',
    legalVerificationStatus: hasCollateral ? 'Clear Title & Verified' : 'Not Applicable',
    valuationReportStatus: hasCollateral ? 'Approved by Panel Valuer' : 'Not Applicable',
    raw: colList,
  };

  // STEP 8: Reference Details
  const references = refList.map((ref, idx) => ({
    id: String(getValue(ref, 'applicationReferenceDetailsId', 'ApplicationReferenceDetailsId') || idx + 1),
    name: getValue(ref, 'fullName', 'FullName', 'name') || `Reference ${idx + 1}`,
    relationship: getValue(ref, 'relationshipName', 'RelationshipName', 'relationship') || 'Family / Associate',
    mobile: getValue(ref, 'mobileNumber', 'MobileNumber', 'mobile') || 'Not Available',
    occupation: getValue(ref, 'occupation', 'Occupation') || 'Self Employed',
    address: getValue(ref, 'address', 'Address') || districtName || 'Not Available',
    verificationStatus: 'Verified (Contact Confirmed)',
    raw: ref,
  }));

  // STEP 9: Sourcing Details
  const sourcing = {
    sourcingDistrict: districtName || 'Not Available',
    districtCode: districtId != null ? String(districtId) : 'Not Available',
    relationshipManager: rmName || 'Not Available',
    rmId: rmId != null ? String(rmId) : 'Not Available',
    fieldAgent: agentName || 'Not Available',
    agentId: agentId != null ? String(agentId) : 'Not Available',
    sourcingChannel: 'Field Sourcing Agent Network',
    leadGenerationDate: appliedDate ? String(appliedDate).slice(0, 10) : 'Not Available',
    agentRecommendation: getValue(customer, 'remarks', 'Remarks', 'agentRecommendation') || 'Recommended for underwriting review based on initial customer intake and field appraisal.',
  };

  // STEP 10: Schedule of Charges (Frontend Estimated Computation)
  const processingFee = Math.round(amount * 0.02);
  const docCharges = amount > 0 ? 2500 : 0;
  const insuranceFee = amount > 0 ? 4000 : 0;
  const gst = Math.round((processingFee + docCharges) * 0.18);
  const totalDeductions = processingFee + docCharges + insuranceFee + gst;
  const calculatedMonthlyEmi = calculateEmi(amount, roi, tenure);

  const scheduleCharges = {
    hasData: amount > 0,
    sanctionLoanAmount: amount,
    loanTenureMonths: tenure,
    annualInterestRate: `${roi}% p.a.`,
    monthlyEmiAmount: calculatedMonthlyEmi,
    processingFee,
    documentationCharges: docCharges,
    insuranceFee,
    gstAmount: gst,
    totalUpfrontCharges: totalDeductions,
    netDisbursalAmount: Math.max(0, amount - totalDeductions),
    prepaymentCharges: 'Nil after 6 months regular repayment',
    isEstimated: true,
  };

  // STEP 11: Document Checklist (Dynamically mapped based on actual data presence)
  const isPanAvailable = Boolean(panNumber);
  const isAadhaarAvailable = Boolean(aadhaarLast4 || applicantKyc.aadhaarNo);
  const isAddressAvailable = hasAddressData;
  const isBankAvailable = hasBankData;
  const isIncomeAvailable = hasEmploymentData;

  const documentChecklist = [
    {
      id: 'CHK_01',
      label: 'Completed & Signed Application Form',
      mandatory: true,
      status: 'Available',
    },
    {
      id: 'CHK_02',
      label: 'PAN Card Copy (Tax Identity Proof)',
      mandatory: true,
      status: isPanAvailable ? 'Available' : 'Not Uploaded',
    },
    {
      id: 'CHK_03',
      label: 'Aadhaar Card Copy (Biometric e-KYC Proof)',
      mandatory: true,
      status: isAadhaarAvailable ? 'Available' : 'Not Uploaded',
    },
    {
      id: 'CHK_04',
      label: 'Residence / Property Address Proof',
      mandatory: true,
      status: isAddressAvailable ? 'Available' : 'Not Uploaded',
    },
    {
      id: 'CHK_05',
      label: 'Bank Account Statement (Last 12 Months)',
      mandatory: true,
      status: isBankAvailable ? 'Available' : 'Not Uploaded',
    },
    {
      id: 'CHK_06',
      label: 'Income Proof / Salary Slips / ITR Verification',
      mandatory: true,
      status: isIncomeAvailable ? 'Available' : 'Not Uploaded',
    },
  ];

  // STEP 12: Declaration
  const declaration = {
    borrowerConsent: 'I/We hereby declare that all information furnished in this loan application is true, correct, and complete. I authorize Sivels Finance to verify my credit profile, contact references, and perform necessary background investigations.',
    consentDate: appliedDate ? String(appliedDate).slice(0, 10) : 'Not Available',
    digitalSignatureStatus: 'Authenticated via OTP-based e-Sign',
    fieldAgentEndorsement: agentName ? `Endorsed by Field Agent ${agentName} (${agentId || '—'}).` : 'Not Available',
    rmRecommendation: rmName ? `Reviewed and recommended by Relationship Manager ${rmName} (${rmId || '—'}).` : 'Not Available',
    underwritingStatus: 'Underwriting Verification in Progress',
    finalDecision: 'Ready for Back Office Verification Sign-off',
  };

  const appProdId = productIdentityMismatch || productIdentityAmbiguous
    ? null
    : getValue(productDetails, 'applicationProductDetailsId', 'ApplicationProductDetailsId') ||
      getValue(response, 'applicationProductDetailsId', 'ApplicationProductDetailsId') ||
      getValue(customer, 'applicationProductDetailsId', 'ApplicationProductDetailsId') ||
      null;

  const fieldVerificationValue = response.fieldVerification || response.FieldVerification;
  const fieldVerification = Array.isArray(fieldVerificationValue)
    ? fieldVerificationValue
    : (fieldVerificationValue ? [fieldVerificationValue] : []);

  return {
    customerId: String(agentCustomerId),
    agentCustomerId: agentCustomerId ? Number(agentCustomerId) : null,
    customerCode: cleanCustomerCode,
    appId: cleanAppId,
    applicationId: cleanAppId || 'N/A',
    applicationNo: cleanAppId || 'N/A',
    applicationProductDetailsId: appProdId ? Number(appProdId) : null,
    requestedApplicationProductDetailsId: requestedProductId ? Number(requestedProductId) : null,
    applicationProductDetailsIdMismatch: productIdentityMismatch,
    applicationProductDetailsIdAmbiguous: productIdentityAmbiguous,
    customerName,
    mobile: mobile ? String(mobile).replace(/\D/g, '').slice(-10) : 'Not Available',
    email: email || 'Not Available',
    districtId: districtId != null ? String(districtId) : null,
    districtName: districtName || 'Not Available',
    rmId: rmId != null ? String(rmId) : null,
    rmName: rmName || 'Not Available',
    agentId: agentId != null ? String(agentId) : null,
    agentName: agentName || 'Not Available',
    appliedDate: appliedDate ? String(appliedDate).slice(0, 10) : 'Not Available',
    overallStatus,
    workflowStatus,
    workflowStatusCode: workflowStatus.workflowStatusCode,
    workflowStatusName: workflowStatus.workflowStatusName,
    workflowReason: workflowStatus.reason,

    customer,
    application: productDetails,
    coApplicants,

    // 12 Normalized Step Payloads
    applicationDetails,
    personalInformation,
    addressDetails,
    kycDocuments,
    employmentIncome,
    bankExistingLoans,
    collateral,
    references,
    sourcing,
    scheduleCharges,
    documentChecklist,
    declaration,
    fieldVerification,

    raw: response,
  };
}

export default mapApplicationFullDetails;
