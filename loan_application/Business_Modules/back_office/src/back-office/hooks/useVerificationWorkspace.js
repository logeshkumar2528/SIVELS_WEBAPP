/**
 * useVerificationWorkspace.js
 * --------------------
 * Purpose:
 *   React hook for retrieving and hydrating the 12-step application verification payload
 *   for a given customer ID in the Back Office workspace.
 *
 * Capabilities:
 *   - Fetches the customer and product-detail records independently.
 *   - Fetches uploaded documents from `/AgentCustomerDocument/bycustomer/:agentCustomerId?applicationProductDetailsId=:id`
 *     for the selected (or resolved) product only.
 *   - Normalizes the composed customer/product payload through verificationMapper.
 *   - Provides reactive loading, error, verificationData, and refetch states.
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import backOfficeService from '../api/backOfficeService';
import { mapApplicationFullDetails } from '../mappers/verificationMapper';

const readValue = (row, ...keys) => {
  if (!row || typeof row !== 'object') return undefined;
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null && row[key] !== '') return row[key];
  }
  return undefined;
};

const sameId = (a, b) => a != null && b != null && String(a).trim() === String(b).trim();

const toList = (value) => {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  const nested = value.data ?? value.value ?? value.result;
  if (Array.isArray(nested)) return nested;
  return [value];
};

/**
 * Walk the authoritative FK chain to resolve Employment & Income rows for the application:
 *   ApplicationProductDetails (applicationProductDetailsId)
 *     <- ApplicationKYCDocuments (kycDocumentId, applicantSequence)
 *       <- ApplicationPersonalInformation (personalInformationId, applicationKYCDocumentId)
 *         <- ApplicationAddressDetails (ALL addresses for that personalInformationId)
 *           <- ApplicationEmploymentIncomeDetails (applicationAddressDetailsId)
 */
function resolveCustomerEmployment({
  allEmployment,
  allAddresses,
  allPersonalInfo,
  allKycDocs,
  productRecord,
  requestedProductId,
}) {
  const isActive = (row) => row && row.isActive !== false && row.IsActive !== false;

  // 1. Determine target applicationProductDetailsId(s)
  const productIds = new Set();
  if (requestedProductId) {
    productIds.add(String(requestedProductId).trim());
  } else {
    toList(productRecord).forEach((p) => {
      const id = readValue(p, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
      if (id != null) productIds.add(String(id).trim());
    });
  }

  // 2. KYC docs for target product(s) -> map kycDocumentId -> applicantSequence
  const kycSeqById = new Map();
  allKycDocs.forEach((k) => {
    if (!isActive(k)) return;
    const prodId = readValue(k, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
    if (productIds.size > 0 && (prodId == null || !productIds.has(String(prodId).trim()))) return;
    const kycId = readValue(
      k,
      'applicationKYCDocumentId',
      'ApplicationKYCDocumentId',
      'kycDocumentId',
      'KycDocumentId',
      'id',
      'Id'
    );
    if (kycId == null) return;
    const seq = Number(readValue(k, 'applicantSequence', 'ApplicantSequence') ?? 0);
    kycSeqById.set(String(kycId).trim(), Number.isFinite(seq) ? seq : 0);
  });

  // 3. Personal info linked to those KYC docs -> map personalInformationId -> applicantSequence
  const personalSeqById = new Map();
  allPersonalInfo.forEach((p) => {
    if (!isActive(p)) return;
    const kycId = readValue(
      p,
      'applicationKYCDocumentId',
      'ApplicationKYCDocumentId',
      'kycDocumentId',
      'KycDocumentId'
    );
    if (kycId == null || !kycSeqById.has(String(kycId).trim())) return;
    const persId = readValue(
      p,
      'applicationPersonalInformationId',
      'ApplicationPersonalInformationId',
      'personalInformationId',
      'PersonalInformationId',
      'id',
      'Id'
    );
    if (persId == null) return;
    personalSeqById.set(String(persId).trim(), kycSeqById.get(String(kycId).trim()));
  });

  // 4. ALL address rows linked to those personalInformationIds -> map addressId -> applicantSequence
  const addressSeqById = new Map();
  allAddresses.forEach((a) => {
    if (!isActive(a)) return;
    const persId = readValue(
      a,
      'personalInformationId',
      'PersonalInformationId',
      'applicationPersonalInformationId',
      'ApplicationPersonalInformationId'
    );
    if (persId == null || !personalSeqById.has(String(persId).trim())) return;
    const addrId = readValue(
      a,
      'applicationAddressDetailsId',
      'ApplicationAddressDetailsId',
      'addressDetailsId',
      'AddressDetailsId',
      'id',
      'Id'
    );
    if (addrId == null) return;
    addressSeqById.set(String(addrId).trim(), personalSeqById.get(String(persId).trim()));
  });

  // 5. Match employment rows across all linked addresses and tag with applicantSequence
  const matched = [];
  allEmployment.forEach((row) => {
    if (!isActive(row)) return;
    const addrId = readValue(
      row,
      'applicationAddressDetailsId',
      'ApplicationAddressDetailsId',
      'addressDetailsId',
      'AddressDetailsId'
    );
    if (addrId == null || !addressSeqById.has(String(addrId).trim())) return;
    const seq = addressSeqById.get(String(addrId).trim());
    matched.push({ ...row, applicantSequence: seq });
  });

  return matched.sort((a, b) => (a.applicantSequence ?? 999) - (b.applicantSequence ?? 999));
}

export function useVerificationWorkspace(agentCustomerId, selectedApplicationProductDetailsId = null) {
  const [verificationData, setVerificationData] = useState(null);
  const [loading, setLoading] = useState(Boolean(agentCustomerId));
  const [error, setError] = useState(null);

  const isMountedRef = useRef(true);
  const requestVersionRef = useRef(0);

  const fetchApplication = useCallback(async () => {
    if (!agentCustomerId) {
      setVerificationData(null);
      setLoading(false);
      setError(null);
      return;
    }

    const requestedProductId = selectedApplicationProductDetailsId == null
      ? ''
      : String(selectedApplicationProductDetailsId).trim();
    if (requestedProductId && (!/^\d+$/.test(requestedProductId) || Number(requestedProductId) <= 0)) {
      setVerificationData(null);
      setLoading(false);
      setError('The selected application product identity is invalid. Return to Customer Monitoring and select the application again.');
      return;
    }

    setLoading(true);
    setError(null);
    const requestVersion = ++requestVersionRef.current;

    try {
      const [
        customerResult,
        productResult,
        documentResult,
        fieldVerificationResult,
        employmentResult,
        addressResult,
        personalInfoResult,
        kycDocsResult,
        documentTypesResult,
      ] = await Promise.allSettled([
        backOfficeService.getCustomerById(agentCustomerId),
        backOfficeService.getApplicationProductDetailsByCustomer(agentCustomerId),
        requestedProductId
          ? backOfficeService.getCustomerDocuments(agentCustomerId, requestedProductId)
          : Promise.resolve(null),
        requestedProductId
          ? backOfficeService.getFieldVerificationByApplication(requestedProductId)
          : Promise.resolve([]),
        backOfficeService.getEmploymentIncomeDetails(),
        backOfficeService.getAddressDetails(),
        backOfficeService.getApplicationPersonalInformation(),
        backOfficeService.getApplicationKycDocuments(),
        backOfficeService.getDocumentTypes(),
      ]);

      if (customerResult.status === 'rejected') throw customerResult.reason;
      if (productResult.status === 'rejected') throw productResult.reason;

      const customerRecord = customerResult.value;
      const productRecord = productResult.value;
      const documentLoadError = (reason) =>
        reason?.message || 'Application documents could not be loaded.';
      let documentsError = null;
      if (documentResult.status === 'rejected') {
        documentsError = documentLoadError(documentResult.reason);
      }
      let extraDocs = documentResult.status === 'fulfilled' && Array.isArray(documentResult.value)
        ? documentResult.value
        : [];
      // Precedence needs both the product's KYC rows and the master IDs; without them the
      // documents cannot be shown as canonical, so the step reports an error instead.
      if (kycDocsResult.status === 'rejected' || documentTypesResult.status === 'rejected') {
        documentsError = documentsError
          || 'Application KYC records could not be loaded, so the document list cannot be confirmed.';
      }
      const documentTypes = documentTypesResult.status === 'fulfilled' ? documentTypesResult.value : [];
      const fieldVerification = fieldVerificationResult.status === 'fulfilled'
        ? fieldVerificationResult.value
        : [];
      const employmentIncome = resolveCustomerEmployment({
        allEmployment: employmentResult.status === 'fulfilled' ? toList(employmentResult.value) : [],
        allAddresses: addressResult.status === 'fulfilled' ? toList(addressResult.value) : [],
        allPersonalInfo: personalInfoResult.status === 'fulfilled' ? toList(personalInfoResult.value) : [],
        allKycDocs: kycDocsResult.status === 'fulfilled' ? toList(kycDocsResult.value) : [],
        productRecord,
        requestedProductId,
      });
      const rawPayload = {
        customer: customerRecord,
        productDetails: productRecord,
        // These collections are already fetched above and are authoritative for
        // applicant identity, PAN and address hydration. Keep them in the mapper
        // input instead of forcing consumers to infer fields from customer-level
        // data or array position.
        personalInformation: personalInfoResult.status === 'fulfilled'
          ? toList(personalInfoResult.value)
          : [],
        addressDetails: addressResult.status === 'fulfilled'
          ? toList(addressResult.value)
          : [],
        kycDocuments: kycDocsResult.status === 'fulfilled'
          ? toList(kycDocsResult.value)
          : [],
        fieldVerification,
        employmentIncome,
      };

      // Without a requested product, documents are loaded only after the product is resolved.
      if (!requestedProductId) {
        const resolved = mapApplicationFullDetails(rawPayload, [], { applicationProductDetailsId: null });
        const resolvedProductId = resolved && !resolved.applicationProductDetailsIdAmbiguous
          ? resolved.applicationProductDetailsId
          : null;
        if (resolvedProductId) {
          try {
            extraDocs = await backOfficeService.getCustomerDocuments(agentCustomerId, resolvedProductId);
          } catch (docError) {
            documentsError = documentsError || documentLoadError(docError);
          }
        }
      }

      if (isMountedRef.current && requestVersion === requestVersionRef.current) {
        const mapped = mapApplicationFullDetails(rawPayload, extraDocs, {
          applicationProductDetailsId: requestedProductId || null,
          kycRows: kycDocsResult.status === 'fulfilled' ? toList(kycDocsResult.value) : [],
          documentTypes,
          documentsError,
        });
        if (requestedProductId && (!mapped || Number(mapped.applicationProductDetailsId) !== Number(requestedProductId))) {
          setVerificationData(null);
          setError('The selected loan product was not found in the application details. The workspace was not opened to prevent showing another product.');
          return null;
        }
        if (!requestedProductId && mapped?.applicationProductDetailsIdAmbiguous) {
          setVerificationData(null);
          setError('This customer has multiple loan products. Open the workspace from a product-specific application record.');
          return null;
        }
        setVerificationData(mapped);
        return mapped;
      } else if (isMountedRef.current && requestVersion === requestVersionRef.current) {
        setError(`No application records found for Customer ID: ${agentCustomerId}`);
      }
    } catch (err) {
      if (isMountedRef.current && requestVersion === requestVersionRef.current) {
        const msg =
          err?.response?.data?.message ||
          err?.message ||
          'Failed to load customer verification data';
        setError(msg);
      }
    } finally {
      if (isMountedRef.current) {
        setLoading(false);
      }
    }
  }, [agentCustomerId, selectedApplicationProductDetailsId]);

  useEffect(() => {
    isMountedRef.current = true;
    fetchApplication();

    return () => {
      isMountedRef.current = false;
      requestVersionRef.current += 1;
    };
  }, [fetchApplication]);

  return {
    verificationData,
    loading,
    error,
    refetch: fetchApplication,
  };
}

export default useVerificationWorkspace;
