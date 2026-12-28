import { agreementField, borrowerRows } from '../generators/agreementPdfShared';

const p = (text) => ({ type: 'paragraph', text });
const c = (label, text) => ({ type: 'clause', label, text });

export function buildSecuredAgreementPages(fields) {
  const borrowers = borrowerRows(fields);
  const property = agreementField(fields, 'propertyDescription');
  const guarantor = fields?.guarantor;

  return [
    {
      heading: 'LOAN AGREEMENT - SECURED LOAN AGAINST IMMOVABLE PROPERTY',
      blocks: [
        p('This Loan Agreement is made at the place and on the date set out in Schedule I (Loan Details), between the verified lender identified on the cover and the borrower, co-borrower and mortgagor parties identified in Schedule I.'),
        c('RECITALS.', 'The Lender provides credit facilities including loans against property, home loans and housing loans. At the Borrower\'s request the Lender has agreed to sanction and disburse the facility subject to creation and perfection of the security recorded in this Agreement and its Schedules.'),
        c('1. DEFINITIONS.', 'Capitalised terms not defined in the body have the meanings in Appendix 1. In case of conflict, the relevant Schedule prevails over the Appendices, and the Appendices prevail over the body. The obligations of the Borrower, Co-Borrower(s), Mortgagor(s) and Guarantor(s) are joint and several.'),
        c('2. THE LOAN.', 'The Lender agrees to sanction and disburse the Loan of the amount and specified purpose in Schedule I after the Conditions Precedent are fulfilled. The Lender may disburse in one or more instalments and may cancel any undisbursed balance at its discretion.'),
        c('3. INTEREST.', 'The Loan carries interest at the Rate of Interest in Schedule I. The rate may be revised prospectively in accordance with the Lender policy and applicable RBI directions. Interest accrues on outstanding principal and is payable on each Due Date.'),
        c('4. REPAYMENT.', 'The Borrower shall repay the Loan by instalments or EMIs on the Due Dates through the Repayment Mode in Schedule I. Prepayment, appropriation and repayment-instrument provisions are governed by Schedule I and this Agreement.'),
      ],
    },
    {
      heading: 'LOAN AGREEMENT - CONTINUED',
      blocks: [
        c('5. SECURITY - MORTGAGE OF IMMOVABLE PROPERTY.', 'As security for the Outstanding Amount, the Mortgagor shall create and perfect the mortgage described in Schedule II, subject to the authoritative saved property data and the execution of the applicable security documents.'),
        c('5.1.', 'The Mortgagor shall create a mortgage by deposit of title deeds or registered mortgage over the Mortgaged Property described in Schedule II, in favour of the Lender.'),
        c('5.2.', 'The Mortgagor confirms that the property is free from Encumbrances except as disclosed and accepted by the Lender and will not create further security without consent.'),
        c('5.3.', 'The mortgage is continuing security and shall not be discharged except on full repayment and release by the Lender.'),
        c('5.4.', 'The Mortgagor shall not sell, transfer, lease or otherwise part with possession of the Mortgaged Property without the Lender\'s consent.'),
        c('5.5.', 'Upon default, the Lender may exercise contractual and statutory remedies, including mortgage enforcement, SARFAESI remedies where applicable and proceedings under the applicable law.'),
        c('6. CONDITIONS PRECEDENT.', 'The Lender is not obliged to disburse unless KYC, title search, valuation, execution and perfection of the mortgage, deposit of title deeds, execution of the Demand Promissory Note and applicable Letter of Guarantee are completed to the Lender\'s satisfaction.'),
      ],
    },
    {
      heading: 'LOAN AGREEMENT - CONTINUED',
      blocks: [
        c('7. BORROWER\'S COVENANTS.', 'The Borrower shall apply the Loan solely to the specified purpose, maintain the Mortgaged Property in good condition, keep it adequately insured, make property taxes and statutory payments, and notify the Lender promptly of default, litigation or material adverse change.'),
        c('8. REPRESENTATIONS AND WARRANTIES.', 'The Borrower and Mortgagor represent that they have authority to execute and perform this Agreement, all information is true and not misleading, title and possession information is accurate and execution does not breach any binding law, contract or order.'),
        c('9. EVENTS OF DEFAULT.', 'The events in Appendix 2 constitute Events of Default, including failure to pay, breach of Loan Documents, false representations, invalidity or insufficiency of Security, attachment or distress over the Mortgaged Property, dishonoured repayment instruments, insolvency and Material Adverse Change.'),
        c('10. CONSEQUENCES OF DEFAULT.', 'On default the Lender may recall or accelerate the Loan, enforce the Security, present or prosecute instruments, invoke the Demand Promissory Note and guarantee, levy default charges and pursue all lawful remedies.'),
        c('11. INDEMNITY.', 'The Borrower shall indemnify the Lender and its officers, employees, counsel and agents against losses, costs and proceedings arising from false information, breach or non-performance of this Agreement or the Financing Documents.'),
        c('12. ASSIGNMENT AND SECURITISATION.', 'The Lender may assign, transfer or securitise the Loan and Security to a bank, financial institution, special purpose vehicle or trust. The Borrower shall not assign or novate rights or obligations.'),
      ],
    },
    {
      heading: 'LOAN AGREEMENT - CONTINUED',
      blocks: [
        c('13. SET-OFF, LIEN AND CROSS-DEFAULT.', 'The Lender may exercise lien and set-off over amounts held with it or its Affiliates. An Event of Default under another facility may constitute an Event of Default under this Agreement.'),
        c('14. DIGITAL EXECUTION, RECORDS AND COMMUNICATION.', 'The Agreement may be executed by recognised electronic modes where availed through the Lender platform. The Lender shall furnish the KFS and sanction letter before execution and may send notices electronically.'),
        c('15. REGULATORY AND KYC UNDERTAKINGS.', 'The Borrower confirms KYC, AML and PMLA information is true and complete and consents to verification, storage and sharing with authorised agencies, including credit information companies, CERSAI and RBI.'),
        c('16. GENERAL TERMS.', 'Statements of account are conclusive absent manifest error. The Borrower shall not terminate without discharging the Outstanding Amount and shall bear stamp duty, registration charges, documentation charges and taxes. Amendments must be in writing.'),
        c('16.7.', 'This Agreement is governed by the laws of India and courts at the verified lender branch jurisdiction may hear proceedings, subject to the dispute-resolution clause and statutory remedies.'),
        c('16.8.', 'Disputes shall be referred to arbitration under the Arbitration and Conciliation Act, 1996. Mortgage enforcement, cheque-dishonour and statutory recovery proceedings remain available before a competent forum where legally permitted.'),
        c('16.9.', 'This Agreement may be executed in counterparts, including electronically, and together with its Schedules and Appendices constitutes the entire agreement.'),
      ],
    },
    {
      heading: 'EXECUTION',
      blocks: [
        p('IN WITNESS WHEREOF, the parties execute this Agreement on the date first set out in Schedule I.'),
        p('The execution date, witnesses and signing details remain blank until supplied by the authorised execution workflow.'),
        { type: 'signatures', labels: ['Authorised Signatory', 'Borrower / Mortgagor', 'Co-Borrower'] },
        { type: 'signatures', labels: ['Guarantor', 'Witness 1', 'Witness 2'] },
      ],
    },
    {
      heading: 'SCHEDULE I - PART A - LOAN DETAILS',
      blocks: [
        { type: 'table', columns: ['Field', 'Value'], rows: [
          ['Loan Account Number', agreementField(fields, 'loanAccountNumber')],
          ['Date of Execution', agreementField(fields, 'executionDate')],
          ['Place of Execution', agreementField(fields, 'placeOfExecution')],
          ['Branch / Office of Lender', agreementField(fields, 'branchDetails')],
          ['Borrower / Mortgagor', agreementField(fields, 'borrowerNameAddress')],
          ['Co-Borrower(s)', agreementField(fields, 'coBorrowerNameAddress')],
          ['Guarantor(s), if any', agreementField(fields, 'guarantorNameAddress', 'Not applicable')],
          ['Type of Loan', agreementField(fields, 'specifiedPurpose')],
          ['Nature of Mortgage', 'As supported by validated saved collateral and security records'],
          ['Principal Loan Amount (Rs.)', agreementField(fields, 'loanAmount')],
          ['Amount in Words', agreementField(fields, 'loanAmountWords')],
          ['Specified Purpose', agreementField(fields, 'specifiedPurpose')],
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
      ],
    },
    {
      heading: 'SCHEDULE I - PART A - CONTINUED',
      blocks: [
        p('The Loan account shall be classified SMA-0 up to 30 days overdue, SMA-1 for 31-60 days, SMA-2 for 61-90 days and NPA beyond 90 days, reckoned from the due date of the earliest unpaid instalment, per extant RBI norms.'),
        p('I/We have read and understood the terms of this Agreement, including this Schedule I, and confirm acceptance of the same of my/our own free will, without coercion.'),
        { type: 'table', columns: ['Applicant sequence', 'Name', 'Relationship', 'Address'], rows: borrowerRows(fields).map((row) => [row[0], row[1], row[3], row[4]]), options: { widths: [28, 42, 42, 66] } },
        { type: 'signatures', labels: ['Borrower / Mortgagor', 'Co-Borrower(s)', 'Guarantor'] },
      ],
    },
    {
      heading: 'SCHEDULE I - PART B - CONDITIONS PRECEDENT',
      blocks: [
        p('The Lender\'s obligation to disburse is subject to satisfaction of the following conditions:'),
        p('1. Completion of KYC and other checks required by applicable law.'),
        p('2. No Material Adverse Change in the Lender\'s opinion.'),
        p('3. Execution and perfection of the mortgage over the Mortgaged Property and deposit of original title deeds.'),
        p('4. Receipt of a title search report or legal opinion confirming clear and marketable title.'),
        p('5. Receipt of a valuation report from an approved valuer.'),
        p('6. Execution of the Demand Promissory Note and, where applicable, Letter of Guarantee.'),
        p('7. Certified board or authority resolutions where the Borrower or Mortgagor is not an individual.'),
        p('8. No Event of Default subsisting.'),
        p('9. Such other condition as the Lender may reasonably direct by Notice.'),
      ],
    },
    {
      heading: 'SCHEDULE II - MEMORANDUM OF DEPOSIT OF TITLE DEEDS AND DESCRIPTION OF MORTGAGED PROPERTY',
      blocks: [
        p('On the date set out in Schedule I, the Borrower / Mortgagor shall attend the Lender branch with the intention of creating the mortgage over the property described below to secure repayment of the Loan.'),
        p('The Mortgagor shall deposit the original title deeds listed in Part B with the intention of creating a first and exclusive mortgage in favour of the Lender, subject to the final legal and execution workflow.'),
        p('The Mortgagor confirms that the deposit is voluntary, with knowledge of its legal effect and without intent to defeat or delay another creditor. The mortgage is continuing security until full repayment and release.'),
        c('Part A - Description of Mortgaged Property.', property),
        p('All that piece and parcel of the property, together with buildings, structures, fixtures, fittings, rights, easements and appurtenances, present and future, as supported by the validated collateral record.'),
        c('Part B - Details of Title Deeds Deposited.', '[TITLE DEED SCHEDULE TO BE COMPLETED FROM AUTHORITATIVE EXECUTION RECORDS]'),
        p('For the verified lender - Authorised Signatory'),
        { type: 'signatures', labels: ['Borrower / Mortgagor', 'Co-Borrower', 'Witness'] },
      ],
    },
    {
      heading: 'SCHEDULE III - DEMAND PROMISSORY NOTE',
      blocks: [
        p(`Date: ${agreementField(fields, 'executionDate')}    Place: ${agreementField(fields, 'placeOfExecution')}    Rs. ${agreementField(fields, 'loanAmount')}`),
        p(`ON DEMAND, the Borrower(s) and Co-Borrower(s) named in Schedule I promise jointly and severally to pay the verified lender the sum of Rs. ${agreementField(fields, 'loanAmount')} (Rupees ${agreementField(fields, 'loanAmountWords')} only), together with interest, expenses, charges and other sums due.`),
        { type: 'table', columns: ['Party', 'Age', 'Relationship', 'Residential Address'], rows: borrowerRows(fields).map((row) => [row[0], row[2], row[3], row[4]]), options: { widths: [35, 22, 45, 76] } },
        p('SIGNED, SEALED AND DELIVERED. Any prescribed revenue stamp and signature requirements remain subject to the execution workflow.'),
        { type: 'signatures', labels: ['Borrower', 'Co-Borrower 1', 'Co-Borrower 2'] },
      ],
    },
    {
      heading: 'SCHEDULE IV - POWER OF ATTORNEY - LIMITED ADMINISTRATIVE PURPOSES',
      blocks: [
        p('(To be notarised where required)'),
        p('This Power of Attorney is limited to administrative and procedural acts connected with the Security. It does not authorise sale, transfer, lease or alienation of the Mortgaged Property.'),
        p('The Borrower / Mortgagor appoints the verified lender to represent the Obligor before registration or regulatory authorities, file security forms, receive notices concerning the Security, correspond with societies or builders regarding NOCs and execute a release or reconveyance after full repayment.'),
        p('No power to sell, convey, lease, mortgage further or otherwise alienate the Mortgaged Property is created by this document. It stands revoked automatically on full repayment and execution of the release.'),
        p('Execution date and notarisation status remain blank until supplied by the authorised workflow.'),
        { type: 'signatures', labels: ['Borrower / Mortgagor', 'Co-Borrower', 'Witness'] },
      ],
    },
    {
      heading: 'SCHEDULE V - LETTER OF GUARANTEE',
      blocks: [
        p('This Schedule applies only when an active guarantor is authoritatively confirmed.'),
        p(`The undersigned guarantor refers to the Loan Agreement under which the Lender has sanctioned and disbursed a loan of Rs. ${agreementField(fields, 'loanAmount')} to the Borrower. The Guarantor irrevocably and unconditionally guarantees payment and performance as primary obligor and not merely as surety.`),
        c('1.', 'This is a continuing guarantee and shall not be discharged by indulgence, time or forbearance.'),
        c('2.', 'The Guarantor waives any right to require the Lender first to proceed against the Borrower or exhaust remedies against the Security.'),
        c('3.', 'This Letter is governed by the laws of India and the dispute-resolution clause applies mutatis mutandis.'),
        { type: 'table', columns: ['Guarantor', 'Age', 'Relationship', 'Residential Address'], rows: [[guarantor?.name || 'Not applicable', guarantor?.age || '', guarantor?.relation || '', guarantor?.address || 'Not applicable']], options: { widths: [42, 22, 45, 69] } },
        { type: 'signatures', labels: ['Guarantor', 'Place / Date', 'Witness'] },
      ],
    },
    {
      heading: 'SCHEDULE VI - ACKNOWLEDGMENT OF LIABILITY',
      blocks: [
        p('Reusable Form - Section 18, Limitation Act, 1963'),
        p(`To, ${agreementField(fields, 'lenderName')}`),
        p(`Date: ${agreementField(fields, 'executionDate')}    Re: Acknowledgment of outstanding liability - Loan Account No. ${agreementField(fields, 'loanAccountNumber')}`),
        p('The Borrower, Co-Borrower(s) and Guarantor(s) acknowledge that as on the date of this letter they owe the Lender a sum of Rs. [OUTSTANDING LIABILITY TO BE FILLED AT EXECUTION] together with further interest, charges and costs.'),
        p('This acknowledgment is made voluntarily with full knowledge of its legal effect, including Section 18 of the Limitation Act, 1963, and is intended to extend the period of limitation for recovery.'),
        p('The signing date and outstanding liability amount remain blank and must not be inferred from sanctioned principal or schedule totals.'),
        { type: 'signatures', labels: ['Borrower', 'Co-Borrower', 'Guarantor'] },
      ],
    },
    {
      heading: 'APPENDIX 1 - DEFINITIONS AND INTERPRETATION',
      blocks: [
        p('Affiliate means any subsidiary, holding company or associate/group company of the Lender.'),
        p('Business Day means a day other than Saturday, Sunday or bank holiday on which banks are open at the Lender branch.'),
        p('Due Date means the date specified in Schedule I on which an instalment or other Outstanding Amount falls due.'),
        p('Encumbrance means any mortgage, lien, charge, pledge, hypothecation, security interest or third-party right.'),
        p('Event of Default has the meaning given in Appendix 2.'),
        p('Expenses means costs, charges and expenses, including legal costs, incurred in connection with this Agreement or enforcement of rights and Security.'),
        p('Instalment / EMI means the amount payable on each Due Date comprising principal, interest and other Outstanding Amounts.'),
        p('Loan means the loan sanctioned to the Borrower as set out in Schedule I.'),
        p('Loan Documents include this Agreement, Schedules, Appendices, sanction letter, KFS, mortgage documents, Demand Promissory Note, Power of Attorney, Letter of Guarantee and acknowledgment forms.'),
        p('Material Adverse Change means an event or circumstance that materially impairs repayment ability or the value or enforceability of Security.'),
        p('Mortgaged Property means the immovable property described in Schedule II over which the mortgage is created in favour of the Lender.'),
        p('Non-Performing Asset or NPA means an account classified under applicable RBI prudential norms where amounts remain unpaid beyond the prescribed period.'),
        p('Notice means a notice given under the Loan Documents, including electronic communication.'),
        p('Obligors means collectively the Borrower, Co-Borrower(s), Mortgagor(s) and Guarantor(s).'),
        p('Outstanding Amount means principal outstanding, accrued interest, default charges, Expenses and all other sums due.'),
        p('Security means the mortgage over the Mortgaged Property and any other security interest created pursuant to the Loan Documents.'),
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
        p('5. The Security is not perfected, becomes invalid, unenforceable or insufficient and is not remedied.'),
        p('6. Any attachment, distress, execution or similar process over the Mortgaged Property or other Obligor asset.'),
        p('7. Dishonour of a cheque or failure of a NACH, ECS or standing instruction issued for repayment.'),
        p('8. Initiation of insolvency, winding-up, liquidation or analogous proceedings.'),
        p('9. Occurrence of a Material Adverse Change.'),
        p('10. Obstruction of the Lender\'s administration of the Loan or exercise of recovery rights.'),
        p('11. Any other event designated as an Event of Default under the Loan Documents.'),
        { type: 'signatures', labels: ['Borrower', 'Co-Borrower', 'Guarantor'] },
      ],
    },
    {
      heading: 'APPENDIX 3 - BORROWER\'S UNDERTAKINGS',
      blocks: [
        c('Affirmative Covenants.', 'Apply the Loan solely towards the specified purpose; keep the Mortgaged Property insured and in good, marketable condition; notify the Lender of default, litigation or Material Adverse Change; permit inspection of the property and records; make property taxes and statutory payments; maintain approvals where applicable; and provide financial and other information reasonably required.'),
        c('Negative Covenants.', 'Create no further Encumbrance over the Mortgaged Property without consent; do not sell, transfer, lease or part with possession without consent; do not use the Loan for a speculative, illegal or unauthorised purpose; and do not restructure or change constitution in a manner likely materially to affect repayment where applicable.'),
        p('These undertakings are subject to the final verified legal identity, execution data and lender-approved agreement version. They are not evidence that the agreement has been executed.'),
        { type: 'signatures', labels: ['Borrower', 'Co-Borrower', 'Guarantor'] },
      ],
    },
  ];
}

export const SECURED_CONTENT_ENTRIES = [
  'Loan Agreement',
  'Schedule I - Part A: Loan Details | Part B: Conditions Precedent',
  'Schedule II - Memorandum of Deposit of Title Deeds / Mortgaged Property',
  'Schedule III - Demand Promissory Note',
  'Schedule IV - Limited Power of Attorney',
  'Schedule V - Letter of Guarantee (if applicable)',
  'Schedule VI - Acknowledgment of Liability',
  'Appendix 1 - Definitions | Appendix 2 - Events of Default | Appendix 3 - Undertakings',
];
