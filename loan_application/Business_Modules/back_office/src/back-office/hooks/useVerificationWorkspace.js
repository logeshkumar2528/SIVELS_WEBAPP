/**
 * useVerificationWorkspace.js
 * --------------------
 * Purpose:
 *   React hook for retrieving and hydrating the 12-step application verification payload
 *   for a given customer ID in the Back Office workspace.
 *
 * Capabilities:
 *   - Fetches the customer and product-detail records independently.
 *   - Fetches uploaded documents from `/AgentCustomerDocument/bycustomer/:agentCustomerId`.
 *   - Normalizes the composed customer/product payload through verificationMapper.
 *   - Provides reactive loading, error, verificationData, and refetch states.
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import backOfficeService from '../api/backOfficeService';
import { mapApplicationFullDetails } from '../mappers/verificationMapper';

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
      const [customerResult, productResult, documentResult, fieldVerificationResult] = await Promise.allSettled([
        backOfficeService.getCustomerById(agentCustomerId),
        backOfficeService.getApplicationProductDetailsByCustomer(agentCustomerId),
        backOfficeService.getCustomerDocuments(agentCustomerId),
        requestedProductId
          ? backOfficeService.getFieldVerificationByApplication(requestedProductId)
          : Promise.resolve([]),
      ]);

      if (customerResult.status === 'rejected') throw customerResult.reason;
      if (productResult.status === 'rejected') throw productResult.reason;

      const customerRecord = customerResult.value;
      const productRecord = productResult.value;
      const extraDocs = documentResult.status === 'fulfilled'
        ? (Array.isArray(documentResult.value)
          ? documentResult.value
          : (documentResult.value?.data || documentResult.value?.value || documentResult.value?.result || [documentResult.value]).filter(Boolean))
        : [];
      const fieldVerification = fieldVerificationResult.status === 'fulfilled'
        ? fieldVerificationResult.value
        : [];
      const rawPayload = {
        customer: customerRecord,
        productDetails: productRecord,
        fieldVerification,
      };

      if (isMountedRef.current && requestVersion === requestVersionRef.current) {
        const mapped = mapApplicationFullDetails(rawPayload, extraDocs, {
          applicationProductDetailsId: requestedProductId || null,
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
