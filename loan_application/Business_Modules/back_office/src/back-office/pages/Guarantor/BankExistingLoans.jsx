import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Building2, CreditCard, Files, MapPin, Plus, Trash2 } from 'lucide-react';
import axiosInstance from '../../../../../../Core/src/api/axiosInstance';
import Button from '../../../../../rm_modules/src/components/Button/Button';
import Modal from '../../../../../rm_modules/src/components/Modal/Modal';
import Select from '../../../../../rm_modules/src/components/Select/Select';
import {
  createGuarantorBank,
  createGuarantorCreditCard,
  createGuarantorLoan,
  getGuarantorBanks,
  removeGuarantorBank,
  removeGuarantorCreditCard,
  removeGuarantorLoan,
  updateGuarantorBank,
  updateGuarantorCreditCard,
  updateGuarantorLoan,
} from '../../../../../../Core/src/services/guarantorService';

const emptyBank = (isPrimary = false) => ({
  guarantorBankDetailsId: null, bankId: '', bankBranchName: '', accountNumber: '',
  noOfActiveLoans: isPrimary ? '' : 0, noOfActiveCreditCards: isPrimary ? '' : 0,
  isPrimaryBank: isPrimary, loans: [], creditCards: [],
});
const emptyLoan = () => ({ loanType: '', bankName: '', totalLoanAmount: '', totalOutstanding: '', emiAmount: '', totalTenureMonths: '', balanceTenureMonths: '', status: 'Active' });
const emptyCard = () => ({ cardName: '', cardNumber: '', status: 'Active' });
const value = (row, ...keys) => keys.map((key) => row?.[key]).find((item) => item !== undefined && item !== null && item !== '') ?? '';
const list = (payload) => Array.isArray(payload) ? payload : (payload?.data || payload?.value || payload?.items || []);
const idOf = (row, ...keys) => value(row, ...keys, 'id', 'Id');
const boolValue = (row, ...keys) => { const result = value(row, ...keys); return result === true || String(result).toLowerCase() === 'true' || String(result) === '1'; };
const toRows = (rows, count, factory) => Array.from({ length: Math.max(0, Number(count) || 0) }, (_, index) => ({ ...(rows[index] || factory()), ...(rows[index] || {}) }));

function normalizeBank(row, isPrimary = false) {
  return {
    guarantorBankDetailsId: idOf(row, 'guarantorBankDetailsId', 'GuarantorBankDetailsId'),
    bankId: value(row, 'bankId', 'BankId'),
    bankBranchName: value(row, 'bankBranchName', 'BankBranchName'),
    accountNumber: value(row, 'accountNumber', 'AccountNumber'),
    noOfActiveLoans: value(row, 'noOfActiveLoans', 'NoOfActiveLoans') === '' ? (isPrimary ? '' : 0) : String(value(row, 'noOfActiveLoans', 'NoOfActiveLoans')),
    noOfActiveCreditCards: value(row, 'noOfActiveCreditCards', 'NoOfActiveCreditCards') === '' ? (isPrimary ? '' : 0) : String(value(row, 'noOfActiveCreditCards', 'NoOfActiveCreditCards')),
    isPrimaryBank: isPrimary,
    loans: list(row?.loans || row?.Loans),
    creditCards: list(row?.creditCards || row?.CreditCards),
  };
}

function validateBank(bank, isPrimary) {
  if (!bank?.bankId) return 'Select a bank.';
  if (!String(bank.bankBranchName || '').trim()) return 'Branch is required.';
  if (!String(bank.accountNumber || '').trim()) return 'Account number is required.';
  return '';
}
function validateLoan(loan, index) {
  if (!String(loan?.loanType || '').trim()) return `Enter Loan Type for Loan #${index + 1}.`;
  if (loan?.totalLoanAmount === '' || Number(loan.totalLoanAmount) <= 0) return `Enter a valid Total Loan Amount for Loan #${index + 1}.`;
  if (loan?.totalOutstanding === '' || Number(loan.totalOutstanding) < 0) return `Enter a valid Total Outstanding for Loan #${index + 1}.`;
  if (loan?.emiAmount === '' || Number(loan.emiAmount) <= 0) return `Enter a valid EMI Amount for Loan #${index + 1}.`;
  if (loan?.totalTenureMonths === '' || Number(loan.totalTenureMonths) <= 0) return `Enter Total Tenure for Loan #${index + 1}.`;
  if (loan?.balanceTenureMonths === '' || Number(loan.balanceTenureMonths) < 0) return `Enter Balance Tenure for Loan #${index + 1}.`;
  return '';
}
function validateCard(card, index) {
  if (!String(card?.cardName || '').trim()) return `Enter Card Name / Bank Name for Credit Card #${index + 1}.`;
  if (!String(card?.status || '').trim()) return `Select a status for Credit Card #${index + 1}.`;
  return '';
}
const amountValue = (input) => String(input ?? '').replace(/,/g, '').trim();

const BankingField = ({ label, children }) => <div className="bo-guarantor-bank__field"><label>{label}</label>{children}</div>;

const LoanFields = ({ loan, onChange, disabled = false }) => <>
  <BankingField label="BANK NAME / NBFC"><input value={loan.bankName || ''} placeholder="e.g. HDFC Bank, SBI, Bajaj" disabled={disabled} onChange={(event) => onChange('bankName', event.target.value)} /></BankingField>
  <BankingField label="LOAN TYPE"><input value={loan.loanType || ''} placeholder="e.g. Home Loan, Personal Loan" disabled={disabled} onChange={(event) => onChange('loanType', event.target.value)} /></BankingField>
  <BankingField label="TOTAL LOAN AMOUNT"><input inputMode="numeric" value={loan.totalLoanAmount || ''} placeholder="₹ Total Amount" disabled={disabled} onChange={(event) => onChange('totalLoanAmount', amountValue(event.target.value))} /></BankingField>
  <BankingField label="TOTAL OUTSTANDING"><input inputMode="numeric" value={loan.totalOutstanding || ''} placeholder="₹ Outstanding" disabled={disabled} onChange={(event) => onChange('totalOutstanding', amountValue(event.target.value))} /></BankingField>
  <BankingField label="EMI AMOUNT"><input inputMode="numeric" value={loan.emiAmount || ''} placeholder="₹ EMI" disabled={disabled} onChange={(event) => onChange('emiAmount', amountValue(event.target.value))} /></BankingField>
  <BankingField label="TOTAL TENURE (MONTHS)"><input type="number" min="1" value={loan.totalTenureMonths || ''} placeholder="e.g. 240" disabled={disabled} onChange={(event) => onChange('totalTenureMonths', event.target.value)} /></BankingField>
  <BankingField label="BALANCE TENURE (MONTHS)"><input type="number" min="0" value={loan.balanceTenureMonths || ''} placeholder="e.g. 180" disabled={disabled} onChange={(event) => onChange('balanceTenureMonths', event.target.value)} /></BankingField>
</>;

const CardFields = ({ card, onChange, disabled = false }) => <>
  <BankingField label="CARD NAME / BANK NAME"><input value={card.cardName || ''} placeholder="e.g. HDFC Regalia" disabled={disabled} onChange={(event) => onChange('cardName', event.target.value)} /></BankingField>
  <BankingField label="CARD NUMBER"><input value={card.cardNumber || ''} placeholder="1234 / Full Card Number" disabled={disabled} onChange={(event) => onChange('cardNumber', event.target.value)} /></BankingField>
  <BankingField label="STATUS"><select value={card.status || ''} disabled={disabled} onChange={(event) => onChange('status', event.target.value)}><option value="">Select</option><option value="Active">Active</option><option value="Closed">Closed</option></select></BankingField>
</>;

const BankCard = ({ bank, index, bankOptions, loadingMasters, onChange, onRemove, onOpenLoans, onOpenCards, onAddBank, readOnly = false }) => {
  const isPrimary = index === 0;
  const loansCount = Number(bank.noOfActiveLoans) || 0;
  const cardsCount = Number(bank.noOfActiveCreditCards) || 0;
  return <section className={`bo-guarantor-bank-card ${isPrimary ? 'is-primary' : ''}`}>
    <div className="bo-guarantor-bank-card__header"><div><h3><Building2 size={16} />{isPrimary ? 'Primary Bank' : `Other Bank ${index}`}</h3><span>{isPrimary ? 'Primary bank and liability counts' : 'Additional bank account'}</span></div>{isPrimary ? (!readOnly && <Button type="button" variant="secondary" size="sm" icon={<Plus size={13} />} onClick={onAddBank}>Add Bank</Button>) : (!readOnly && <button type="button" className="bo-guarantor-bank__remove" onClick={onRemove}><Trash2 size={13} />Remove Bank</button>)}</div>
    <div className="bo-guarantor-bank-card__grid">
      <BankingField label="Bank Name *"><Select value={bank.bankId} onChange={(next) => onChange({ bankId: next })} placeholder={loadingMasters ? 'Loading...' : 'Select Bank'} options={bankOptions} searchable searchPlaceholder="Search bank name" noResultsText="No bank found" disabled={loadingMasters || readOnly} icon={<Building2 size={13} />} /></BankingField>
      <BankingField label="Branch *"><div className="bo-guarantor-bank__input-with-icon"><MapPin size={13} /><input value={bank.bankBranchName || ''} maxLength={200} placeholder="Enter Branch" disabled={readOnly} onChange={(event) => onChange({ bankBranchName: event.target.value })} /></div></BankingField>
      <BankingField label="Account Number *"><div className="bo-guarantor-bank__input-with-icon"><CreditCard size={13} /><input value={bank.accountNumber || ''} placeholder="Enter Account Number" disabled={readOnly} onChange={(event) => onChange({ accountNumber: event.target.value })} /></div></BankingField>
    </div>
    {isPrimary && <div className="bo-guarantor-bank-card__count-grid">
      <BankingField label="No. of Active Loans *"><div className="bo-guarantor-bank__count-input"><Files size={13} /><input type="number" min="0" step="1" value={bank.noOfActiveLoans} placeholder="0" disabled={readOnly} onChange={(event) => onChange({ noOfActiveLoans: event.target.value })} />{loansCount > 0 && <button type="button" onClick={onOpenLoans}>View</button>}</div></BankingField>
      <BankingField label="No. of Active Credit Cards *"><div className="bo-guarantor-bank__count-input"><CreditCard size={13} /><input type="number" min="0" step="1" value={bank.noOfActiveCreditCards} placeholder="0" disabled={readOnly} onChange={(event) => onChange({ noOfActiveCreditCards: event.target.value })} />{cardsCount > 0 && <button type="button" onClick={onOpenCards}>View</button>}</div></BankingField>
    </div>}
  </section>;
};

const BankExistingLoans = forwardRef(function BankExistingLoans({ context, guarantor, onSaved, onDirtyChange, readOnly = false }, ref) {
  const [banks, setBanks] = useState([]); const [bankMaster, setBankMaster] = useState([]); const [loadingMasters, setLoadingMasters] = useState(false); const [busy, setBusy] = useState(false); const [message, setMessage] = useState(''); const [removedBankIds, setRemovedBankIds] = useState([]); const [loanModalIndex, setLoanModalIndex] = useState(null); const [cardModalIndex, setCardModalIndex] = useState(null); const [loanRows, setLoanRows] = useState([]); const [cardRows, setCardRows] = useState([]); const initialRef = useRef(JSON.stringify([]));
  const bankOptions = bankMaster.map((row) => ({ value: value(row, 'bankId', 'BankId'), label: value(row, 'bankName', 'BankName', 'name', 'Name') }));

  const load = useCallback(async () => {
    if (!guarantor?.guarantorId) return;
    const payload = await getGuarantorBanks(guarantor.guarantorId, context);
    const loaded = list(payload).map((row) => normalizeBank(row, boolValue(row, 'isPrimaryBank', 'IsPrimaryBank')));
    const primary = loaded.find((row) => row.isPrimaryBank) || loaded[0];
    const additional = loaded.filter((row) => row !== primary);
    const next = primary ? [{ ...primary, isPrimaryBank: true }, ...additional.map((row) => ({ ...row, isPrimaryBank: false }))] : [emptyBank(true)];
    setBanks(next); setRemovedBankIds([]); initialRef.current = JSON.stringify(next);
  }, [context, guarantor?.guarantorId]);

  useEffect(() => { let active = true; setLoadingMasters(true); axiosInstance.get('/masters/bank/active').then((response) => { if (active) setBankMaster(list(response.data)); }).catch((error) => { if (active) setMessage(error?.message || 'Unable to load banks.'); }).finally(() => { if (active) setLoadingMasters(false); }); return () => { active = false; }; }, []);
  useEffect(() => { let active = true; if (!guarantor?.guarantorId) { setBanks([emptyBank(true)]); return undefined; } load().catch((error) => { if (active) setMessage(error?.message || 'Unable to load bank details.'); }); return () => { active = false; }; }, [guarantor?.guarantorId, load]);
  useEffect(() => { onDirtyChange?.(Boolean(removedBankIds.length) || JSON.stringify(banks) !== initialRef.current); }, [banks, removedBankIds, onDirtyChange]);

  const updateBank = (index, updates) => setBanks((current) => current.map((bank, rowIndex) => rowIndex === index ? { ...bank, ...updates } : bank));
  const addBank = () => setBanks((current) => [...current, emptyBank(false)]);
  const removeBank = (index) => { if (index === 0) return; const removed = banks[index]; setBanks((current) => current.filter((_, rowIndex) => rowIndex !== index)); if (removed?.guarantorBankDetailsId) setRemovedBankIds((current) => [...current, removed.guarantorBankDetailsId]); };
  const openLoans = (index) => { const bank = banks[index] || {}; setLoanRows(toRows(bank.loans, bank.noOfActiveLoans, emptyLoan)); setLoanModalIndex(index); };
  const openCards = (index) => { const bank = banks[index] || {}; setCardRows(toRows(bank.creditCards, bank.noOfActiveCreditCards, emptyCard)); setCardModalIndex(index); };

  const saveLoans = async () => {
    if (readOnly) return;
    if (loanModalIndex === null) return; const bank = banks[loanModalIndex]; if (!bank?.guarantorBankDetailsId) { setMessage('Save the bank account before saving loan details.'); return; }
    for (let index = 0; index < loanRows.length; index += 1) { const error = validateLoan(loanRows[index], index); if (error) { setMessage(error); return; } }
    setBusy(true); setMessage('');
    try {
      const retainedIds = new Set();
      for (const row of loanRows) { const loanId = idOf(row, 'loanId', 'LoanId'); if (loanId) { retainedIds.add(String(loanId)); await updateGuarantorLoan(guarantor.guarantorId, loanId, row, context); } else await createGuarantorLoan(guarantor.guarantorId, bank.guarantorBankDetailsId, row, context); }
      for (const row of list(bank.loans)) { const loanId = idOf(row, 'loanId', 'LoanId'); if (loanId && !retainedIds.has(String(loanId)) && loanRows.length < list(bank.loans).length) await removeGuarantorLoan(guarantor.guarantorId, loanId, context); }
      await load(); setLoanModalIndex(null); onSaved?.();
    } catch (error) { setMessage(error?.message || 'Unable to save loan details.'); } finally { setBusy(false); }
  };

  const saveCards = async () => {
    if (readOnly) return;
    if (cardModalIndex === null) return; const bank = banks[cardModalIndex]; if (!bank?.guarantorBankDetailsId) { setMessage('Save the bank account before saving credit-card details.'); return; }
    for (let index = 0; index < cardRows.length; index += 1) { const error = validateCard(cardRows[index], index); if (error) { setMessage(error); return; } }
    setBusy(true); setMessage('');
    try {
      const retainedIds = new Set();
      for (const row of cardRows) { const cardId = idOf(row, 'cardId', 'CardId'); if (cardId) { retainedIds.add(String(cardId)); await updateGuarantorCreditCard(guarantor.guarantorId, cardId, row, context); } else await createGuarantorCreditCard(guarantor.guarantorId, bank.guarantorBankDetailsId, row, context); }
      for (const row of list(bank.creditCards)) { const cardId = idOf(row, 'cardId', 'CardId'); if (cardId && !retainedIds.has(String(cardId)) && cardRows.length < list(bank.creditCards).length) await removeGuarantorCreditCard(guarantor.guarantorId, cardId, context); }
      await load(); setCardModalIndex(null); onSaved?.();
    } catch (error) { setMessage(error?.message || 'Unable to save credit-card details.'); } finally { setBusy(false); }
  };

  const saveAndContinue = async () => {
    if (readOnly) return true;
    if (busy) return false;
    for (let index = 0; index < banks.length; index += 1) { const error = validateBank(banks[index], index === 0); if (error) { setMessage(`${index === 0 ? 'Primary Bank' : `Other Bank ${index}`}: ${error}`); return false; } }
    const primaryBank = banks[0] || {};
    const loanCount = Number(primaryBank.noOfActiveLoans) || 0;
    const cardCount = Number(primaryBank.noOfActiveCreditCards) || 0;
    if (loanCount > 0) {
      if (list(primaryBank.loans).length < loanCount) { setMessage('Open View for Active Loans and complete every configured loan before continuing.'); return false; }
      for (let index = 0; index < loanCount; index += 1) { const error = validateLoan(primaryBank.loans[index], index); if (error) { setMessage(error); return false; } }
    }
    if (cardCount > 0) {
      if (list(primaryBank.creditCards).length < cardCount) { setMessage('Open View for Active Credit Cards and complete every configured card before continuing.'); return false; }
      for (let index = 0; index < cardCount; index += 1) { const error = validateCard(primaryBank.creditCards[index], index); if (error) { setMessage(error); return false; } }
    }
    if (!guarantor?.guarantorId) { setMessage('Guarantor ownership is required before saving bank details.'); return false; }
    setBusy(true); setMessage('');
    try {
      for (const id of removedBankIds) await removeGuarantorBank(guarantor.guarantorId, id, context);
      for (let index = 0; index < banks.length; index += 1) {
        const bank = banks[index]; const bankId = idOf(bank, 'guarantorBankDetailsId', 'GuarantorBankDetailsId');
        const payload = { ...bank, bankId: Number(bank.bankId), noOfActiveLoans: index === 0 ? Number(bank.noOfActiveLoans) : 0, noOfActiveCreditCards: index === 0 ? Number(bank.noOfActiveCreditCards) : 0, isPrimaryBank: index === 0 };
        if (bankId) await updateGuarantorBank(guarantor.guarantorId, bankId, payload, context); else await createGuarantorBank(guarantor.guarantorId, payload, context);
      }
      await load(); onSaved?.(); return true;
    } catch (error) { setMessage(error?.message || 'Unable to save bank details.'); return false; } finally { setBusy(false); }
  };
  useImperativeHandle(ref, () => ({ saveAndContinue }), [banks, removedBankIds, busy, guarantor, context, readOnly]);

  return <div className="bo-guarantor-bank-page">
    <div className="bo-guarantor-wizard__section-head"><h2>Bank / Existing Loan Details</h2></div>
    {message && <div className="bo-guarantor-wizard__banner" role="alert">{message}</div>}
    <div className="bo-guarantor-bank__person-heading"><Building2 size={16} /><span>Guarantor Banking Details</span></div>
    <div className="bo-guarantor-bank__cards">{banks.map((bank, index) => <BankCard key={bank.guarantorBankDetailsId || `new-bank-${index}`} bank={bank} index={index} bankOptions={bankOptions} loadingMasters={loadingMasters} onChange={(updates) => updateBank(index, updates)} onRemove={() => removeBank(index)} onAddBank={addBank} onOpenLoans={() => openLoans(index)} onOpenCards={() => openCards(index)} readOnly={readOnly} />)}</div>

    <Modal show={loanModalIndex !== null} onHide={() => !busy && setLoanModalIndex(null)} title="Guarantor - Active Loan Details" size="lg">
      <div className="bo-guarantor-bank-modal__body">{loanRows.length === 0 ? <div className="bo-guarantor-bank-modal__empty"><Files size={32} /><strong>No Active Loans</strong><span>Enter the number of active loans in the banking card to configure loan details.</span></div> : loanRows.map((loan, index) => <div className="bo-guarantor-bank-modal__item" key={idOf(loan, 'loanId', 'LoanId') || `loan-${index}`}><h4>Loan #{index + 1}</h4><div className="bo-guarantor-bank-modal__grid"><LoanFields loan={loan} onChange={(field, next) => setLoanRows((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, [field]: next } : row))} disabled={busy || readOnly} /></div></div>)}</div>
      <div className="bo-guarantor-bank-modal__footer"><Button type="button" variant="secondary" onClick={() => setLoanModalIndex(null)} disabled={busy}>{readOnly ? 'Close' : 'Cancel'}</Button>{!readOnly && <Button type="button" variant="primary" onClick={saveLoans} disabled={busy}>{busy ? 'Saving...' : 'Save Details'}</Button>}</div>
    </Modal>
    <Modal show={cardModalIndex !== null} onHide={() => !busy && setCardModalIndex(null)} title="Guarantor - Active Credit Card Details" size="lg">
      <div className="bo-guarantor-bank-modal__body">{cardRows.length === 0 ? <div className="bo-guarantor-bank-modal__empty"><CreditCard size={32} /><strong>No Active Credit Cards</strong><span>Enter the number of active credit cards in the banking card to configure card details.</span></div> : cardRows.map((card, index) => <div className="bo-guarantor-bank-modal__item" key={idOf(card, 'cardId', 'CardId') || `card-${index}`}><h4>Credit Card #{index + 1}</h4><div className="bo-guarantor-bank-modal__grid"><CardFields card={card} onChange={(field, next) => setCardRows((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, [field]: next } : row))} disabled={busy || readOnly} /></div></div>)}</div>
      <div className="bo-guarantor-bank-modal__footer"><Button type="button" variant="secondary" onClick={() => setCardModalIndex(null)} disabled={busy}>{readOnly ? 'Close' : 'Cancel'}</Button>{!readOnly && <Button type="button" variant="primary" onClick={saveCards} disabled={busy}>{busy ? 'Saving...' : 'Done'}</Button>}</div>
    </Modal>
  </div>;
});

export default BankExistingLoans;
