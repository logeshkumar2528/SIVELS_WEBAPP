import { InitialLoanBasicDetails } from '../../pages/Maker/LoanBasicDetails/LoanBasicDetails';
import { InitialFees } from '../../pages/Maker/Fees/Fees';
import { InitialRepaymentSchedule } from '../../pages/Maker/RepaymentSchedule/RepaymentSchedule';
import { InitialCovenants } from '../../pages/Maker/Covenants/Covenants';
import { InitialMandateDetails } from '../../pages/Maker/MandateDetails/MandateDetails';
import { InitialChequeDetails } from '../../pages/Maker/ChequeDetails/ChequeDetails';

// Further disbursement is a request-scoped entry into the original workflow.
// These are the same six page components used by INITIAL mode, so their
// existing layouts, controls, tables, modals and navigation remain canonical.
export default function FurtherDisbursementRequestPage({ pageKey }) {
  switch (pageKey) {
    case 'fees':
      return <InitialFees requestMode />;
    case 'repayment-schedule':
      return <InitialRepaymentSchedule requestMode />;
    case 'covenants':
      return <InitialCovenants requestMode />;
    case 'mandate-details':
      return <InitialMandateDetails requestMode />;
    case 'cheque-details':
      return <InitialChequeDetails requestMode />;
    case 'loan-basic-details':
    default:
      return <InitialLoanBasicDetails requestMode />;
  }
}
