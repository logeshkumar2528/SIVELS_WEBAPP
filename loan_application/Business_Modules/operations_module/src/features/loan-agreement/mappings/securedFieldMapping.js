const value = (key) => (fields) => fields?.[key];

const personValue = (personIndex, key) => (fields) => fields?.coBorrowers?.[personIndex]?.[key];

export const SECURED_FIELD_MAPPING = Object.freeze({
  schedule: [
    { key: 'loanAccountNumber', value: value('loanAccountNumber'), pageIndex: 6, x: 210, y: 692, width: 287, height: 15, fontSize: 8.5 },
    { key: 'borrowerNameAddress', value: value('borrowerNameAddress'), pageIndex: 6, x: 210, y: 576, width: 287, height: 25, fontSize: 8 },
    { key: 'coBorrowerNameAddress', value: value('coBorrowerNameAddress'), pageIndex: 6, x: 210, y: 547, width: 287, height: 25, fontSize: 8 },
    { key: 'guarantorNameAddress', value: value('guarantorNameAddress'), pageIndex: 6, x: 210, y: 518, width: 287, height: 25, fontSize: 8 },
    { key: 'loanAmount', value: value('loanAmount'), pageIndex: 6, x: 210, y: 344, width: 287, height: 15, fontSize: 8.5 },
    { key: 'specifiedPurpose', value: value('specifiedPurpose'), pageIndex: 6, x: 210, y: 315, width: 287, height: 15, fontSize: 8.5 },
    { key: 'disbursementCount', value: value('disbursementCount'), pageIndex: 6, x: 238, y: 286, width: 259, height: 15, fontSize: 8.5 },
    { key: 'tenureMonths', value: value('tenureMonths'), pageIndex: 6, x: 210, y: 257, width: 287, height: 15, fontSize: 8.5 },
    { key: 'interestRate', value: value('interestRate'), pageIndex: 6, x: 210, y: 228, width: 287, height: 15, fontSize: 8.5 },
    { key: 'processingFee', value: value('processingFee'), pageIndex: 6, x: 238, y: 199, width: 259, height: 15, fontSize: 8.5 },
    { key: 'penalCharge', value: value('penalCharge'), pageIndex: 6, x: 210, y: 170, width: 287, height: 15, fontSize: 8.5 },
    { key: 'emiAmount', value: value('emiAmount'), pageIndex: 6, x: 238, y: 112, width: 259, height: 15, fontSize: 8.5 },
    { key: 'emiDay', value: value('emiDay'), pageIndex: 6, x: 210, y: 83, width: 287, height: 15, fontSize: 8.5 },
  ],
  property: [
    { key: 'propertyDescription', value: value('propertyDescription'), pageIndex: 9, x: 52, y: 505, width: 490, height: 28, fontSize: 8 },
  ],
  promissory: [
    { key: 'loanAmount', value: value('loanAmount'), pageIndex: 10, x: 267, y: 694, width: 75, height: 13, fontSize: 8.5 },
    { key: 'borrowerName', value: (fields) => fields?.borrower?.name, pageIndex: 10, x: 107, y: 597, width: 78, height: 13, fontSize: 8 },
    { key: 'borrowerAddress', value: (fields) => fields?.borrower?.address, pageIndex: 10, x: 143, y: 579, width: 304, height: 13, fontSize: 8 },
    { key: 'coBorrower1Name', value: personValue(0, 'name'), pageIndex: 10, x: 176, y: 543, width: 75, height: 13, fontSize: 8 },
    { key: 'coBorrower1Address', value: personValue(0, 'address'), pageIndex: 10, x: 143, y: 524, width: 304, height: 13, fontSize: 8 },
    { key: 'coBorrower2Name', value: personValue(1, 'name'), pageIndex: 10, x: 176, y: 489, width: 75, height: 13, fontSize: 8 },
    { key: 'coBorrower2Address', value: personValue(1, 'address'), pageIndex: 10, x: 143, y: 470, width: 304, height: 13, fontSize: 8 },
  ],
});

export const SECURED_TEMPLATE_PAGE_COUNT = 17;

