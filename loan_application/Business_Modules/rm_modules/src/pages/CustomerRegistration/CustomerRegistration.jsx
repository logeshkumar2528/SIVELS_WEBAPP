import { apiFetch } from '../../../../../Core/src/api/apiFetch';
import { API_BASE_URL } from '../../../../../Core/src/api/apiConfig';
import { getAccessToken } from '../../../../../Core/src/auth/tokenStore';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { User, Users, FileText, Calendar, Phone, Mail, UserCheck } from 'lucide-react';
import iconMap from '../../config/iconMap';
import InfoBar from '../../components/InfoBar/InfoBar';
import WizardProgress from '../../components/WizardProgress/WizardProgress';
import Button from '../../components/Button/Button';
import Select from '../../components/Select/Select';
import DatePicker from '../../components/DatePicker/DatePicker';
import { ROUTES } from '../../config/routeConfig';
import { APPLICATION_WIZARD_STEPS } from '../../config/applicationWizard';
import { useApplicationDraftStore } from '../../state/ApplicationDraftContext';
import {
  getApplicantCount,
  buildApplicationDisplayId,
  resolveLatestApplicantAadhaar,
  resolveLatestCoApplicantAadhaar,
  loadApplicantAadhaarUrl,
  loadCoApplicantAadhaarUrl,
  splitFullName,
} from '../applicationWizard/flowUtils';
import Modal from '../../components/Modal/Modal';
import ErrorPopup from '../../components/ErrorPopup/ErrorPopup';
import { formatDateTime, normalizeDateOfBirth, serializeDateOfBirth, toIstDateInput } from '../../utils/dateHelper';
import ApplicationTopSummary from '../../components/ApplicationTopSummary/ApplicationTopSummary';
import ApplicationLockBanner from '../../components/ApplicationLockBanner/ApplicationLockBanner';
import rmCustomerService from '../../services/rmCustomerService';
import './CustomerRegistration.css';
import { getCurrentRMContext } from '../../utils/rmContext';

function digitsOnly(value) {
  return String(value || '').replace(/[^\d]/g, '');
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
}

function isValidPan(value) {
  return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(String(value || '').trim().toUpperCase());
}

function isValidDate(value) {
  const normalized = normalizeDateOfBirth(value);
  return Boolean(normalized) && normalized <= toIstDateInput();
}


function composeFullName(person = {}) {
  return [person.firstName, person.middleName, person.lastName]
    .map((part) => String(part || '').trim())
    .filter(Boolean)
    .join(' ');
}

function firstNonBlank(...values) {
  return values.find(
    (value) => typeof value === 'string' && value.trim().length > 0,
  ) ?? '';
}

function createEmptyPerson(overrides = {}) {
  return {
    personalInformationId: overrides.personalInformationId || null,
    relationshipWithApplicant: overrides.relationshipWithApplicant ?? '',
    title: overrides.title ?? '',
    firstName: overrides.firstName ?? '',
    middleName: overrides.middleName ?? '',
    lastName: overrides.lastName ?? '',
    fatherOrSpouseName: overrides.fatherOrSpouseName ?? '',
    mothersMaidenName: overrides.mothersMaidenName ?? '',
    dateOfBirth: normalizeDateOfBirth(overrides.dateOfBirth),
    religion: overrides.religion ?? '',
    category: overrides.category ?? '',
    gender: overrides.gender ?? '',
    maritalStatus: overrides.maritalStatus ?? '',
    mobileNo: overrides.mobileNo ?? '',
    emailId: overrides.emailId ?? '',
    panCardNo: overrides.panCardNo ?? '',
  };
}

const RELATIONSHIP_MAP = {
  self: 1,
  spouse: 2,
  father: 3,
  mother: 4,
  son: 5,
  daughter: 6,
  brother: 7,
  sister: 8,
  other: 15,
};

function resolveRelationshipId(value, isPrimary = false, options = []) {
  if (value !== undefined && value !== null && value !== '') {
    const num = Number(value);
    if (!isNaN(num) && num > 0) {
      return num;
    }
    if (typeof value === 'string') {
      const clean = value.trim().toLowerCase();
      if (options && options.length > 0) {
        const found = options.find(
          (opt) =>
            typeof opt.label === 'string' &&
            opt.label.trim().toLowerCase() === clean
        );
        if (found && !isNaN(Number(found.value)) && Number(found.value) > 0) {
          return Number(found.value);
        }
      }
      if (RELATIONSHIP_MAP[clean]) {
        return RELATIONSHIP_MAP[clean];
      }
    }
  }

  if (isPrimary) {
    if (options && options.length > 0) {
      const selfOpt = options.find(
        (opt) => typeof opt.label === 'string' && opt.label.trim().toLowerCase() === 'self'
      );
      if (selfOpt && !isNaN(Number(selfOpt.value)) && Number(selfOpt.value) > 0) {
        return Number(selfOpt.value);
      }
    }
    return 1;
  }

  return 15;
}

function resolveMasterId(value, options = [], defaultVal = null) {
  if (value !== undefined && value !== null && value !== '') {
    const num = Number(value);
    if (!isNaN(num) && num > 0) return num;
    if (typeof value === 'string' && options && options.length > 0) {
      const clean = value.trim().toLowerCase();
      const found = options.find(
        (opt) =>
          typeof opt.label === 'string' &&
          opt.label.trim().toLowerCase() === clean
      );
      if (found && !isNaN(Number(found.value)) && Number(found.value) > 0) {
        return Number(found.value);
      }
    }
  }
  return defaultVal;
}

function buildPersonalInformationState(appData) {
  const saved = appData.registration?.personalInformation || appData.sections?.personalInformation || appData.registration || {};
  const savedApplicant = saved.applicant || saved.primaryApplicant || {};
  const savedCoApplicants = Array.isArray(saved.coApplicants) ? saved.coApplicants : [];
  const rawCustomerName = appData.customerName || appData.fullName || savedApplicant.fullName || '';
  const coApplicantCount = getApplicantCount(appData);

  // Map co-applicants first so we know their valid IDs
  const coApplicants = Array.from({ length: coApplicantCount }, (_, index) => {
    const current = savedCoApplicants[index] || {};
    return createEmptyPerson({
      personalInformationId: current.personalInformationId || null,
      relationshipWithApplicant: current.relationshipWithApplicant ?? current.relationship ?? '',
      title: current.title ?? '',
      firstName: current.firstName ?? '',
      middleName: current.middleName ?? '',
      lastName: current.lastName ?? '',
      fatherOrSpouseName: current.fatherOrSpouseName ?? '',
      mothersMaidenName: current.mothersMaidenName ?? '',
      dateOfBirth: current.dateOfBirth ?? current.DateOfBirth ?? current.dob ?? '',
      religion: current.religion ?? '',
      category: current.category ?? '',
      gender: current.gender ?? '',
      maritalStatus: current.maritalStatus ?? '',
      mobileNo: current.mobileNo ?? current.mobile ?? '',
      emailId: current.emailId ?? current.email ?? '',
      panCardNo: current.panCardNo ?? current.panNumber ?? '',
    });
  });

  const coApplicantIds = new Set(
    coApplicants
      .map((c) => c.personalInformationId)
      .filter(Boolean)
      .map(Number)
  );

  // Detect collision: Does savedApplicant share personalInformationId with any co-applicant?
  const applicantId = savedApplicant.personalInformationId;
  const isCollision = applicantId && coApplicantIds.has(Number(applicantId));

  // If collision detected, do not reuse the co-applicant's personal row or personal details
  const cleanApplicantRow = isCollision
    ? {
        personalInformationId: null,
        title: '',
        relationshipWithApplicant: 'SELF',
        fatherOrSpouseName: '',
        mothersMaidenName: '',
        dateOfBirth: '',
        religion: '',
        category: '',
        maritalStatus: '',
      }
    : savedApplicant;

  const hasSavedStructuredName =
    (cleanApplicantRow.firstName !== undefined && cleanApplicantRow.firstName !== null && String(cleanApplicantRow.firstName).trim() !== '') ||
    (cleanApplicantRow.middleName !== undefined && cleanApplicantRow.middleName !== null && String(cleanApplicantRow.middleName).trim() !== '') ||
    (cleanApplicantRow.lastName !== undefined && cleanApplicantRow.lastName !== null && String(cleanApplicantRow.lastName).trim() !== '');

  let initialFirstName = cleanApplicantRow.firstName || '';
  let initialMiddleName = cleanApplicantRow.middleName || '';
  let initialLastName = cleanApplicantRow.lastName || '';

  if (!hasSavedStructuredName && rawCustomerName) {
    const split = splitFullName(rawCustomerName);
    initialFirstName = split.firstName;
    initialMiddleName = split.middleName;
    initialLastName = split.lastName;
  }

  const applicant = createEmptyPerson({
    personalInformationId: cleanApplicantRow.personalInformationId || null,
    relationshipWithApplicant: cleanApplicantRow.relationshipWithApplicant || 'SELF',
    title: cleanApplicantRow.title ?? '',
    firstName: initialFirstName,
    middleName: initialMiddleName,
    lastName: initialLastName,
    fatherOrSpouseName: cleanApplicantRow.fatherOrSpouseName || '',
    mothersMaidenName: cleanApplicantRow.mothersMaidenName || '',
    dateOfBirth: cleanApplicantRow.dateOfBirth || cleanApplicantRow.DateOfBirth || cleanApplicantRow.dob || '',
    religion: cleanApplicantRow.religion ?? '',
    category: cleanApplicantRow.category ?? '',
    gender: cleanApplicantRow.gender || appData.gender || '',
    maritalStatus: cleanApplicantRow.maritalStatus ?? '',
    mobileNo: cleanApplicantRow.mobileNo || appData.mobile || appData.mobileNumber || '',
    emailId: cleanApplicantRow.emailId || appData.email || '',
    panCardNo: cleanApplicantRow.panCardNo || appData.panNumber || '',
  });

  return {
    applicant,
    coApplicants,
  };
}

function buildRegistrationPayload(form, baseData = {}, applicantDisplayName = '') {
  const applicantName = composeFullName(form.applicant);
  return {
    registration: {
      personalInformation: form,
      primaryApplicant: form.applicant,
      coApplicants: form.coApplicants,
      coApplicantsCount: form.coApplicants.length,
    },
    sections: {
      personalInformation: form,
    },
    applicantDisplayName: applicantDisplayName || baseData.applicantDisplayName || baseData.customerName || baseData.fullName || '',
    customerName: applicantName || baseData.customerName || '',
    mobile: form.applicant.mobileNo || baseData.mobile || '',
    gender: form.applicant.gender || baseData.gender || '',
    status: baseData.status || 'Customer Registration',
  };
}

function validatePerson(person, { isCoApplicant = false } = {}) {
  const errors = {};

  if (isCoApplicant && (!person.relationshipWithApplicant || String(person.relationshipWithApplicant).trim() === '')) {
    errors.relationshipWithApplicant = 'Relationship with Applicant is required';
  }

  if (!person.title || String(person.title).trim() === '') {
    errors.title = 'Title is required';
  }

  if (!String(person.firstName || '').trim()) {
    errors.firstName = 'First name is required';
  }

  // middleName is OPTIONAL

  if (!String(person.lastName || '').trim()) {
    errors.lastName = 'Last name is required';
  }

  if (!String(person.fatherOrSpouseName || '').trim()) {
    errors.fatherOrSpouseName = "Father's / Spouse name is required";
  }

  if (!String(person.mothersMaidenName || '').trim()) {
    errors.mothersMaidenName = "Mother's maiden name is required";
  }

  if (!person.dateOfBirth || !String(person.dateOfBirth).trim()) {
    errors.dateOfBirth = 'Date of birth is required';
  } else if (!isValidDate(person.dateOfBirth)) {
    errors.dateOfBirth = 'Please enter a valid date of birth';
  }

  if (!person.religion || String(person.religion).trim() === '') {
    errors.religion = 'Religion is required';
  }

  if (!person.category || String(person.category).trim() === '') {
    errors.category = 'Category is required';
  }

  if (!person.gender || String(person.gender).trim() === '') {
    errors.gender = 'Gender is required';
  }

  if (!person.maritalStatus || String(person.maritalStatus).trim() === '') {
    errors.maritalStatus = 'Marital status is required';
  }

  const mobileClean = digitsOnly(person.mobileNo);
  if (!mobileClean) {
    errors.mobileNo = 'Mobile number is required';
  } else if (mobileClean.length !== 10) {
    errors.mobileNo = 'Mobile number must be exactly 10 digits';
  }

  // emailId is OPTIONAL; if provided, must be valid email format
  if (person.emailId && String(person.emailId).trim() && !isValidEmail(person.emailId)) {
    errors.emailId = 'Please enter a valid email address';
  }

  return errors;
}

function PersonCard({
  heading,
  person,
  onChange,
  errors,
  relationshipMode = 'readOnly',
  relationshipOptions = [],
  titleOptions = [],
  categoryOptions = [],
  genderOptions = [],
  maritalStatusOptions = [],
  religionOptions = [],
  isLoadingMasters = false,
  isCoApplicant = false,
}) {
  const handleChange = (field, value) => onChange(field, value);

  return (
    <div className="cr-person-card">
      <div className="cr-person-card__header">
        <div className="cr-person-card__title">{heading}</div>
        <span className={`badge ${isCoApplicant ? 'badge--warning' : 'badge--success'}`}>
          {isCoApplicant ? 'CO-APPLICANT' : 'APPLICANT'}
        </span>
      </div>

      <div className="cr-person-card__body">
        <div className="cr-form-grid">
          <div className="cr-field">
            <label className="form-label">
              Relationship with Applicant{isCoApplicant && <span className="rm-required-star">*</span>}
            </label>
            <div className="cr-input-wrapper">
              {relationshipMode === 'select' ? (
                <Select
                  error={!!errors.relationshipWithApplicant}
                  value={person.relationshipWithApplicant}
                  onChange={(val) => handleChange('relationshipWithApplicant', val)}
                  placeholder={isLoadingMasters ? "Loading..." : "Select relationship"}
                  options={relationshipOptions}
                  disabled={isLoadingMasters}
                />
              ) : (
                <div className="cr-input-readonly">
                  <User size={14} className="cr-input-icon" />
                  <span>{person.relationshipWithApplicant}</span>
                </div>
              )}
            </div>
            {errors.relationshipWithApplicant && (
              <span className="cr-field-error">{errors.relationshipWithApplicant}</span>
            )}
          </div>

          <div className="cr-field">
            <label className="form-label">Title <span className="rm-required-star">*</span></label>
            <div className="cr-input-wrapper">
              <Select
                error={!!errors.title}
                value={person.title}
                onChange={(val) => handleChange('title', val)}
                placeholder={isLoadingMasters ? "Loading..." : "Select title"}
                options={titleOptions}
                disabled={isLoadingMasters}
                icon={<User size={14} />}
              />
            </div>
            {errors.title && <span className="cr-field-error">{errors.title}</span>}
          </div>

          <div className="cr-field">
            <label className="form-label">
              First Name <span className="rm-required-star">*</span>
            </label>
            <div className="cr-input-wrapper">
              <User className="cr-input-icon" size={14} />
              <input
                className={`form-input cr-input cr-input--with-icon ${errors.firstName ? 'cr-input--invalid' : ''}`}
                type="text"
                value={person.firstName}
                onChange={(event) => handleChange('firstName', event.target.value)}
              />
            </div>
            {errors.firstName && <span className="cr-field-error">{errors.firstName}</span>}
          </div>

          <div className="cr-field">
            <label className="form-label">
              Middle Name <span className="cr-optional-label">(Optional)</span>
            </label>
            <div className="cr-input-wrapper">
              <User className="cr-input-icon" size={14} />
              <input
                className="form-input cr-input cr-input--with-icon"
                type="text"
                value={person.middleName}
                onChange={(event) => handleChange('middleName', event.target.value)}
              />
            </div>
          </div>

          <div className="cr-field cr-field--full">
            <label className="form-label">
              Last Name <span className="rm-required-star">*</span>
            </label>
            <div className="cr-input-wrapper">
              <User className="cr-input-icon" size={14} />
              <input
                className={`form-input cr-input cr-input--with-icon ${errors.lastName ? 'cr-input--invalid' : ''}`}
                type="text"
                value={person.lastName}
                onChange={(event) => handleChange('lastName', event.target.value)}
              />
            </div>
            {errors.lastName && <span className="cr-field-error">{errors.lastName}</span>}
          </div>

          <div className="cr-field cr-field--full">
            <label className="form-label">
              Father's / Spouse Name <span className="rm-required-star">*</span>
            </label>
            <div className="cr-input-wrapper">
              <User className="cr-input-icon" size={14} />
              <input
                className={`form-input cr-input cr-input--with-icon ${errors.fatherOrSpouseName ? 'cr-input--invalid' : ''}`}
                type="text"
                value={person.fatherOrSpouseName}
                onChange={(event) => handleChange('fatherOrSpouseName', event.target.value)}
              />
            </div>
            {errors.fatherOrSpouseName && <span className="cr-field-error">{errors.fatherOrSpouseName}</span>}
          </div>

          <div className="cr-field cr-field--full">
            <label className="form-label">Mother's Maiden Name <span className="rm-required-star">*</span></label>
            <div className="cr-input-wrapper">
              <User className="cr-input-icon" size={14} />
              <input
                className={`form-input cr-input cr-input--with-icon ${errors.mothersMaidenName ? 'cr-input--invalid' : ''}`}
                type="text"
                value={person.mothersMaidenName}
                onChange={(event) => handleChange('mothersMaidenName', event.target.value)}
              />
            </div>
            {errors.mothersMaidenName && <span className="cr-field-error">{errors.mothersMaidenName}</span>}
          </div>

          <div className="cr-field">
            <label className="form-label">
              Date of Birth <span className="rm-required-star">*</span>
            </label>
            <div className="cr-input-wrapper">
              <DatePicker
                error={!!errors.dateOfBirth}
                value={person.dateOfBirth}
                max={toIstDateInput()}
                onChange={(val) => handleChange('dateOfBirth', val)}
                calendarDate
                placeholder="DD/MM/YYYY"
              />
            </div>
            {errors.dateOfBirth && <span className="cr-field-error">{errors.dateOfBirth}</span>}
          </div>

          <div className="cr-field">
            <label className="form-label">Religion <span className="rm-required-star">*</span></label>
            <div className="cr-input-wrapper">
              <Select
                error={!!errors.religion}
                value={person.religion}
                onChange={(val) => handleChange('religion', val)}
                placeholder={isLoadingMasters ? "Loading..." : "Select religion"}
                options={religionOptions}
                disabled={isLoadingMasters}
                icon={<FileText size={14} />}
              />
            </div>
            {errors.religion && <span className="cr-field-error">{errors.religion}</span>}
          </div>

          <div className="cr-field">
            <label className="form-label">Category <span className="rm-required-star">*</span></label>
            <div className="cr-input-wrapper">
              <Select
                error={!!errors.category}
                value={person.category}
                onChange={(val) => handleChange('category', val)}
                placeholder={isLoadingMasters ? "Loading..." : "Select category"}
                options={categoryOptions}
                disabled={isLoadingMasters}
                icon={<FileText size={14} />}
              />
            </div>
            {errors.category && <span className="cr-field-error">{errors.category}</span>}
          </div>

          <div className="cr-field">
            <label className="form-label">Gender <span className="rm-required-star">*</span></label>
            <div className="cr-input-wrapper">
              <Select
                error={!!errors.gender}
                value={person.gender}
                onChange={(val) => handleChange('gender', val)}
                placeholder={isLoadingMasters ? "Loading..." : "Select gender"}
                options={genderOptions}
                disabled={isLoadingMasters}
                icon={<User size={14} />}
              />
            </div>
            {errors.gender && <span className="cr-field-error">{errors.gender}</span>}
          </div>

          <div className="cr-field">
            <label className="form-label">Marital Status <span className="rm-required-star">*</span></label>
            <div className="cr-input-wrapper">
              <Select
                error={!!errors.maritalStatus}
                value={person.maritalStatus}
                onChange={(val) => handleChange('maritalStatus', val)}
                placeholder={isLoadingMasters ? "Loading..." : "Select marital status"}
                options={maritalStatusOptions}
                disabled={isLoadingMasters}
                icon={<UserCheck size={14} />}
              />
            </div>
            {errors.maritalStatus && <span className="cr-field-error">{errors.maritalStatus}</span>}
          </div>

          <div className="cr-field">
            <label className="form-label">
              Mobile No. <span className="rm-required-star">*</span>
            </label>
            <div className="cr-input-wrapper">
              <Phone className="cr-input-icon" size={14} />
              <input
                className={`form-input cr-input cr-input--with-icon ${errors.mobileNo ? 'cr-input--invalid' : ''}`}
                type="tel"
                inputMode="numeric"
                maxLength={10}
                value={person.mobileNo}
                onChange={(event) => handleChange('mobileNo', event.target.value)}
              />
            </div>
            {errors.mobileNo && <span className="cr-field-error">{errors.mobileNo}</span>}
          </div>

          <div className="cr-field">
            <label className="form-label">
              Email ID
            </label>
            <div className="cr-input-wrapper">
              <Mail className="cr-input-icon" size={14} />
              <input
                className={`form-input cr-input cr-input--with-icon ${errors.emailId ? 'cr-input--invalid' : ''}`}
                type="email"
                value={person.emailId}
                onChange={(event) => handleChange('emailId', event.target.value)}
              />
            </div>
            {errors.emailId && <span className="cr-field-error">{errors.emailId}</span>}
          </div>

        </div>
      </div>
    </div>
  );
}

export default function CustomerRegistration() {
  const navigate = useNavigate();
  const { applicationId } = useParams();
  const [searchParams] = useSearchParams();
  const isViewMode = searchParams.get('mode') === 'view';
  const appId = applicationId;
  const { applications, getApplication, ensureApplication, saveApplication, loadApplicationFromBackend } = useApplicationDraftStore();
  const [form, setForm] = useState(() => buildPersonalInformationState(getApplication(appId)));
  const [applicantHeaderName, setApplicantHeaderName] = useState(() => {
    const initialData = getApplication(appId);
    return initialData.customerName || initialData.fullName || initialData.applicantName || 'Applicant';
  });
  const [errors, setErrors] = useState({});
  const [errorPopup, setErrorPopup] = useState(null);
  const hasUserEditedRef = useRef(false);
  const aadhaarPrefillLoadedRef = useRef(new Set());
  const aadhaarPrefillPendingRef = useRef(new Set());
  const formRef = useRef(form);
  formRef.current = form;
  const prevAppIdRef = useRef(appId);

  const [isLoadingMasters, setIsLoadingMasters] = useState(false);
  const [titleOptions, setTitleOptions] = useState([]);
  const [categoryOptions, setCategoryOptions] = useState([]);
  const [genderOptions, setGenderOptions] = useState([]);
  const [maritalStatusOptions, setMaritalStatusOptions] = useState([]);
  const [relationshipOptions, setRelationshipOptions] = useState([]);
  const [religionOptions, setReligionOptions] = useState([]);

  useEffect(() => {
    ensureApplication(appId);
    if (loadApplicationFromBackend) {
      loadApplicationFromBackend(appId);
    }
  }, [appId, ensureApplication, loadApplicationFromBackend]);

  useEffect(() => {
    let active = true;
    async function fetchCustomerDetails() {
      if (!appId) return;
      const currentAppData = getApplication(appId);
      // Skip redundant API call if customer name is already present in hydrated state
      if (currentAppData?.customerName || currentAppData?.fullName || currentAppData?.applicantName) {
        return;
      }
      try {
        const baseUrl = API_BASE_URL;
        const res = await apiFetch(`${baseUrl}/AgentAddCustomer/${appId}`);
        if (res.ok) {
          const data = await res.json();
          const record = Array.isArray(data) ? data[0] : (data?.value ? data.value[0] : data);
          if (active && record) {
            const custName = record.fullName || record.customerName || '';
            saveApplication(appId, {
              agentCustomerId: record.agentCustomerId || record.AgentCustomerId || appId,
              customerName: custName,
              mobile: record.mobileNumber || record.mobile,
              branch: record.branch,
              createdDate: record.createdAt || record.createdDate,
              agentName: record.agentName,
            });
            if (!hasUserEditedRef.current) {
              setForm((prev) => {
                return {
                  ...prev,
                  applicant: {
                    ...prev.applicant,
                    mobileNo: record.mobileNumber || record.mobile || prev.applicant.mobileNo,
                  }
                };
              });
            }
          }
        }
      } catch (err) {
        console.error('Error fetching customer details for CustomerRegistration:', err);
      }
    }

    fetchCustomerDetails();

    return () => {
      active = false;
    };
  }, [appId, getApplication, saveApplication]);

  useEffect(() => {
    async function fetchMaster(endpoint, idField, nameField, setState, uniqueValues = false) {
      try {
        const baseUrl = API_BASE_URL;
        const res = await apiFetch(`${baseUrl}/${endpoint}`);
        if (res.ok) {
          const data = await res.json();
          if (uniqueValues) {
             const uniqueNames = [...new Set(data.map(item => item[nameField]))];
             setState(uniqueNames.map(name => ({ value: name, label: name })));
          } else {
             setState(data.map(item => {
               const val = item[idField] !== undefined ? item[idField] : item[Object.keys(item).find(k => k.toLowerCase() === idField.toLowerCase())];
               const lbl = item[nameField] !== undefined ? item[nameField] : item[Object.keys(item).find(k => k.toLowerCase() === nameField.toLowerCase())];
               return { value: val, label: lbl, raw: item };
             }));
          }
        }
      } catch (e) {
        console.error(`Failed to fetch ${endpoint}:`, e);
      }
    }

    async function loadMasters() {
      setIsLoadingMasters(true);
      await Promise.allSettled([
        fetchMaster('TitleMaster', 'titleID', 'titleName', setTitleOptions),
        fetchMaster('masters/CasteMaster', 'casteId', 'casteName', setCategoryOptions),
        fetchMaster('gender', 'genderId', 'genderName', setGenderOptions),
        fetchMaster('marital-status', 'maritalStatusId', 'maritalStatusName', setMaritalStatusOptions),
        fetchMaster('RelationshipMaster', 'relationshipId', 'relationshipName', setRelationshipOptions),
        fetchMaster('masters/ReligionMaster', 'religionId', 'religionName', setReligionOptions),
      ]);
      setIsLoadingMasters(false);
    }
    loadMasters();
  }, []);

  // getApplication is stable, so the store's applications map is what signals re-hydration.
  const appData = useMemo(() => getApplication(appId), [getApplication, appId, applications]);
  const coApplicantCount = getApplicantCount(appData);
  const applicationSteps = useMemo(() => APPLICATION_WIZARD_STEPS, []);

  useEffect(() => {
    const kyc = appData?.sections?.kycDocuments?.applicant || appData?.kycDocuments?.applicant || {};
    const kycDocumentId = kyc.kycDocumentId || kyc.applicationKYCDocumentId || kyc.ApplicationKYCDocumentId;
    const prefillKey = `app:${kycDocumentId}`;
    if (
      !kycDocumentId ||
      aadhaarPrefillLoadedRef.current.has(prefillKey) ||
      aadhaarPrefillPendingRef.current.has(prefillKey)
    ) return;

    aadhaarPrefillPendingRef.current.add(prefillKey);
    let active = true;
    (async () => {
      try {
        const response = await rmCustomerService.getAadhaarPersonalPrefill(kycDocumentId);
        const data = response?.data?.data || response?.data?.value || response?.data || response?.value || response;
        const person = Array.isArray(data) ? data[0] : data;
        if (!active) return;
        aadhaarPrefillLoadedRef.current.add(prefillKey);
        if (!person) return;
        const latestForm = formRef.current;
        const next = {
          ...latestForm,
          applicant: {
            ...latestForm.applicant,
            relationshipWithApplicant: person.relationshipId ?? person.RelationshipId ?? latestForm.applicant.relationshipWithApplicant,
            title: person.titleId ?? person.TitleId ?? latestForm.applicant.title,
            firstName: person.firstName ?? person.FirstName ?? latestForm.applicant.firstName,
            middleName: person.middleName ?? person.MiddleName ?? latestForm.applicant.middleName,
            lastName: person.lastName ?? person.LastName ?? latestForm.applicant.lastName,
            fatherOrSpouseName: firstNonBlank(
              latestForm.applicant.fatherOrSpouseName,
              person.fatherSpouseName,
              person.FatherSpouseName,
            ),
            dateOfBirth: normalizeDateOfBirth(person.dateOfBirth ?? person.DateOfBirth ?? latestForm.applicant.dateOfBirth),
            gender: person.genderId ?? person.GenderId ?? latestForm.applicant.gender,
            mobileNo: person.mobileNumber ?? person.MobileNumber ?? person.mobile ?? person.Mobile ?? person.aadhaarLinkedMobileNumber ?? person.AadhaarLinkedMobileNumber ?? latestForm.applicant.mobileNo,
          },
        };
        setForm(next);
        saveApplication(appId, buildRegistrationPayload(next, getApplication(appId), applicantHeaderName));
      } catch (error) {
        console.error('Unable to load Aadhaar personal prefill:', error);
      } finally {
        aadhaarPrefillPendingRef.current.delete(prefillKey);
      }
    })();
    return () => { active = false; };
  }, [appData, appId, form, getApplication, saveApplication, applicantHeaderName]);

  // Aadhaar verification can also belong to a co-applicant.  Hydrate each
  // co-applicant from its own KYC row instead of applying the primary
  // applicant's prefill response to the whole form.
  useEffect(() => {
    const kycApplicants = appData?.sections?.kycDocuments?.coApplicants || appData?.kycDocuments?.coApplicants || [];
    if (!Array.isArray(kycApplicants) || kycApplicants.length === 0) return undefined;

    let active = true;
    (async () => {
      const prefills = await Promise.all(kycApplicants.map(async (kyc, index) => {
        const kycDocumentId = kyc?.kycDocumentId || kyc?.applicationKYCDocumentId || kyc?.ApplicationKYCDocumentId;
        const prefillKey = `co:${index}:${kycDocumentId}`;
        if (
          !kycDocumentId ||
          aadhaarPrefillLoadedRef.current.has(prefillKey) ||
          aadhaarPrefillPendingRef.current.has(prefillKey)
        ) return null;
        aadhaarPrefillPendingRef.current.add(prefillKey);
        try {
          const response = await rmCustomerService.getAadhaarPersonalPrefill(kycDocumentId);
          const data = response?.data?.data || response?.data?.value || response?.data || response?.value || response;
          const person = Array.isArray(data) ? data[0] : data;
          return person ? { index, kycDocumentId, person } : null;
        } catch (error) {
          console.error(`Unable to load Aadhaar personal prefill for co-applicant ${index + 1}:`, error);
          return null;
        } finally {
          aadhaarPrefillPendingRef.current.delete(prefillKey);
        }
      }));

      if (!active) return;
      const validPrefills = prefills.filter(Boolean);
      if (validPrefills.length === 0) return;

      const latestForm = formRef.current;
      const next = {
        ...latestForm,
        coApplicants: latestForm.coApplicants.map((coApplicant, index) => {
          const match = validPrefills.find((item) => item.index === index);
          if (!match) return coApplicant;
          const person = match.person;
          aadhaarPrefillLoadedRef.current.add(`co:${index}:${match.kycDocumentId}`);
          return {
            ...coApplicant,
            relationshipWithApplicant: person.relationshipId ?? person.RelationshipId ?? coApplicant.relationshipWithApplicant,
            title: person.titleId ?? person.TitleId ?? coApplicant.title,
            firstName: person.firstName ?? person.FirstName ?? coApplicant.firstName,
            middleName: person.middleName ?? person.MiddleName ?? coApplicant.middleName,
            lastName: person.lastName ?? person.LastName ?? coApplicant.lastName,
            fatherOrSpouseName: firstNonBlank(
              coApplicant.fatherOrSpouseName,
              person.fatherSpouseName,
              person.FatherSpouseName,
            ),
            dateOfBirth: normalizeDateOfBirth(person.dateOfBirth ?? person.DateOfBirth ?? coApplicant.dateOfBirth),
            gender: person.genderId ?? person.GenderId ?? coApplicant.gender,
            mobileNo: person.mobileNumber ?? person.MobileNumber ?? person.mobile ?? person.Mobile ?? person.aadhaarLinkedMobileNumber ?? person.AadhaarLinkedMobileNumber ?? coApplicant.mobileNo,
          };
        }),
      };
      setForm(next);
      saveApplication(appId, buildRegistrationPayload(next, getApplication(appId), applicantHeaderName));
    })();

    return () => { active = false; };
  }, [appData, appId, form, getApplication, saveApplication, applicantHeaderName]);

  const resolvedApplicationProductDetailsId = useMemo(() => {
    const raw = (
      appData?.applicationProductDetailsId ??
      appData?.ApplicationProductDetailsId ??
      appData?.sections?.productDetails?.applicationProductDetailsId ??
      appData?.sections?.productDetails?.ApplicationProductDetailsId ??
      appData?.productDetails?.applicationProductDetailsId ??
      appData?.productDetails?.ApplicationProductDetailsId ??
      null
    );
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? num : null;
  }, [appData]);

  // Handle application switch or initial load
  useEffect(() => {
    if (prevAppIdRef.current !== appId) {
      prevAppIdRef.current = appId;
      hasUserEditedRef.current = false;
      ensureApplication(appId);
      const nextApplication = getApplication(appId);
      setForm(buildPersonalInformationState(nextApplication));
      setApplicantHeaderName(nextApplication.customerName || nextApplication.fullName || nextApplication.applicantName || 'Applicant');
      setErrors({});
    }
  }, [appId, ensureApplication, getApplication]);

  // Changes whenever hydration brings a different set of people or personal records.
  const hydratedPersonalKey = useMemo(() => {
    const saved = appData?.registration?.personalInformation || appData?.sections?.personalInformation || {};
    const people = [saved.applicant, ...(Array.isArray(saved.coApplicants) ? saved.coApplicants : [])];
    return [
      getApplicantCount(appData),
      ...people.map((p) => `${p?.personalInformationId ?? ''}:${p?.firstName ?? ''}:${p?.lastName ?? ''}`),
    ].join('|');
  }, [appData]);

  // Synchronize when hydrated customer data becomes available if user hasn't typed
  useEffect(() => {
    if (!hasUserEditedRef.current) {
      const currentData = getApplication(appId);
      if (currentData?._isHydrated) {
        setForm(buildPersonalInformationState(currentData));
      } else {
        const built = buildPersonalInformationState(currentData);
        if (built.applicant.firstName) {
          setForm((prev) => {
            if (!prev.applicant.firstName) {
              return {
                ...prev,
                applicant: {
                  ...prev.applicant,
                  firstName: built.applicant.firstName,
                  middleName: prev.applicant.middleName || built.applicant.middleName,
                  lastName: prev.applicant.lastName || built.applicant.lastName,
                },
              };
            }
            return prev;
          });
        }
      }
    }
  }, [appId, appData?._isHydrated, appData?.customerName, appData?.fullName, hydratedPersonalKey, getApplication]);

  useEffect(() => {
    if (hasUserEditedRef.current || applicantHeaderName !== 'Applicant') return;
    const loadedName = appData.customerName || appData.fullName || appData.applicantName;
    if (loadedName) setApplicantHeaderName(loadedName);
  }, [appData, applicantHeaderName]);

  const ArrowRightIcon = iconMap['ArrowRight'];
  const ArrowLeftIcon = iconMap['ArrowLeft'];
  const InfoIcon = iconMap['Info'];

  const syncForm = (nextForm) => {
    setForm(nextForm);
    const currentAppData = getApplication(appId);
    saveApplication(appId, {
      ...buildRegistrationPayload(nextForm, currentAppData, applicantHeaderName),
    });
  };

  const updatePersonField = (scope, field, value, index = null) => {
    hasUserEditedRef.current = true;
    const nextValue = field === 'dateOfBirth' ? normalizeDateOfBirth(value) : value;
    if (scope === 'applicant') {
      const nextApplicant = { ...form.applicant, [field]: nextValue };
      const fullName = composeFullName(nextApplicant);
      if (fullName) {
        setApplicantHeaderName(fullName);
      }
      const nextForm = {
        ...form,
        applicant: nextApplicant,
      };
      syncForm(nextForm);
      setErrors((current) => {
        const next = { ...current };
        delete next[`applicant.${field}`];
        return next;
      });
      return;
    }

    const nextCoApplicants = form.coApplicants.map((person, currentIndex) =>
      currentIndex === index ? { ...person, [field]: nextValue } : person
    );
    const nextForm = {
      ...form,
      coApplicants: nextCoApplicants,
    };
    syncForm(nextForm);
    setErrors((current) => {
      const next = { ...current };
      delete next[`coApplicants.${index}.${field}`];
      return next;
    });
  };

  const validateForm = () => {
    const nextErrors = {};
    const applicantErrors = validatePerson(form.applicant, { isCoApplicant: false });
    for (const [field, message] of Object.entries(applicantErrors)) {
      nextErrors[`applicant.${field}`] = message;
    }

    form.coApplicants.forEach((coPerson, index) => {
      const coErrors = validatePerson(coPerson, { isCoApplicant: true });
      for (const [field, message] of Object.entries(coErrors)) {
        nextErrors[`coApplicants.${index}.${field}`] = message;
      }
    });

    return nextErrors;
  };

  const handleSaveAndContinue = async () => {
    if (isViewMode) {
      navigate(`${ROUTES.ADDRESS_DETAILS.replace(':applicationId', appId)}?mode=view`);
      return;
    }
    const validationErrors = validateForm();
    setErrors(validationErrors);

    if (Object.keys(validationErrors).length > 0) {
      setErrorPopup({
        title: 'Validation Error',
        message: 'Please fill all required personal information fields before continuing.',
        variant: 'validation',
      });
      return;
    }

    const baseUrl = API_BASE_URL;
    const token = getAccessToken();
    const authHeaders = {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
    
    // Save to API for each person
    const allPersons = [
      { ...form.applicant, isPrimary: true },
      ...form.coApplicants.map((co, i) => ({ ...co, index: i, isPrimary: false }))
    ];

    // Detect and resolve ID collision before calling API
    const appPersId = allPersons[0]?.personalInformationId;
    const coPersIds = new Set(
      allPersons
        .slice(1)
        .map((c) => c.personalInformationId)
        .filter(Boolean)
        .map(Number)
    );
    if (appPersId && coPersIds.has(Number(appPersId))) {
      console.warn('Duplicate personalInformationId detected between applicant and co-applicant. Clearing applicant ID to force new row creation.');
      allPersons[0].personalInformationId = null;
    }

    try {
      for (const person of allPersons) {
        // Find corresponding KYC doc ID
        const kycDocId = person.isPrimary 
          ? (
              appData.kycDocuments?.applicant?.kycDocumentId ||
              appData.kycDocuments?.applicant?.applicationKYCDocumentId ||
              appData.sections?.kycDocuments?.applicant?.kycDocumentId ||
              appData.sections?.kycDocuments?.applicant?.applicationKYCDocumentId ||
              appData.applicationKYCDocumentId ||
              null
            )
          : (
              appData.kycDocuments?.coApplicants?.[person.index]?.kycDocumentId ||
              appData.kycDocuments?.coApplicants?.[person.index]?.applicationKYCDocumentId ||
              appData.sections?.kycDocuments?.coApplicants?.[person.index]?.kycDocumentId ||
              appData.sections?.kycDocuments?.coApplicants?.[person.index]?.applicationKYCDocumentId ||
              null
            );

        if (!kycDocId && person.isPrimary) {
          setErrorPopup({
            title: 'Missing KYC Document',
            message: 'Applicant KYC document information is missing. Please complete KYC before saving Personal Information.',
            variant: 'validation',
          });
          return;
        }

        if (!kycDocId) {
          console.warn(`No KYC Document ID found for Co-Applicant ${person.index + 1}, skipping API save`);
          continue;
        }

        // Verify ownership: if person has an ID, verify that it actually belongs to kycDocId
        let isUpdate = false;
        if (person.personalInformationId) {
          try {
            const checkRes = await apiFetch(`${baseUrl}/ApplicationPersonalInformation/${person.personalInformationId}`, { headers: authHeaders });
            if (checkRes.ok) {
              const checkData = await checkRes.json();
              const row = Array.isArray(checkData) ? checkData[0] : (checkData?.value ? checkData.value[0] : checkData);
              const rowKycId = row?.applicationKYCDocumentId ?? row?.ApplicationKYCDocumentId;
              if (rowKycId !== undefined && rowKycId !== null && Number(rowKycId) === Number(kycDocId)) {
                isUpdate = true;
              } else {
                console.warn(`personalInformationId ${person.personalInformationId} belongs to KYC ${rowKycId}, not ${kycDocId}. Switching to POST.`);
                person.personalInformationId = null;
              }
            } else if (checkRes.status === 404) {
              person.personalInformationId = null;
            } else {
              isUpdate = true;
            }
          } catch (verifyErr) {
            console.warn('Could not verify personalInformationId ownership:', verifyErr);
            isUpdate = true;
          }
        }

        const url = isUpdate
          ? `${baseUrl}/ApplicationPersonalInformation/${person.personalInformationId}`
          : `${baseUrl}/ApplicationPersonalInformation`;

        const relId = resolveRelationshipId(person.relationshipWithApplicant, person.isPrimary, relationshipOptions);
        const titleId = resolveMasterId(person.title, titleOptions, 1);
        const casteId = resolveMasterId(person.category, categoryOptions, null);
        const genderId = resolveMasterId(person.gender, genderOptions, null);
        const maritalStatusId = resolveMasterId(person.maritalStatus, maritalStatusOptions, null);
        const religionId = resolveMasterId(person.religion, religionOptions, null);

        const payload = {
          ApplicationKYCDocumentId: Number(kycDocId),
          RelationshipId: relId,
          TitleId: titleId,
          FirstName: person.firstName || '',
          MiddleName: person.middleName || null,
          LastName: person.lastName || '',
          FatherSpouseName: person.fatherOrSpouseName || null,
          CasteId: casteId,
          GenderId: genderId,
          MaritalStatusId: maritalStatusId,
          MobileNumber: person.mobileNo || null,
          EmailId: person.emailId || null,
          ReligionId: religionId,
          DateOfBirth: serializeDateOfBirth(person.dateOfBirth),
          MothersMaidenName: person.mothersMaidenName || null,
          CreatedBy: getCurrentRMContext().rmId
        };
        
        if (isUpdate) {
          payload.PersonalInformationId = Number(person.personalInformationId);
        }

        console.log(`Saving PersonalInfo [${isUpdate ? 'PUT' : 'POST'}]:`, payload);

        const response = await apiFetch(url, {
          method: isUpdate ? 'PUT' : 'POST',
          headers: authHeaders,
          body: JSON.stringify(payload),
        });

        if (!response.ok) {
          const errText = await response.text();
          console.error(`API Error saving Personal Information (${response.status}):`, errText);
          throw new Error(`Failed to save: ${response.statusText}`);
        }

        let savedData = null;
        if (response.status !== 204) {
          const text = await response.text();
          if (text) {
            try {
              savedData = JSON.parse(text);
            } catch (e) {
              /* ignore */
            }
          }
        }
        
        let savedId = (
          savedData?.personalInformationId ??
          savedData?.PersonalInformationId ??
          savedData?.id ??
          savedData?.Id ??
          (typeof savedData === 'number' ? savedData : null)
        );

        if (!savedId) {
          const loc = response.headers.get('location');
          if (loc) {
            const lastPart = loc.split('/').pop();
            if (!isNaN(Number(lastPart))) {
              savedId = Number(lastPart);
            }
          }
        }

        if (!savedId && !isUpdate && kycDocId) {
          try {
            const listRes = await apiFetch(`${baseUrl}/ApplicationPersonalInformation`, { headers: authHeaders });
            if (listRes.ok) {
              const allList = await listRes.json();
              const arr = Array.isArray(allList) ? allList : (allList?.value ?? allList?.data ?? []);
              const found = arr.find((p) => Number(p.applicationKYCDocumentId ?? p.ApplicationKYCDocumentId) === Number(kycDocId));
              if (found) {
                savedId = Number(found.personalInformationId ?? found.PersonalInformationId);
              }
            }
          } catch (e) {
            /* ignore */
          }
        }

        if (savedId) {
          person.personalInformationId = Number(savedId);
        }
      }

      // Verify that applicant personalInformationId was successfully saved/resolved
      const applicantSavedId = allPersons[0]?.personalInformationId;
      if (!applicantSavedId || isNaN(Number(applicantSavedId)) || Number(applicantSavedId) <= 0) {
        setErrorPopup({
          title: 'Save Incomplete',
          message: 'Personal Information could not be confirmed for Applicant. Please try saving again.',
          variant: 'error',
        });
        return;
      }

      // Sync updated IDs back to form state
      const finalForm = {
        ...form,
        applicant: { ...form.applicant, personalInformationId: Number(applicantSavedId) },
        coApplicants: form.coApplicants.map((co, i) => ({
          ...co,
          personalInformationId: allPersons[i + 1]?.personalInformationId || co.personalInformationId
        }))
      };

      setForm(finalForm);

      saveApplication(appId, {
        ...buildRegistrationPayload(finalForm, appData, applicantHeaderName),
        personalInformation: finalForm,
        sections: {
          ...(appData?.sections || {}),
          personalInformation: finalForm,
        },
        registration: {
          ...(appData?.registration || {}),
          personalInformation: finalForm,
        },
      });

      navigate(ROUTES.ADDRESS_DETAILS.replace(':applicationId', appId));
    } catch (err) {
      console.error('Error saving Personal Information:', err);
      setErrorPopup({
        title: 'Connection error',
        message: 'Network error while saving personal information. Please try again.',
        variant: 'error',
      });
    }
  };

  const handleBack = () => {
    navigate(isViewMode ? `${ROUTES.KYC_DOCUMENTS.replace(':applicationId', appId)}?mode=view` : ROUTES.KYC_DOCUMENTS.replace(':applicationId', appId));
  };

  const applicant = form.applicant;
  const [showDocsModal, setShowDocsModal] = useState(false);
  const [fullViewDoc, setFullViewDoc] = useState(null);
  const [aadhaarPreviews, setAadhaarPreviews] = useState({});
  const blobUrlsRef = useRef([]);

  const applicantKycId = appData.sections?.kycDocuments?.applicant?.kycDocumentId || appData.kycDocuments?.applicant?.kycDocumentId;
  const coApplicantKycIdsKey = (appData.sections?.kycDocuments?.coApplicants || appData.kycDocuments?.coApplicants || [])
    .map((c) => c?.kycDocumentId || '')
    .join('-');

  useEffect(() => {
    let isMounted = true;
    const token = getAccessToken();
    const headers = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const baseUrl = API_BASE_URL;
    const kycDocs = appData.sections?.kycDocuments || appData.kycDocuments || {};

    // 1. Load Applicant Aadhaar (Latest updated with original Agent-uploaded fallback)
    resolveLatestApplicantAadhaar({
      appData,
      appId,
      applicationProductDetailsId: resolvedApplicationProductDetailsId,
      baseUrl,
      headers,
    }).then((doc) => {
      if (isMounted && doc) {
        if (doc.url) blobUrlsRef.current.push(doc.url);
        setAadhaarPreviews((prev) => ({ ...prev, applicant: doc }));
      }
    });

    // 2. Load Co-Applicants Aadhaar (Latest updated with original RM-uploaded fallback)
    for (let idx = 0; idx < coApplicantCount; idx++) {
      const coKyc = kycDocs.coApplicants?.[idx] || {};
      const coPerson = form.coApplicants?.[idx] || {};
      resolveLatestCoApplicantAadhaar({
        coKyc,
        coPersonalInfo: coPerson,
        coIndex: idx,
        appData,
        appId,
        applicationProductDetailsId: resolvedApplicationProductDetailsId,
        baseUrl,
        headers,
      }).then((doc) => {
        if (isMounted && doc) {
          if (doc.url) blobUrlsRef.current.push(doc.url);
          setAadhaarPreviews((prev) => ({ ...prev, [`co_${idx}`]: doc }));
        }
      });
    }

    return () => {
      isMounted = false;
      blobUrlsRef.current.forEach((url) => {
        try { URL.revokeObjectURL(url); } catch {}
      });
      blobUrlsRef.current = [];
    };
  }, [appId, resolvedApplicationProductDetailsId, coApplicantCount, applicantKycId, coApplicantKycIdsKey]);

  const aadhaarDocumentPeople = [
    {
      label: 'Applicant',
      previewUrl: aadhaarPreviews['applicant']?.url || null,
      isPdf: aadhaarPreviews['applicant']?.isPdf || false,
    },
    ...form.coApplicants.map((_, index) => ({
      label: `Co-Applicant ${index + 1}`,
      previewUrl: aadhaarPreviews[`co_${index}`]?.url || null,
      isPdf: aadhaarPreviews[`co_${index}`]?.isPdf || false,
    })),
  ];

  return (
    <div className="page-container cr-page-root compact-mode">
      <ErrorPopup
        show={!!errorPopup}
        title={errorPopup?.title}
        message={errorPopup?.message}
        details={errorPopup?.details}
        variant={errorPopup?.variant}
        onClose={() => setErrorPopup(null)}
      />
      <header className="ad-premium-header">
        <div className="ad-premium-header-top">
          <div className="ad-title-group">
            <div className="ad-icon-wrapper">
              {iconMap['FileText'] && (() => { const FileText = iconMap['FileText']; return <FileText size={20} strokeWidth={2.5} />; })()}
            </div>
            <div>
              <div className="ad-title-row">
                <h1 className="ad-page-title">Step 3: Personal Information</h1>
                <span className="ad-step-badge">Step 3 of {applicationSteps.length}</span>
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowDocsModal(true)}
            >
              View Aadhaar
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={ArrowLeftIcon ? <ArrowLeftIcon size={14} /> : null}
              onClick={handleBack}
            >
              Back to KYC Documents
            </Button>
          </div>
        </div>

        <div className="ad-premium-header-bottom">
          <ApplicationTopSummary appData={appData} appId={appId} />
        </div>
      </header>

      <div className="panel cr-form-card">
        <div className="cr-form-body">
          <ApplicationLockBanner appId={appId} />
          <fieldset disabled={isViewMode} style={{ border: 0, padding: 0, margin: 0, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <PersonCard
            heading="Applicant Information"
            person={applicant}
            onChange={(field, value) => updatePersonField('applicant', field, value)}
            errors={Object.fromEntries(
              Object.entries(errors)
                .filter(([key]) => key.startsWith('applicant.'))
                .map(([key, value]) => [key.split('.').slice(1).join('.'), value]),
            )}
            relationshipMode="select"
            titleOptions={titleOptions}
            categoryOptions={categoryOptions}
            genderOptions={genderOptions}
            maritalStatusOptions={maritalStatusOptions}
            relationshipOptions={relationshipOptions}
            religionOptions={religionOptions}
            isLoadingMasters={isLoadingMasters}
            isCoApplicant={false}
          />

          {coApplicantCount > 0 && (
            <div className="cr-section-divider">
              <div className="cr-section-divider__label">Co-Applicant Information</div>
              <div className="cr-section-divider__note">
                {coApplicantCount === 1 ? '1 co-applicant is linked to this application.' : `${coApplicantCount} co-applicants are linked to this application.`}
              </div>
            </div>
          )}

          {form.coApplicants.map((person, index) => (
            <PersonCard
              key={`co-${index}`}
              heading={`Co-Applicant ${index + 1}`}
              person={person}
              onChange={(field, value) => updatePersonField('coApplicants', field, value, index)}
              errors={Object.fromEntries(
                Object.entries(errors)
                  .filter(([key]) => key.startsWith(`coApplicants.${index}.`))
                  .map(([key, value]) => [key.split('.').slice(2).join('.'), value]),
              )}
              relationshipMode="select"
              titleOptions={titleOptions}
              categoryOptions={categoryOptions}
              genderOptions={genderOptions}
              maritalStatusOptions={maritalStatusOptions}
              relationshipOptions={relationshipOptions}
              religionOptions={religionOptions}
              isLoadingMasters={isLoadingMasters}
              isCoApplicant
            />
          ))}
          </fieldset>
        </div>

        <div className="cr-form-footer">
          <div className="cr-footer-left">
            <Button
              variant="secondary"
              size="sm"
              icon={ArrowLeftIcon ? <ArrowLeftIcon size={14} /> : null}
              onClick={handleBack}
              style={{ backgroundColor: '#ffffff', color: '#0f172a', border: '1px solid #e2e8f0' }}
            >
              Back
            </Button>
          </div>

          <div className="cr-footer-actions">
            <Button
              variant="primary"
              size="sm"
              icon={ArrowRightIcon ? <ArrowRightIcon size={14} /> : null}
              iconPosition="right"
              onClick={handleSaveAndContinue}
            >
              {isViewMode ? 'Next' : 'Save & Continue'}
            </Button>
          </div>
        </div>
      </div>

      <Modal 
        show={showDocsModal} 
        onHide={() => setShowDocsModal(false)} 
        title="Aadhaar Document View"
        size="lg"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '0 8px' }}>
          {aadhaarDocumentPeople.map((person) => (
            <div key={person.label} style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '12px 16px' }}>
              <h4 style={{ margin: '0 0 10px', fontSize: '14px', fontWeight: 600, color: '#1e293b' }}>{person.label}</h4>
              {person.previewUrl ? (
                person.isPdf ? (
                  <div
                    style={{
                      width: '100%',
                      height: '350px',
                      backgroundColor: '#ffffff',
                      borderRadius: '6px',
                      overflow: 'hidden',
                      border: '1px solid #e2e8f0',
                    }}
                  >
                    <iframe
                      src={person.previewUrl}
                      title={`${person.label} Aadhaar`}
                      style={{ width: '100%', height: '100%', border: 'none' }}
                    />
                  </div>
                ) : (
                  <div
                    style={{
                      width: '100%',
                      height: '240px',
                      backgroundColor: '#ffffff',
                      borderRadius: '6px',
                      overflow: 'hidden',
                      border: '1px solid #e2e8f0',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                    onClick={() => setFullViewDoc({ url: person.previewUrl, isPdf: false })}
                    title="Click to view full size"
                  >
                    <img
                      src={person.previewUrl}
                      alt={`${person.label} Aadhaar`}
                      style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', transition: 'transform 0.2s' }}
                      onMouseOver={e => e.currentTarget.style.transform = 'scale(1.02)'}
                      onMouseOut={e => e.currentTarget.style.transform = 'scale(1)'}
                    />
                  </div>
                )
              ) : (
                <div
                  style={{
                    width: '100%',
                    height: '100px',
                    backgroundColor: '#ffffff',
                    borderRadius: '6px',
                    border: '1px dashed #cbd5e1',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#64748b',
                    fontSize: '13px'
                  }}
                >
                  Aadhaar document not available
                </div>
              )}
            </div>
          ))}
        </div>
      </Modal>

      <Modal
        show={Boolean(fullViewDoc)}
        onHide={() => setFullViewDoc(null)}
        title="Full View"
        size="lg"
      >
        <div style={{ width: '100%', height: '70vh', display: 'flex', justifyContent: 'center', alignItems: 'center', backgroundColor: '#f8fafc', borderRadius: '8px' }}>
          {fullViewDoc && (
            fullViewDoc.isPdf ? (
              <iframe
                src={fullViewDoc.url}
                title="Full View PDF"
                style={{ width: '100%', height: '100%', border: 'none' }}
              />
            ) : (
              <img src={fullViewDoc.url} alt="Full View" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
            )
          )}
        </div>
      </Modal>
    </div>
  );
}
