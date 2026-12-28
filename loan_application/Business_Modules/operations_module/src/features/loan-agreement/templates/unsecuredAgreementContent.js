import { agreementField, borrowerRows } from '../generators/agreementPdfShared';

const p = (text) => ({ type: 'paragraph', text });
const c = (label, text) => ({ type: 'clause', label, text });

export function buildUnsecuredAgreementPages(fields) {
  const loanAccount = agreementField(fields, 'loanAccountNumber');
  const borrowers = borrowerRows(fields);
  const guarantor = fields?.guarantor;
  const chequeRows = (fields?.cheques || []).map((row, index) => [
    index + 1,
    row.bankBranch,
    row.chequeNumber,
    row.amount,
    row.drawer,
  ]);

  return [
    {
      heading: 'LOAN AGREEMENT - UNSECURED LOAN',
      blocks: [
        p('This Loan Agreement is made at the place and on the date set out in Schedule I (Loan Details), between the verified lender identified on the cover and the borrower parties identified in Schedule I.'),
        c('RECITALS.', 'The Lender provides unsecured credit facilities, including personal and micro loans, to eligible borrowers. At the Borrower\'s request the Lender has agreed to sanction and disburse the unsecured facility on the terms of this Agreement. No immovable or movable property is mortgaged, charged or hypothecated under this Agreement.'),
        c('1. DEFINITIONS.', 'Capitalised terms not defined in the body have the meanings in Appendix 1. In case of conflict, the relevant Schedule prevails over the Appendices, and the Appendices prevail over the body. The obligations of the Borrower, Co-Borrower(s) and Guarantor(s) are joint and several.'),
        c('2. THE LOAN.', 'Subject to this Agreement, the Lender agrees to sanction and disburse the Loan of the amount and specified purpose in Schedule I after the Conditions Precedent are fulfilled. The Lender may disburse in one or more instalments and may cancel any undisbursed balance at its discretion.'),
        c('3. INTEREST.', 'The Loan carries interest at the Rate of Interest in Schedule I. The Lender may revise the rate prospectively in accordance with its policy and applicable RBI directions. Interest accrues on outstanding principal and is payable on each Due Date.'),
        c('4. REPAYMENT.', 'The Borrower shall repay the Loan by instalments or EMIs on the Due Dates through the Repayment Mode in Schedule I. Prepayment, appropriation and repayment-instrument provisions are governed by Schedule I and this Agreement.'),
      ],
    },
    {
      heading: 'LOAN AGREEMENT - CONTINUED',
      blocks: [
        c('4.5.', 'The Borrower shall deliver the post-dated cheques, security cheques, electronic instruments or NACH mandate recorded in Schedule IV where applicable. Each instrument is issued towards a legally enforceable debt and liability.'),
        c('4.6.', 'Upon an Event of Default or recall, the Lender may complete and present the instruments for the amount then due. Dishonour may entitle the Lender to pursue remedies under the Negotiable Instruments Act, 1881 and other applicable law.'),
        c('5. REPAYMENT INSTRUMENTS AND PERSONAL SECURITY - NO PROPERTY.', 'As assurance of repayment, and not by way of mortgage, charge or hypothecation, the Borrower may execute the Demand Promissory Note, signed repayment instruments and a personal guarantee where recorded in Schedule I.'),
        c('5.3.', 'No property particulars shall be entered in this unsecured Agreement. The Demand Promissory Note and any guarantee are independent instruments enforceable on their own terms.'),
        c('5.4.', 'The Borrower confirms that each payment instrument is drawn on an account maintained by the drawer and authorises presentation or representation towards the Outstanding Amount.'),
        c('6. CONDITIONS PRECEDENT.', 'The Lender is not obliged to disburse unless the conditions in Schedule I are satisfied, including KYC completion, execution of the Demand Promissory Note, delivery of repayment instruments, execution of any applicable guarantee and no subsisting Event of Default.'),
        c('7. BORROWER\'S COVENANTS.', 'The Borrower shall apply the Loan solely to the specified purpose, maintain sufficient funds for each repayment instrument, not revoke any mandate and promptly notify the Lender of changes affecting repayment.'),
      ],
    },
    {
      heading: 'LOAN AGREEMENT - CONTINUED',
      blocks: [
        c('8. REPRESENTATIONS AND WARRANTIES.', 'The Borrower represents that it has authority to execute and perform this Agreement, all information supplied is true and not misleading, it is not in default under another facility and execution does not breach any binding law, contract or order.'),
        c('9. EVENTS OF DEFAULT.', 'The events in Appendix 2 constitute Events of Default. The Lender\'s determination of occurrence is final and binding subject to applicable law.'),
        c('10. CONSEQUENCES OF DEFAULT.', 'On default the Lender may recall or accelerate the Loan, present or prosecute dishonoured instruments, invoke the Demand Promissory Note, levy default charges, invoke any guarantee and pursue lawful recovery. Since no property is mortgaged, no SARFAESI or property-enforcement remedy is created by this Agreement.'),
        c('10.2.', 'The Lender may allow a cure period where it chooses or where law requires, without being obliged to grant such opportunity. Expenses incurred in enforcing rights are payable by the Borrower.'),
        c('11. INDEMNITY.', 'The Borrower shall indemnify the Lender and its officers, employees, counsel and agents against losses, costs and proceedings arising from false information, breach or non-performance of this Agreement or the Financing Documents.'),
        c('12. ASSIGNMENT AND SECURITISATION.', 'The Lender may assign, transfer or securitise the Loan and its rights to a bank, financial institution, special purpose vehicle or trust. The Borrower shall not assign or novate its rights or obligations.'),
      ],
    },
    {
      heading: 'LOAN AGREEMENT - CONTINUED',
      blocks: [
        c('13. SET-OFF, LIEN AND CROSS-DEFAULT.', 'The Lender may exercise lien and set-off over amounts held with it or its Affiliates. An Event of Default under another facility may constitute an Event of Default under this Agreement.'),
        c('14. DIGITAL EXECUTION, RECORDS AND COMMUNICATION.', 'Where availed through the Lender\'s digital platform, this Agreement may be executed by Aadhaar-based e-sign, OTP-based acceptance or another legally recognised electronic mode. The Lender shall furnish the KFS and sanction letter before execution and may send notices electronically.'),
        c('15. REGULATORY AND KYC UNDERTAKINGS.', 'The Borrower confirms KYC, AML and PMLA information is true and complete and consents to verification, storage and sharing with authorised agencies. The Borrower acknowledges SMA/NPA classification and applicable RBI directions.'),
        c('16. GENERAL TERMS.', 'Statements of account are conclusive absent manifest error. The Borrower shall not terminate without discharging the Outstanding Amount and shall bear stamp duty, documentation charges and taxes. Amendments or waivers must be in writing.'),
        c('16.7.', 'This Agreement is governed by the laws of India. Subject to the dispute-resolution clause, courts at the verified lender branch jurisdiction may hear proceedings, without prejudice to statutory remedies.'),
        c('16.8.', 'Disputes shall be referred to arbitration under the Arbitration and Conciliation Act, 1996, with the seat, venue and language recorded by the verified lender identity. Cheque-dishonour and recovery proceedings remain available before a competent forum where legally permitted.'),
        c('16.9.', 'This Agreement may be executed in counterparts, including electronically, and together with its Schedules and Appendices constitutes the entire agreement.'),
      ],
    },
    {
      heading: 'EXECUTION',
      blocks: [
        p('IN WITNESS WHEREOF, the parties execute this Agreement on the date first set out in Schedule I.'),
        p('The execution date, witnesses and signing details remain blank until supplied by the authorised execution workflow.'),
        { type: 'signatures', labels: ['Authorised Signatory', 'Borrower', 'Co-Borrower 1'] },
        { type: 'signatures', labels: ['Co-Borrower 2', 'Guarantor', 'Witness 1'] },
      ],
    },
    {
      heading: 'SCHEDULE I - LOAN DETAILS',
      blocks: [
        { type: 'table', columns: ['Field', 'Value'], rows: [
          ['Loan Account Number', loanAccount],
          ['Date of Execution', agreementField(fields, 'executionDate')],
          ['Place of Execution', agreementField(fields, 'placeOfExecution')],
          ['Branch / Office of Lender', agreementField(fields, 'branchDetails')],
          ['Borrower(s)', agreementField(fields, 'borrowerNameAddress')],
          ['Co-Borrower(s)', agreementField(fields, 'coBorrowerNameAddress')],
          ['Guarantor(s), if any', agreementField(fields, 'guarantorNameAddress', 'Not applicable')],
          ['Type of Loan', agreementField(fields, 'specifiedPurpose')],
          ['Principal Loan Amount (Rs.)', agreementField(fields, 'loanAmount')],
          ['Amount in Words', agreementField(fields, 'loanAmountWords')],
          ['Disbursement', agreementField(fields, 'disbursementCount')],
          ['Tenor', agreementField(fields, 'tenureMonths')],
          ['Rate of Interest', agreementField(fields, 'interestRate')],
          ['Interest Type', agreementField(fields, 'interestKind')],
          ['Processing Fee', agreementField(fields, 'processingFee')],
          ['Default / Penal Charges', agreementField(fields, 'penalCharge')],
          ['EMI Amount', agreementField(fields, 'emiAmount')],
          ['Due Date / Frequency', agreementField(fields, 'emiDay')],
          ['Repayment Mode', agreementField(fields, 'repaymentMode')],
          ['Repayable on Demand', agreementField(fields, 'repayableOnDemand')],
        ], options: { widths: [58, 120] } },
        p('Conditions Precedent to Disbursement'),
        p('Completion of KYC and other checks required by applicable law; execution of the Demand Promissory Note; delivery of repayment instruments; execution of the Letter of Guarantee where applicable; and no Event of Default subsisting.'),
      ],
    },
    {
      heading: 'SCHEDULE I - CONDITIONS PRECEDENT',
      blocks: [
        p('The Loan account shall be classified SMA-0 up to 30 days overdue, SMA-1 for 31-60 days, SMA-2 for 61-90 days and NPA beyond 90 days, reckoned from the due date of the earliest unpaid instalment, per extant RBI norms.'),
        p('I/We have read and understood the terms of this Agreement, including this Schedule I, and confirm acceptance of the same of my/our own free will, without coercion.'),
        { type: 'table', columns: ['Applicant sequence', 'Name', 'Relationship', 'Address'], rows: borrowers.map((row) => [row[0], row[1], row[3], row[4]]), options: { widths: [28, 42, 42, 66] } },
        { type: 'signatures', labels: ['Borrower', 'Co-Borrower(s)', 'Guarantor'] },
      ],
    },
    {
      heading: 'SCHEDULE II - DEMAND PROMISSORY NOTE',
      blocks: [
        p(`Date: ${agreementField(fields, 'executionDate')}    Place: ${agreementField(fields, 'placeOfExecution')}    Rs. ${agreementField(fields, 'loanAmount')}`),
        p(`ON DEMAND, the Borrower(s) and Co-Borrower(s) named in Schedule I promise jointly and severally to pay the verified lender the sum of Rs. ${agreementField(fields, 'loanAmount')} (Rupees ${agreementField(fields, 'loanAmountWords')} only), together with interest, expenses, charges and other sums due.`),
        { type: 'table', columns: ['Party', 'Age', 'Relationship', 'Residential Address'], rows: borrowers.map((row) => [row[0], row[2], row[3], row[4]]), options: { widths: [35, 22, 45, 76] } },
        p('SIGNED, SEALED AND DELIVERED. Any prescribed revenue stamp and signature requirements remain subject to the execution workflow.'),
        { type: 'signatures', labels: ['Borrower', 'Co-Borrower 1', 'Co-Borrower 2'] },
      ],
    },
    {
      heading: 'SCHEDULE III - LETTER OF GUARANTEE',
      blocks: [
        p('This Schedule applies only when an active guarantor is authoritatively confirmed. If no guarantor exists, this schedule is marked not applicable in the draft.'),
        p(`The undersigned guarantor refers to the Loan Agreement under which the Lender has sanctioned and disbursed an unsecured loan of Rs. ${agreementField(fields, 'loanAmount')} to the Borrower. The Guarantor irrevocably and unconditionally guarantees prompt payment and performance of the Borrower obligations as primary obligor and not merely as surety.`),
        c('1.', 'This is a continuing guarantee and shall not be discharged by indulgence, time or forbearance granted to the Borrower.'),
        c('2.', 'The Guarantor waives any right to require the Lender first to proceed against the Borrower before enforcing this guarantee.'),
        c('3.', 'This Letter is governed by the laws of India and the dispute-resolution clause of the Loan Agreement applies mutatis mutandis.'),
        { type: 'table', columns: ['Guarantor', 'Age', 'Relationship', 'Residential Address'], rows: [[guarantor?.name || 'Not applicable', guarantor?.age || '', guarantor?.relation || '', guarantor?.address || 'Not applicable']], options: { widths: [42, 22, 45, 69] } },
        { type: 'signatures', labels: ['Guarantor', 'Place / Date', 'Witness'] },
      ],
    },
    {
      heading: 'SCHEDULE IV - CHEQUE / REPAYMENT INSTRUMENT REGISTER',
      blocks: [
        p('The following cheque or repayment instruments have been furnished as assurance of repayment. This register does not create a mortgage or charge over any property.'),
        { type: 'table', columns: ['S.No.', 'Bank & Branch', 'Cheque / Instrument No.', 'Amount (Rs.)', 'Drawer'], rows: chequeRows.length ? chequeRows : [['-', 'Not available', 'Not available', 'Not available', 'Not available']], options: { widths: [14, 49, 40, 28, 47], align: ['center', 'left', 'left', 'right', 'left'] } },
        p('The Borrower or Guarantor confirms that each instrument is signed, drawn on the drawer\'s own account and furnished voluntarily, with authority to present or represent it towards the Outstanding Amount.'),
        { type: 'signatures', labels: ['Borrower', 'Co-Borrower', 'Guarantor'] },
      ],
    },
    {
      heading: 'SCHEDULE V - ACKNOWLEDGMENT OF LIABILITY',
      blocks: [
        p('Reusable Form - Section 18, Limitation Act, 1963'),
        p(`To, ${agreementField(fields, 'lenderName')}`),
        p(`Date: ${agreementField(fields, 'executionDate')}    Re: Acknowledgment of outstanding liability - Loan Account No. ${loanAccount}`),
        p(`The Borrower, Co-Borrower(s) and Guarantor(s) acknowledge that as on the date of this letter they owe the Lender a sum of Rs. [OUTSTANDING LIABILITY TO BE FILLED AT EXECUTION] together with further interest, charges and costs accruing under the Loan Agreement and other Loan Documents.`),
        p('This acknowledgment is made voluntarily with full knowledge of its legal effect, including Section 18 of the Limitation Act, 1963, and is intended to extend the period of limitation for recovery of the amount.'),
        p('The signing date and outstanding liability amount remain blank and must not be inferred from sanctioned principal or schedule totals.'),
        { type: 'signatures', labels: ['Borrower', 'Co-Borrower', 'Guarantor'] },
      ],
    },
    {
      heading: 'APPENDIX 1 - DEFINITIONS AND INTERPRETATION',
      blocks: [
        p('Affiliate means any subsidiary, holding company or associate/group company of the Lender.'),
        p('Business Day means a day other than Saturday, Sunday or a bank holiday on which banks are open at the Lender branch in Schedule I.'),
        p('Due Date means the date specified in Schedule I on which an instalment or other Outstanding Amount falls due.'),
        p('Encumbrance means any mortgage, lien, charge, pledge, hypothecation, security interest or third-party right.'),
        p('Event of Default has the meaning given in Appendix 2.'),
        p('Expenses means costs, charges and expenses, including legal costs, incurred in connection with this Agreement or enforcement of rights.'),
        p('Instalment / EMI means the amount payable on each Due Date comprising principal, interest and other Outstanding Amounts.'),
        p('Loan means the loan sanctioned to the Borrower as set out in Schedule I.'),
        p('Loan Documents means this Agreement, its Schedules and Appendices, the sanction letter, KFS, Demand Promissory Note, Letter of Guarantee and other designated documents.'),
        p('Material Adverse Change means an event or circumstance which materially impairs repayment ability or the value or enforceability of any applicable security.'),
        p('Non-Performing Asset or NPA means an account classified under applicable RBI prudential norms where amounts remain unpaid beyond the prescribed period.'),
        p('Notice means a notice given under the Loan Documents, including electronic communication.'),
        p('Obligors means collectively the Borrower, Co-Borrower(s) and Guarantor(s).'),
        p('Outstanding Amount means principal outstanding, accrued interest, default charges, Expenses and all other sums due.'),
        p('Security means only the personal and repayment instruments applicable to this unsecured Agreement; no property security is created.'),
        p('Specified Purpose means the purpose of the Loan set out in Schedule I. Words importing the singular include the plural and vice versa.'),
      ],
    },
    {
      heading: 'APPENDIX 2 - EVENTS OF DEFAULT',
      blocks: [
        p('1. Failure by the Borrower to pay an instalment or Outstanding Amount on its Due Date.'),
        p('2. Breach by any Obligor of a covenant, undertaking or provision of the Loan Documents.'),
        p('3. Any representation or warranty proving false, misleading or incorrect in a material respect.'),
        p('4. Any Loan Document ceasing to be effective, or being repudiated or challenged.'),
        p('5. Any dishonour of a cheque or failure of a NACH, ECS or standing instruction issued for repayment.'),
        p('6. Initiation of insolvency, winding-up, liquidation or analogous proceedings against or by any Obligor.'),
        p('7. A statutory demand notice under applicable insolvency law.'),
        p('8. Occurrence of a Material Adverse Change.'),
        p('9. Obstruction of the Lender\'s administration of the Loan or exercise of recovery rights.'),
        p('10. Any other event designated as an Event of Default under the Loan Documents.'),
        { type: 'signatures', labels: ['Borrower', 'Co-Borrower', 'Guarantor'] },
      ],
    },
    {
      heading: 'APPENDIX 3 - BORROWER\'S UNDERTAKINGS',
      blocks: [
        c('Affirmative Covenants.', 'Apply the Loan solely towards the specified purpose; maintain sufficient funds for every repayment instrument; notify the Lender promptly of any default, litigation or material adverse change; maintain approvals, licences and consents where applicable; and provide information reasonably required by the Lender.'),
        c('Negative Covenants.', 'Use the Loan for no speculative, illegal or unauthorised purpose; do not revoke, countermand or stop any repayment instrument or mandate; and do not restructure, merge or change constitution in a manner likely materially to affect repayment without consent where applicable.'),
        p('These undertakings are subject to the final verified legal identity, execution data and lender-approved agreement version. They are not evidence that the agreement has been executed.'),
        { type: 'signatures', labels: ['Borrower', 'Co-Borrower', 'Guarantor'] },
      ],
    },
  ];
}

export const UNSECURED_CONTENT_ENTRIES = [
  'Loan Agreement',
  'Schedule I - Loan Details and Conditions Precedent',
  'Schedule II - Demand Promissory Note',
  'Schedule III - Letter of Guarantee (if applicable)',
  'Schedule IV - Cheque / Repayment Instrument Register',
  'Schedule V - Acknowledgment of Liability',
  'Appendix 1 - Definitions | Appendix 2 - Events of Default | Appendix 3 - Undertakings',
];
