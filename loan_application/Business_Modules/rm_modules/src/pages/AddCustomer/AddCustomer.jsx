import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams, useLocation } from 'react-router-dom';
import {
  User,
  Phone,
  Mail,
  Briefcase,
  Target,
  IndianRupee,
  AlertCircle,
  Info,
  CheckCircle2,
  ArrowRight,
  FileText,
  Upload,
  Trash2,
  Eye,
  X,
  CreditCard,
  IdCard,
  Landmark,
  RefreshCw,
} from 'lucide-react';
import Select from '../../components/Select/Select';
import { masterService } from '../../../../../Core/src/services/masterService';
import { rmCustomerService } from '../../services/rmCustomerService';
import {
  getCustomerDocumentTypes,
  normalizeCustomerDocumentType,
  normalizeEmploymentMapping,
  resolveMappedCategories,
  uploadAgentCustomerDocument,
} from '../../../../../Core/src/services/customerDocumentService';
import { formatIndianAmount, getRawAmount, parseAmountToNumber } from '../../../../../Core/src/utils/amountHelper';
import { extractApiErrorMessage } from '../../../../../Core/src/utils/apiErrorHandler';
import { submitCustomerToRm } from '../../../../../Core/src/utils/rmSubmission';
import { clearWorkflowRecord } from '../../utils/rmWorkflowEligibility';
import { getCurrentRMContext } from '../../utils/rmContext';
import { ROUTES } from '../../config/routeConfig';
import CustomerSubmitted from '../../../../agent_module/src/agent/pages/CustomerSubmitted/CustomerSubmitted';
import './AddCustomer.css';

export default function AddCustomer() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const location = useLocation();

  // RM Identity Resolution
  const rmContext = getCurrentRMContext();
  const rmId = rmContext.rmId ? Number(rmContext.rmId) : null;

  // Edit Mode Resolution
  const editCustomerId = searchParams.get('id') || location.state?.customerId || null;
  const mode = searchParams.get('mode') || location.state?.mode || null;
  const isEditMode = Boolean(editCustomerId && (mode === 'edit' || searchParams.has('id')));
  const [loadingCustomer, setLoadingCustomer] = useState(false);
  const [existingCustomerDocs, setExistingCustomerDocs] = useState([]);
  const initialPreloadDoneRef = useRef(false);

  // Master Data State
  const [employmentTypes, setEmploymentTypes] = useState([]);
  const [loanTypes, setLoanTypes] = useState([]);
  const [loanProducts, setLoanProducts] = useState([]);
  const [documentTypes, setDocumentTypes] = useState([]);
  const [customerDocumentTypes, setCustomerDocumentTypes] = useState([]);
  const [loadingMasters, setLoadingMasters] = useState(true);
  const [mastersError, setMastersError] = useState(null);

  // Document Mapping & Upload State
  const [documentMappings, setDocumentMappings] = useState([]);
  const [loadingMapping, setLoadingMapping] = useState(false);
  const [mappingError, setMappingError] = useState(null);
  const [selectedFiles, setSelectedFiles] = useState({});
  const [previews, setPreviews] = useState({});
  const [modalImage, setModalImage] = useState(null);

  // Partial submission recovery state (to prevent duplicate customer on upload retry)
  const [createdRmCustomerId, setCreatedRmCustomerId] = useState(null);
  const [uploadedDocTypeIds, setUploadedDocTypeIds] = useState(new Set());
  const [documentsReadyForSubmission, setDocumentsReadyForSubmission] = useState(false);
  const [submittedData, setSubmittedData] = useState(null);
  const [workflowStatus, setWorkflowStatus] = useState(null);
  const [submissionConfirmed, setSubmissionConfirmed] = useState(false);

  // Form State
  const [formData, setFormData] = useState({
    fullName: '',
    mobileNumber: '',
    email: '',
    employmentTypeId: '',
    loanTypeId: '',
    loanProductId: '',
    expectedAmount: '',
    remarks: '',
  });

  // Validation & UI Feedback State
  const [fieldErrors, setFieldErrors] = useState({});
  const [globalBanner, setGlobalBanner] = useState(null); // { type: 'error' | 'info' | 'warning' | 'success', message: string }
  const [submitting, setSubmitting] = useState(false);

  // Fetch Master Data on Mount
  useEffect(() => {
    let isMounted = true;

    const fetchMasters = async () => {
      setLoadingMasters(true);
      setMastersError(null);

      const extractArray = (res) => {
        if (Array.isArray(res)) return res;
        if (res && typeof res === 'object') {
          if (Array.isArray(res.data)) return res.data;
          if (Array.isArray(res.items)) return res.items;
          if (Array.isArray(res.result)) return res.result;
          if (Array.isArray(res.list)) return res.list;
          for (const key of Object.keys(res)) {
            if (Array.isArray(res[key])) return res[key];
          }
        }
        return [];
      };

      try {
        const [typesRes, loanTypesRes, productsRes, docTypesRes, customerDocTypesRes] = await Promise.all([
          masterService.getEmploymentTypes(),
          masterService.getLoanTypes(),
          masterService.getLoanProducts(),
          masterService.getDocumentTypes().catch((err) => {
            console.error('Failed to load legacy document types for RM Add Customer:', err);
            return [];
          }),
          getCustomerDocumentTypes().catch((err) => {
            console.error('Failed to load customer document types for RM Add Customer:', err);
            return [];
          }),
        ]);

        if (isMounted) {
          setCustomerDocumentTypes(customerDocTypesRes.map(normalizeCustomerDocumentType));

          const typesArr = extractArray(typesRes);
          setEmploymentTypes(typesArr.filter((t) => t.isActive !== false));

          const loanTypesArr = extractArray(loanTypesRes);
          setLoanTypes(loanTypesArr.filter((lt) => lt.isActive !== false));

          const productsArr = extractArray(productsRes);
          setLoanProducts(productsArr.filter((p) => p.isActive !== false));

          const docTypesArr = extractArray(docTypesRes);
          setDocumentTypes(docTypesArr.filter((d) => d.isActive !== false));
        }
      } catch (err) {
        if (isMounted) {
          console.error('Failed to load master data for RM Add Customer:', err);
          setMastersError('Failed to load Employment Types, Loan Types, or Loan Products. Please refresh.');
        }
      } finally {
        if (isMounted) {
          setLoadingMasters(false);
        }
      }
    };

    fetchMasters();

    return () => {
      isMounted = false;
    };
  }, []);

  // In Edit Mode -> Fetch Existing Customer Data & Documents
  useEffect(() => {
    initialPreloadDoneRef.current = false;
  }, [editCustomerId]);

  useEffect(() => {
    if (!isEditMode || !editCustomerId) return;

    let isMounted = true;
    const loadCustomerData = async () => {
      setLoadingCustomer(true);
      setGlobalBanner(null);

      try {
        const [custRes, docsRes] = await Promise.all([
          rmCustomerService.getCustomerById(editCustomerId),
          rmCustomerService.getAgentCustomerDocumentsByCustomerId(editCustomerId).catch(() => []),
        ]);

        const extractArray = (res) => {
          if (Array.isArray(res)) return res;
          if (res && typeof res === 'object') {
            if (Array.isArray(res.data)) return res.data;
            if (Array.isArray(res.items)) return res.items;
            if (Array.isArray(res.result)) return res.result;
            if (Array.isArray(res.list)) return res.list;
          }
          return [];
        };

        const customer = custRes?.data || custRes;
        const docList = extractArray(docsRes);

        if (isMounted && customer) {
          const statusVal = customer.status !== undefined ? Number(customer.status) : 0;
          const isConvertedVal = Boolean(customer.isConverted || customer.applicationId || customer.applicationProductDetailsId);
          if (statusVal !== 0 || isConvertedVal) {
            setGlobalBanner({
              type: 'error',
              message: 'This customer has already been converted or is not in New status, and cannot be edited.',
            });
            return;
          }

          const ownerRmId = customer.rmId || customer.RMId || customer.createdBy || customer.CreatedBy;
          if (rmId && ownerRmId && Number(ownerRmId) !== Number(rmId)) {
            setGlobalBanner({
              type: 'error',
              message: 'You are not authorized to edit this customer as it belongs to another Relationship Manager.',
            });
            return;
          }

          const empTypeId = customer.employmentTypeId ? String(customer.employmentTypeId) : '';
          const savedProdId = customer.loanProductId ? String(customer.loanProductId) : '';

          let derivedLoanTypeId = '';
          if (savedProdId && loanProducts.length > 0) {
            const matchedProd = loanProducts.find(
              (p) => String(p.loanProductId ?? p.id) === savedProdId
            );
            if (matchedProd && matchedProd.loanTypeId) {
              derivedLoanTypeId = String(matchedProd.loanTypeId);
              initialPreloadDoneRef.current = true;
            }
          }

          setFormData((prev) => ({
            ...prev,
            fullName: customer.fullName || '',
            mobileNumber: customer.mobileNumber || '',
            email: customer.email || '',
            employmentTypeId: empTypeId,
            loanTypeId: prev.loanTypeId || derivedLoanTypeId,
            loanProductId: savedProdId,
            expectedAmount: customer.expectedLoanAmount ? formatIndianAmount(customer.expectedLoanAmount, true, 2) : '',
            remarks: customer.remarks || '',
          }));

          setExistingCustomerDocs(docList);

          const uploadedKeys = new Set();
          docList.forEach((d) => {
            if (d.customerDocumentTypeId) {
              uploadedKeys.add(`c-${d.customerDocumentTypeId}`);
            }
            if (d.documentTypeId) {
              uploadedKeys.add(`d-${d.documentTypeId}`);
            }
          });
          setUploadedDocTypeIds(uploadedKeys);
        }
      } catch (err) {
        console.error('Failed to load customer details for edit:', err);
        if (isMounted) {
          const errMsg =
            err?.response?.data?.message ||
            err?.message ||
            'Unable to load customer details for editing. Please try again.';
          setGlobalBanner({
            type: 'error',
            message: errMsg,
          });
        }
      } finally {
        if (isMounted) {
          setLoadingCustomer(false);
        }
      }
    };

    loadCustomerData();

    return () => {
      isMounted = false;
    };
  }, [isEditMode, editCustomerId, rmId]);

  // Derive loanTypeId from saved loanProductId for existing customer edit mode
  useEffect(() => {
    if (!isEditMode || initialPreloadDoneRef.current) return;
    if (loadingMasters || loanProducts.length === 0 || !formData.loanProductId) return;

    const savedProdId = String(formData.loanProductId);
    const matchedProd = loanProducts.find(
      (p) => String(p.loanProductId ?? p.id) === savedProdId
    );

    if (matchedProd && matchedProd.loanTypeId) {
      const derivedTypeId = String(matchedProd.loanTypeId);
      setFormData((prev) => {
        if (!prev.loanTypeId) {
          return { ...prev, loanTypeId: derivedTypeId };
        }
        return prev;
      });
      initialPreloadDoneRef.current = true;
    }
  }, [isEditMode, loadingMasters, loanProducts, formData.loanProductId]);

  // When Employment Type Changes -> Load Document Mappings dynamically
  useEffect(() => {
    if (!formData.employmentTypeId) {
      setDocumentMappings([]);
      setSelectedFiles({});
      setPreviews({});
      setMappingError(null);
      return;
    }

    let isMounted = true;

    const loadMapping = async () => {
      setLoadingMapping(true);
      setMappingError(null);

      const extractArray = (data) => {
        if (Array.isArray(data)) return data;
        if (data && typeof data === 'object') {
          if (Array.isArray(data.data)) return data.data;
          if (Array.isArray(data.items)) return data.items;
          if (Array.isArray(data.result)) return data.result;
          if (Array.isArray(data.list)) return data.list;
          for (const key of Object.keys(data)) {
            if (Array.isArray(data[key])) return data[key];
          }
        }
        return [];
      };

      try {
        const res = await masterService.getEmploymentTypeDocumentMapping(formData.employmentTypeId);
        const allMappings = extractArray(res);

        // New-flow mappings point to CustomerDocumentTypeMaster via CustomerDocumentTypeId.
        const customerFlowMappings = resolveMappedCategories(allMappings, customerDocumentTypes).map((category) => ({
          ...category,
          docKey: `c-${category.customerDocumentTypeId}`,
        }));

        // Older mappings that only carry DocumentTypeId still resolve against DocumentTypeMaster.
        const seenLegacy = new Set();
        const legacyMappings = allMappings.reduce((acc, row) => {
          const mapping = normalizeEmploymentMapping(row);
          if (!mapping.isActive || mapping.customerDocumentTypeId || !mapping.documentTypeId) return acc;
          const key = String(mapping.documentTypeId);
          if (seenLegacy.has(key)) return acc;
          const doc = documentTypes.find((d) => String(d.documentTypeId || d.id) === key);
          if (!doc) return acc;
          seenLegacy.add(key);
          acc.push({
            ...mapping,
            documentTypeName: doc.documentTypeName || doc.name || row.documentTypeName,
            documentTypeCode: doc.documentTypeCode || doc.code,
            docKey: `d-${key}`,
          });
          return acc;
        }, []);

        const resolvedMappings = [...customerFlowMappings, ...legacyMappings];

        if (isMounted) {
          setDocumentMappings(resolvedMappings);
          setSelectedFiles({});
          setPreviews({});
        }
      } catch (err) {
        if (isMounted) {
          console.error('Failed to load document mapping for RM Add Customer:', err);
          setMappingError('Unable to load required documents.');
          setDocumentMappings([]);
        }
      } finally {
        if (isMounted) {
          setLoadingMapping(false);
        }
      }
    };

    if (!loadingMasters) {
      loadMapping();
    }

    return () => {
      isMounted = false;
    };
  }, [formData.employmentTypeId, documentTypes, customerDocumentTypes, loadingMasters]);

  // Manage Preview Object URLs
  useEffect(() => {
    const newPreviews = {};

    Object.keys(selectedFiles).forEach((docTypeId) => {
      const fileData = selectedFiles[docTypeId];
      if (!fileData) return;

      if (Array.isArray(fileData)) {
        newPreviews[docTypeId] = fileData.map((f) => {
          if (f.type && f.type.startsWith('image/')) return URL.createObjectURL(f);
          return null;
        });
      } else {
        if (fileData.type && fileData.type.startsWith('image/')) {
          newPreviews[docTypeId] = URL.createObjectURL(fileData);
        }
      }
    });

    setPreviews(newPreviews);

    return () => {
      Object.values(newPreviews).forEach((val) => {
        if (Array.isArray(val)) {
          val.forEach((url) => url && URL.revokeObjectURL(url));
        } else if (val) {
          URL.revokeObjectURL(val);
        }
      });
    };
  }, [selectedFiles]);

  const validateFile = (file) => {
    const allowedExtensions = ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png'];
    const maxSize = 10 * 1024 * 1024; // 10 MB

    if (!allowedExtensions.includes(file.type) && !file.name.match(/\.(pdf|jpg|jpeg|png)$/i)) {
      setGlobalBanner({
        type: 'error',
        message: `Invalid file type for ${file.name}. Only PDF, JPG, JPEG and PNG files are allowed.`,
      });
      return false;
    }
    if (file.size > maxSize) {
      setGlobalBanner({
        type: 'error',
        message: `File size must not exceed 10 MB for ${file.name}.`,
      });
      return false;
    }
    return true;
  };

  const handleFileChange = (e, documentTypeId, isMultiple = false) => {
    if (!e.target.files || e.target.files.length === 0) return;
    setDocumentsReadyForSubmission(false);

    if (isMultiple) {
      const newFiles = Array.from(e.target.files);
      const validFiles = newFiles.filter(validateFile);
      if (validFiles.length > 0) {
        setSelectedFiles((prev) => ({
          ...prev,
          [documentTypeId]: [...(prev[documentTypeId] || []), ...validFiles],
        }));
      }
    } else {
      const file = e.target.files[0];
      if (validateFile(file)) {
        setSelectedFiles((prev) => ({
          ...prev,
          [documentTypeId]: file,
        }));
      }
    }
    e.target.value = ''; // reset file input
  };

  const handleRemoveFile = (documentTypeId, index = null) => {
    setDocumentsReadyForSubmission(false);
    setSelectedFiles((prev) => {
      const newFiles = { ...prev };
      if (index !== null && Array.isArray(newFiles[documentTypeId])) {
        newFiles[documentTypeId] = newFiles[documentTypeId].filter((_, i) => i !== index);
        if (newFiles[documentTypeId].length === 0) {
          delete newFiles[documentTypeId];
        }
      } else {
        delete newFiles[documentTypeId];
      }
      return newFiles;
    });
  };

  const formatFileSize = (bytes) => {
    if (!bytes) return '';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  };

  const getDocumentIcon = (name) => {
    const n = (name || '').toLowerCase();
    if (n.includes('image') || n.includes('photo')) return User;
    if (n.includes('pan') || n.includes('aadhaar') || n.includes('id')) return IdCard;
    if (n.includes('bank') || n.includes('passbook')) return Landmark;
    return FileText;
  };

  const handleInputChange = (e) => {
    let { name, value } = e.target;

    if (name === 'mobileNumber') {
      value = value.replace(/\D/g, '').slice(0, 10);
    } else if (name === 'fullName') {
      value = value.replace(/[^a-zA-Z\s]/g, '').replace(/^\s+/, '').replace(/\s{2,}/g, ' ');
    } else if (name === 'expectedAmount') {
      value = formatIndianAmount(value, true, 2);
    }

    setFormData((prev) => ({ ...prev, [name]: value }));
    if (fieldErrors[name]) {
      setFieldErrors((prev) => ({ ...prev, [name]: null }));
    }
    if (globalBanner) {
      setGlobalBanner(null);
    }
  };

  const handleSelectChange = (name, valueOrEvent) => {
    let value = valueOrEvent;
    if (valueOrEvent && typeof valueOrEvent === 'object' && valueOrEvent.target !== undefined) {
      value = valueOrEvent.target.value;
    }
    const finalValue = value !== null && value !== undefined ? String(value) : '';
    setFormData((prev) => {
      const updated = { ...prev, [name]: finalValue };
      if (name === 'loanTypeId') {
        const currentProd = loanProducts.find(
          (p) => String(p.loanProductId ?? p.id) === String(prev.loanProductId)
        );
        if (!finalValue || !currentProd || String(currentProd.loanTypeId) !== String(finalValue)) {
          updated.loanProductId = '';
        }
      }
      return updated;
    });
    if (fieldErrors[name]) {
      setFieldErrors((prev) => ({ ...prev, [name]: null }));
    }
    if (name === 'loanTypeId' && fieldErrors.loanProductId) {
      setFieldErrors((prev) => ({ ...prev, loanProductId: null }));
    }
    if (globalBanner) {
      setGlobalBanner(null);
    }
  };

  const validateForm = () => {
    const errors = {};
    let isValid = true;

    // Full Name
    const name = formData.fullName.trim();
    if (!name) {
      errors.fullName = 'Full Name is required.';
      isValid = false;
    } else if (!/^[a-zA-Z\s]+$/.test(name)) {
      errors.fullName = 'Full Name can only contain letters and spaces.';
      isValid = false;
    }

    // Mobile Number
    const mobile = formData.mobileNumber.trim();
    if (!mobile) {
      errors.mobileNumber = 'Mobile Number is required.';
      isValid = false;
    } else if (mobile.length !== 10 || !/^[6-9][0-9]{9}$/.test(mobile)) {
      errors.mobileNumber = 'Please enter a valid 10-digit mobile number starting with 6-9.';
      isValid = false;
    }

    // Email (Optional)
    if (formData.email && formData.email.trim() !== '') {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(formData.email.trim())) {
        errors.email = 'Please enter a valid email address.';
        isValid = false;
      }
    }

    // Employment Type
    if (!formData.employmentTypeId) {
      errors.employmentTypeId = 'Employment Type is required.';
      isValid = false;
    }

    // Loan Type
    if (!formData.loanTypeId) {
      errors.loanTypeId = 'Loan Type is required.';
      isValid = false;
    }

    // Loan Product
    if (!formData.loanProductId) {
      errors.loanProductId = 'Loan Product is required.';
      isValid = false;
    } else {
      const selectedProd = loanProducts.find(
        (p) => String(p.loanProductId ?? p.id) === String(formData.loanProductId)
      );
      if (!selectedProd || !formData.loanTypeId || String(selectedProd.loanTypeId) !== String(formData.loanTypeId)) {
        errors.loanProductId = 'Selected Loan Product is not valid for the chosen Loan Type.';
        isValid = false;
      }
    }

    // Expected Loan Amount
    const rawExpectedAmount = getRawAmount(formData.expectedAmount, true, 2);
    if (!rawExpectedAmount) {
      errors.expectedAmount = 'Expected Loan Amount is required.';
      isValid = false;
    } else {
      const amt = Number(rawExpectedAmount);
      if (isNaN(amt) || amt <= 0) {
        errors.expectedAmount = 'Expected Loan Amount must be greater than 0.';
        isValid = false;
      }
    }

    // Remarks
    if (!formData.remarks.trim()) {
      errors.remarks = 'Remarks are required.';
      isValid = false;
    }

    // Mandatory Documents Validation
    for (const mapping of documentMappings) {
      if (mapping.isMandatory) {
        const files = selectedFiles[mapping.docKey];
        const hasFile = files && (!Array.isArray(files) || files.length > 0);
        const hasExisting = existingCustomerDocs.some((d) => {
          if (mapping.customerDocumentTypeId && Number(d.customerDocumentTypeId) === Number(mapping.customerDocumentTypeId)) return true;
          if (mapping.documentTypeId && Number(d.documentTypeId) === Number(mapping.documentTypeId)) return true;
          return false;
        }) || uploadedDocTypeIds.has(mapping.docKey);

        if (!hasFile && !hasExisting) {
          setGlobalBanner({
            type: 'error',
            message: `Please upload the required document: ${mapping.documentTypeName || 'Document'}.`,
          });
          isValid = false;
          break;
        }
      }
    }

    setFieldErrors(errors);
    return isValid;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setGlobalBanner(null);

    if (!rmId) {
      setGlobalBanner({
        type: 'error',
        message: 'No active Relationship Manager session detected. Please sign in again.',
      });
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    const isValid = validateForm();
    if (!isValid) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    setSubmitting(true);

    try {
      // Step 1: Update existing RM customer (PUT) or create new RM customer (POST)
      let targetCustomerId = isEditMode ? editCustomerId : createdRmCustomerId;

      if (isEditMode) {
        const updatePayload = {
          agentCustomerId: Number(editCustomerId),
          fullName: formData.fullName.trim(),
          mobileNumber: formData.mobileNumber.trim(),
          email: formData.email && formData.email.trim() !== '' ? formData.email.trim() : null,
          employmentTypeId: Number(formData.employmentTypeId),
          loanProductId: Number(formData.loanProductId),
          expectedLoanAmount: parseAmountToNumber(formData.expectedAmount),
          remarks: formData.remarks.trim(),
        };

        await rmCustomerService.updateCustomer(editCustomerId, updatePayload);
      } else if (!targetCustomerId) {
        const customerPayload = {
          rmId: Number(rmId),
          fullName: formData.fullName.trim(),
          mobileNumber: formData.mobileNumber.trim(),
          email: formData.email && formData.email.trim() !== '' ? formData.email.trim() : null,
          employmentTypeId: Number(formData.employmentTypeId),
          loanProductId: Number(formData.loanProductId),
          expectedLoanAmount: parseAmountToNumber(formData.expectedAmount),
          remarks: formData.remarks.trim(),
          status: 0,
          isActive: true,
          createdBy: Number(rmId),
        };

        const createRes = await rmCustomerService.createCustomer(customerPayload);
        
        targetCustomerId =
          createRes?.commonCustomerId ||
          createRes?.rmCustomerId ||
          createRes?.rMCustomerId ||
          createRes?.agentCustomerId ||
          createRes?.AgentCustomerId ||
          createRes?.id ||
          createRes?.data?.commonCustomerId ||
          createRes?.data?.rmCustomerId ||
          createRes?.data?.rMCustomerId ||
          createRes?.data?.agentCustomerId ||
          createRes?.data?.id;

        if (!targetCustomerId) {
          throw new Error('Customer was created, but no Customer ID was returned by the server.');
        }

        setCreatedRmCustomerId(targetCustomerId);
      }

      // Step 2: Upload selected documents
      const uploadTasks = [];
      const updatedUploadedDocTypeIds = new Set(uploadedDocTypeIds);
      const failedUploads = [];

      for (const docKey of Object.keys(selectedFiles)) {
        if (updatedUploadedDocTypeIds.has(docKey)) {
          continue; // Already successfully uploaded
        }

        const mapping = documentMappings.find((m) => m.docKey === docKey);
        const fileData = selectedFiles[docKey];
        if (!mapping || !fileData) continue;

        const filesList = Array.isArray(fileData) ? fileData : [fileData];

        for (const file of filesList) {
          if (!file) continue;

          let promise;
          if (mapping.customerDocumentTypeId) {
            promise = uploadAgentCustomerDocument({
              file,
              agentCustomerId: targetCustomerId,
              customerDocumentTypeId: mapping.customerDocumentTypeId,
              createdBy: rmId,
            });
          } else {
            const uploadFormData = new FormData();
            uploadFormData.append('file', file);
            uploadFormData.append('agentCustomerId', String(targetCustomerId));
            uploadFormData.append('documentTypeId', String(mapping.documentTypeId));
            uploadFormData.append('createdBy', String(rmId));
            promise = rmCustomerService.uploadAgentCustomerDocument(uploadFormData);
          }

          uploadTasks.push({ docTypeId: docKey, fileName: file.name, promise });
        }
      }

      if (uploadTasks.length > 0) {
        const uploadResults = await Promise.allSettled(uploadTasks.map((t) => t.promise));

        uploadResults.forEach((result, idx) => {
          const task = uploadTasks[idx];
          if (result.status === 'fulfilled') {
            updatedUploadedDocTypeIds.add(task.docTypeId);
          } else {
            console.error(`Failed to upload ${task.fileName}:`, result.reason);
            const reasonMsg = result.reason?.response?.data?.message || result.reason?.message || 'Upload error';
            failedUploads.push(`${task.fileName} (${reasonMsg})`);
          }
        });

        setUploadedDocTypeIds(new Set(updatedUploadedDocTypeIds));
      }

      if (failedUploads.length > 0) {
        setDocumentsReadyForSubmission(false);
        setGlobalBanner({
          type: 'warning',
          message: `Customer saved (ID: ${targetCustomerId}), but some document(s) failed: ${failedUploads.join(', ')}. Please retry upload.`,
        });
        setSubmitting(false);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      // Step 3: Keep the created record available for an explicit RM submission.
      setSubmitting(false);
      if (isEditMode) {
        navigate(ROUTES.CUSTOMER_SUBMISSION_HISTORY);
      } else {
        setDocumentsReadyForSubmission(true);
        const savedDate = new Date();
        setSubmittedData({
          customerName: formData.fullName,
          mobileNumber: formData.mobileNumber,
          submissionDate: savedDate.toLocaleString('en-IN', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: 'numeric',
            minute: '2-digit',
            hour12: true,
          }),
        });
        setSubmissionConfirmed(false);
        setGlobalBanner({
          type: 'success',
          message: `Customer application saved (ID: ${targetCustomerId}). Required documents are complete. Confirm submission to RM verification when ready.`,
        });
      }
    } catch (err) {
      console.error('Error in RM Add Customer submission:', err);
      const fieldMessages = Object.values(err?.response?.data?.errors || {}).flat().filter(Boolean);
      const errMsg =
        (fieldMessages.length > 0 ? fieldMessages.join(' ') : null) ||
        err?.response?.data?.message ||
        err?.response?.data?.title ||
        err?.message ||
        'An error occurred while creating the customer application. Please try again.';
      setGlobalBanner({
        type: 'error',
        message: errMsg,
      });
      setSubmitting(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleSubmitToRm = async () => {
    if (submitting || isEditMode || !createdRmCustomerId || !documentsReadyForSubmission) return;

    setSubmitting(true);
    setGlobalBanner(null);

    try {
      const confirmedStatus = await submitCustomerToRm({
        customerService: rmCustomerService,
        customerId: createdRmCustomerId,
      });
      setWorkflowStatus(confirmedStatus);
      setSubmissionConfirmed(true);
      clearWorkflowRecord(createdRmCustomerId);

      setGlobalBanner({
        type: 'success',
        message: 'Application submitted to RM verification. You can continue from Submission History.',
      });
      navigate(ROUTES.CUSTOMER_SUBMISSION_HISTORY);
    } catch (err) {
      console.error('Failed to submit RM-created customer to RM verification:', err);
      setGlobalBanner({
        type: 'error',
        message: extractApiErrorMessage(err, 'Unable to submit the customer to RM verification. Please retry.'),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = () => {
    navigate(ROUTES.CUSTOMER_SUBMISSION_HISTORY);
  };

  const handleAddAnother = () => {
    setSubmittedData(null);
    setSubmissionConfirmed(false);
    setWorkflowStatus(null);
    setCreatedRmCustomerId(null);
    setUploadedDocTypeIds(new Set());
    setDocumentsReadyForSubmission(false);
    setSelectedFiles({});
    setPreviews({});
    setGlobalBanner(null);
    setFormData({
      fullName: '',
      mobileNumber: '',
      email: '',
      employmentTypeId: '',
      loanTypeId: '',
      loanProductId: '',
      expectedAmount: '',
      remarks: '',
    });
  };

  // Dropdown Options
  const employmentTypeOptions = employmentTypes.map((type) => ({
    value: String(type.employmentTypeId || type.id),
    label: type.employmentTypeName || type.name || 'Employment Type',
  }));

  const loanTypeOptions = loanTypes.map((type) => ({
    value: String(type.loanTypeId ?? type.id),
    label: type.typeName || type.name || type.typeCode || 'Loan Type',
  }));

  const filteredLoanProducts = formData.loanTypeId
    ? loanProducts.filter((product) => String(product.loanTypeId) === String(formData.loanTypeId))
    : [];

  const loanProductOptions = filteredLoanProducts.map((product) => ({
    value: String(product.loanProductId ?? product.id),
    label: product.productName || product.productCode || 'Unnamed Product',
  }));

  const employmentPlaceholder = loadingMasters
    ? 'Loading employment types...'
    : mastersError
    ? 'Unable to load employment types. Please try again.'
    : employmentTypes.length === 0
    ? 'No employment types available'
    : 'Select employment type';

  const loanTypePlaceholder = loadingMasters
    ? 'Loading loan types...'
    : mastersError
    ? 'Unable to load loan types. Please try again.'
    : loanTypes.length === 0
    ? 'No loan types available'
    : 'Select loan type';

  const loanProductPlaceholder = loadingMasters
    ? 'Loading loan products...'
    : mastersError
    ? 'Unable to load loan products. Please try again.'
    : !formData.loanTypeId
    ? 'Select Loan Type first'
    : filteredLoanProducts.length === 0
    ? 'No loan products mapped to this loan type'
    : 'Select product';

  const hasPendingUploads = Object.values(selectedFiles).some((files) => (
    Array.isArray(files) ? files.length > 0 : Boolean(files)
  ));

  if (loadingCustomer) {
    return (
      <div className="add-customer">
        <div className="add-customer-card" style={{ padding: '60px', textAlign: 'center', color: '#64748b' }}>
          <RefreshCw size={24} className="animate-spin" style={{ margin: '0 auto 12px auto', display: 'block', color: '#005239' }} />
          <p>Loading customer details...</p>
        </div>
      </div>
    );
  }

  if (submittedData && !isEditMode) {
    return (
      <CustomerSubmitted
        customerName={submittedData.customerName}
        mobileNumber={submittedData.mobileNumber}
        submissionDate={submittedData.submissionDate}
        workflowStatus={workflowStatus}
        isSubmittedToRm={submissionConfirmed}
        submitting={submitting}
        submissionError={globalBanner?.type === 'error' ? globalBanner.message : null}
        onSubmitToRm={handleSubmitToRm}
        onAddAnother={handleAddAnother}
        onGoToHistory={() => navigate(ROUTES.CUSTOMER_SUBMISSION_HISTORY)}
        submissionHistoryPath={ROUTES.CUSTOMER_SUBMISSION_HISTORY}
        autoCloseSeconds={5}
      />
    );
  }

  return (
    <div className="add-customer">
      {/* Session Identity Notice if RM ID is missing */}
      {!rmId && (
        <div className="add-customer-warning-banner">
          <AlertCircle size={18} />
          <span>No active Relationship Manager identity detected in session. Please sign in again.</span>
        </div>
      )}

      {/* Masters Load Error */}
      {mastersError && (
        <div className="add-customer-error-banner">
          <AlertCircle size={18} />
          <span>{mastersError}</span>
        </div>
      )}

      {/* Global Status Banner */}
      {globalBanner && (
        <div className={`add-customer-${globalBanner.type}-banner`}>
          {globalBanner.type === 'info' && <Info size={18} />}
          {globalBanner.type === 'error' && <AlertCircle size={18} />}
          {globalBanner.type === 'warning' && <AlertCircle size={18} />}
          {globalBanner.type === 'success' && <CheckCircle2 size={18} />}
          <span>{globalBanner.message}</span>
        </div>
      )}

      <form className="add-customer-card" onSubmit={handleSubmit} noValidate>
        {/* Section 1: Basic Information */}
        <div className="form-section">
          <div className="form-section-header">
            <div className="form-section-icon-badge">
              <User size={15} strokeWidth={2} />
            </div>
            <h3 className="form-section-title">Basic Information</h3>
          </div>

          <div className="form-grid-3">
            {/* Full Name */}
            <div className="form-group">
              <label className="form-label" htmlFor="fullName">
                Full Name<span className="required-star">*</span>
              </label>
              <div className="compact-input-wrapper">
                <span className="compact-input-icon">
                  <User size={16} strokeWidth={1.8} />
                </span>
                <input
                  id="fullName"
                  type="text"
                  name="fullName"
                  className={`form-input compact-input--with-icon ${fieldErrors.fullName ? 'is-invalid' : ''}`}
                  placeholder="Enter full name"
                  value={formData.fullName}
                  onChange={handleInputChange}
                  disabled={submitting || loadingCustomer || (!isEditMode && Boolean(createdRmCustomerId))}
                  required
                />
              </div>
              {fieldErrors.fullName && <div className="form-field-error">{fieldErrors.fullName}</div>}
            </div>

            {/* Mobile Number */}
            <div className="form-group">
              <label className="form-label" htmlFor="mobileNumber">
                Mobile Number<span className="required-star">*</span>
              </label>
              <div className="compact-input-wrapper">
                <span className="compact-input-icon">
                  <Phone size={16} strokeWidth={1.8} />
                </span>
                <input
                  id="mobileNumber"
                  type="tel"
                  name="mobileNumber"
                  className={`form-input compact-input--with-icon ${fieldErrors.mobileNumber ? 'is-invalid' : ''}`}
                  placeholder="Enter 10 digit mobile number"
                  value={formData.mobileNumber}
                  onChange={handleInputChange}
                  maxLength={10}
                  disabled={submitting || loadingCustomer || (!isEditMode && Boolean(createdRmCustomerId))}
                  required
                />
              </div>
              {fieldErrors.mobileNumber && <div className="form-field-error">{fieldErrors.mobileNumber}</div>}
            </div>

            {/* Email (Optional) */}
            <div className="form-group">
              <label className="form-label" htmlFor="email">
                Email (Optional)
              </label>
              <div className="compact-input-wrapper">
                <span className="compact-input-icon">
                  <Mail size={16} strokeWidth={1.8} />
                </span>
                <input
                  id="email"
                  type="email"
                  name="email"
                  className={`form-input compact-input--with-icon ${fieldErrors.email ? 'is-invalid' : ''}`}
                  placeholder="Enter email address"
                  value={formData.email}
                  onChange={handleInputChange}
                  disabled={submitting || loadingCustomer || (!isEditMode && Boolean(createdRmCustomerId))}
                />
              </div>
              {fieldErrors.email && <div className="form-field-error">{fieldErrors.email}</div>}
            </div>
          </div>
        </div>

        <div className="compact-divider" />

        {/* Section 2: Loan Requirement */}
        <div className="form-section">
          <div className="form-section-header">
            <div className="form-section-icon-badge">
              <CreditCard size={15} strokeWidth={2} />
            </div>
            <h3 className="form-section-title">Loan Requirement</h3>
          </div>

          <div className="form-grid-3">
            {/* Loan Type */}
            <div className="form-group">
              <label className="form-label" htmlFor="loanTypeId">
                Loan Type<span className="required-star">*</span>
              </label>
              <Select
                id="loanTypeId"
                name="loanTypeId"
                value={formData.loanTypeId}
                onChange={(val) => handleSelectChange('loanTypeId', val)}
                options={loanTypeOptions}
                placeholder={loanTypePlaceholder}
                disabled={loadingCustomer || loadingMasters || !!mastersError || submitting || (!isEditMode && Boolean(createdRmCustomerId))}
                error={Boolean(fieldErrors.loanTypeId)}
                icon={<Landmark size={16} strokeWidth={1.8} />}
              />
              {fieldErrors.loanTypeId && <div className="form-field-error">{fieldErrors.loanTypeId}</div>}
            </div>

            {/* Loan Product */}
            <div className="form-group">
              <label className="form-label" htmlFor="loanProductId">
                Loan Product<span className="required-star">*</span>
              </label>
              <Select
                id="loanProductId"
                name="loanProductId"
                value={formData.loanProductId}
                onChange={(val) => handleSelectChange('loanProductId', val)}
                options={loanProductOptions}
                placeholder={loanProductPlaceholder}
                disabled={loadingCustomer || !formData.loanTypeId || loadingMasters || !!mastersError || submitting || (!isEditMode && Boolean(createdRmCustomerId))}
                error={Boolean(fieldErrors.loanProductId)}
                icon={<Target size={16} strokeWidth={1.8} />}
              />
              {fieldErrors.loanProductId && <div className="form-field-error">{fieldErrors.loanProductId}</div>}
            </div>

            {/* Employment Type */}
            <div className="form-group">
              <label className="form-label" htmlFor="employmentTypeId">
                Employment Type<span className="required-star">*</span>
              </label>
              <Select
                id="employmentTypeId"
                name="employmentTypeId"
                value={formData.employmentTypeId}
                onChange={(val) => handleSelectChange('employmentTypeId', val)}
                options={employmentTypeOptions}
                placeholder={employmentPlaceholder}
                disabled={loadingCustomer || loadingMasters || !!mastersError || submitting || (!isEditMode && Boolean(createdRmCustomerId))}
                error={Boolean(fieldErrors.employmentTypeId)}
                icon={<Briefcase size={16} strokeWidth={1.8} />}
              />
              {fieldErrors.employmentTypeId && <div className="form-field-error">{fieldErrors.employmentTypeId}</div>}
            </div>

            {/* Expected Loan Amount */}
            <div className="form-group">
              <label className="form-label" htmlFor="expectedAmount">
                Expected Loan Amount (₹)<span className="required-star">*</span>
              </label>
              <div className="compact-input-wrapper">
                <span className="compact-input-icon">
                  <IndianRupee size={16} strokeWidth={1.8} />
                </span>
                <input
                  id="expectedAmount"
                  type="text"
                  inputMode="numeric"
                  name="expectedAmount"
                  className={`form-input compact-input--with-icon ${fieldErrors.expectedAmount ? 'is-invalid' : ''}`}
                  placeholder="Enter expected loan amount"
                  value={formData.expectedAmount}
                  onChange={handleInputChange}
                  disabled={submitting || loadingCustomer || (!isEditMode && Boolean(createdRmCustomerId))}
                  required
                />
              </div>
              {fieldErrors.expectedAmount && <div className="form-field-error">{fieldErrors.expectedAmount}</div>}
            </div>
          </div>

          {/* Remarks */}
          <div className="form-grid-full">
            <div className="form-group">
              <label className="form-label" htmlFor="remarks">
                Remarks <span className="required-star">*</span>
              </label>
              <textarea
                id="remarks"
                name="remarks"
                className={`form-textarea ${fieldErrors.remarks ? 'is-invalid' : ''}`}
                placeholder="Enter any remarks"
                rows={3}
                value={formData.remarks}
                onChange={handleInputChange}
                disabled={submitting || loadingCustomer || (!isEditMode && Boolean(createdRmCustomerId))}
                required
              />
              {fieldErrors.remarks && <div className="form-field-error">{fieldErrors.remarks}</div>}
            </div>
          </div>
        </div>

        {/* Section 3: Required Documents (when Employment Type is selected) */}
        {formData.employmentTypeId && (
          <>
            <div className="compact-divider" />
            <div className="form-section">
              <div className="form-section-header">
                <div className="form-section-icon-badge">
                  <FileText size={15} strokeWidth={2} />
                </div>
                <h3 className="form-section-title">
                  Required Documents {loadingMapping && <span className="section-subtitle">(Loading required documents...)</span>}
                </h3>
              </div>

              {mappingError && (
                <div className="add-customer-error-banner">
                  <AlertCircle size={18} />
                  <span>{mappingError}</span>
                </div>
              )}

              <div className="documents-grid">
                {documentMappings.length === 0 && !loadingMapping && !mappingError && (
                  <p style={{ color: '#7A9485', fontSize: '13.5px', gridColumn: '1 / -1', margin: '4px 0' }}>
                    No documents configured for this employment type.
                  </p>
                )}

                {documentMappings.map((mapping) => {
                  const docName = mapping.documentTypeName || 'Document';
                  const isMultiple = docName.toLowerCase().includes('other');
                  const files = selectedFiles[mapping.docKey];
                  const hasFile = isMultiple ? files && files.length > 0 : Boolean(files);
                  const IconComponent = getDocumentIcon(docName);
                  const existingDoc = existingCustomerDocs.find((d) => {
                    if (mapping.customerDocumentTypeId && Number(d.customerDocumentTypeId) === Number(mapping.customerDocumentTypeId)) {
                      return true;
                    }
                    if (mapping.documentTypeId && Number(d.documentTypeId) === Number(mapping.documentTypeId)) {
                      return true;
                    }
                    return false;
                  });
                  const isUploaded = Boolean(existingDoc) || uploadedDocTypeIds.has(mapping.docKey);

                  return (
                    <div
                      key={mapping.docKey}
                      className={`document-upload-card ${hasFile || isUploaded ? 'has-file' : ''}`}
                    >
                      <div className="document-card-top">
                        <div className="document-icon-badge">
                          <IconComponent size={16} strokeWidth={1.8} />
                        </div>
                        <div className="document-card-info">
                          <h4>
                            {docName}
                            {mapping.isMandatory && <span className="required-star">*</span>}
                          </h4>
                          {!hasFile && !isUploaded && (
                            <>
                              <p>Upload clear image of {docName}</p>
                              <p className="document-card-subtitle">
                                {isMultiple ? 'Upload multiple files' : 'JPG, PNG or PDF (Max. 10MB)'}
                              </p>
                            </>
                          )}
                        </div>
                      </div>

                      {hasFile ? (
                        isMultiple ? (
                          <div className="file-preview-box" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: '8px' }}>
                            {files.map((file, index) => (
                              <div
                                key={index}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  width: '100%',
                                  padding: '4px',
                                  border: '1px solid #E2E8E5',
                                  borderRadius: '4px',
                                }}
                              >
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                  <FileText size={14} color="#1A7A3C" />
                                  <div className="file-preview-details" style={{ margin: 0 }}>
                                    <span
                                      className="file-preview-name"
                                      style={{ maxWidth: '120px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                                    >
                                      {file.name}
                                    </span>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  className="file-remove-btn"
                                  onClick={() => handleRemoveFile(mapping.docKey, index)}
                                  style={{ padding: '2px 4px', background: 'transparent', border: 'none' }}
                                  disabled={submitting}
                                >
                                  <Trash2 size={13} color="#EF4444" />
                                </button>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="file-preview-box">
                            {previews[mapping.docKey] ? (
                              <img
                                src={previews[mapping.docKey]}
                                alt={`${docName} Preview`}
                                className="thumbnail-preview-img"
                                onClick={() => setModalImage({ src: previews[mapping.docKey], title: docName })}
                              />
                            ) : (
                              <IconComponent size={18} className="document-icon-badge" />
                            )}
                            <div className="file-preview-details">
                              <span className="file-preview-name">{files.name}</span>
                              <span className="file-preview-size">({formatFileSize(files.size)})</span>
                            </div>
                            {previews[mapping.docKey] && (
                              <button
                                type="button"
                                className="action-view"
                                onClick={() => setModalImage({ src: previews[mapping.docKey], title: docName })}
                              >
                                <Eye size={14} />
                              </button>
                            )}
                          </div>
                        )
                      ) : isUploaded ? (
                        <div className="file-preview-box" style={{ background: '#F0FDF4', border: '1px solid #BBF7D0' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', width: '100%' }}>
                            <CheckCircle2 size={18} color="#16A34A" style={{ flexShrink: 0 }} />
                            <div className="file-preview-details" style={{ margin: 0 }}>
                              <span className="file-preview-name" style={{ color: '#166534', fontWeight: 600 }}>
                                {existingDoc?.fileName || existingDoc?.documentName || 'Saved Document'}
                              </span>
                            </div>
                          </div>
                        </div>
                      ) : null}

                      <div className="file-actions-row">
                        <label className={`file-upload-btn ${submitting ? 'disabled' : ''}`}>
                          <Upload size={13} strokeWidth={2} />
                          <span>
                            {hasFile
                              ? isMultiple
                                ? 'Add More'
                                : 'Change'
                              : isUploaded
                              ? 'Change Document'
                              : isMultiple
                              ? 'Choose Files'
                              : 'Upload Document'}
                          </span>
                          <input
                            type="file"
                            multiple={isMultiple}
                            className="file-input-hidden"
                            accept=".pdf,.jpg,.jpeg,.png"
                            onChange={(e) => handleFileChange(e, mapping.docKey, isMultiple)}
                            disabled={submitting}
                          />
                        </label>
                        {hasFile && !isMultiple && (
                          <button
                            type="button"
                            className="file-remove-btn"
                            onClick={() => handleRemoveFile(mapping.docKey)}
                            disabled={submitting}
                          >
                            <Trash2 size={13} />
                            <span>Remove</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        )}

        {/* Action Buttons */}
        <div className="form-actions">
          <button
            type="button"
            className="btn-cancel"
            onClick={handleCancel}
            disabled={submitting}
          >
            <X size={15} strokeWidth={2} /> Cancel
          </button>
          <button
            type="submit"
            className="btn-submit"
            disabled={submitting || loadingCustomer || !rmId}
          >
            {submitting ? (
              <>
                <RefreshCw size={15} className="animate-spin" /> {isEditMode ? 'Updating Customer...' : 'Submitting...'}
              </>
            ) : isEditMode ? (
              <>
                Update Customer <ArrowRight size={15} strokeWidth={2} />
              </>
            ) : createdRmCustomerId && hasPendingUploads && !documentsReadyForSubmission ? (
              <>
                Retry Document Uploads <ArrowRight size={15} strokeWidth={2} />
              </>
            ) : (
              'Save'
            )}
          </button>
          {!isEditMode && createdRmCustomerId && documentsReadyForSubmission && (
            <button
              type="button"
              className="btn-submit"
              onClick={handleSubmitToRm}
              disabled={submitting || loadingCustomer || !rmId}
            >
              {submitting ? (
                <>
                  <RefreshCw size={15} className="animate-spin" /> Submitting to RM...
                </>
              ) : (
                <>
                  Submit to RM Verification <ArrowRight size={15} strokeWidth={2} />
                </>
              )}
            </button>
          )}
        </div>
      </form>

      {/* Image Preview Modal */}
      {modalImage && (
        <div className="image-modal-backdrop" onClick={() => setModalImage(null)}>
          <div className="image-modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="image-modal-header">
              <span className="image-modal-title">{modalImage.title}</span>
              <button
                type="button"
                className="image-modal-close"
                onClick={() => setModalImage(null)}
              >
                <X size={18} />
              </button>
            </div>
            <img src={modalImage.src} alt={modalImage.title} className="image-modal-img" />
          </div>
        </div>
      )}
    </div>
  );
}
