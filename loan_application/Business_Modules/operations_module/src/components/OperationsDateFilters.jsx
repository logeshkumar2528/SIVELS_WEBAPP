import { useState } from 'react';

export default function OperationsDateFilters({
  fromDate,
  toDate,
  onFromDateChange,
  onToDateChange,
  onClear,
}) {
  const [rangeError, setRangeError] = useState('');

  const handleFromDateChange = (event) => {
    const nextValue = event.target.value;
    if (toDate && nextValue && nextValue > toDate) {
      setRangeError('From Date cannot be after To Date.');
      return;
    }
    setRangeError('');
    onFromDateChange(nextValue);
  };

  const handleToDateChange = (event) => {
    const nextValue = event.target.value;
    if (fromDate && nextValue && nextValue < fromDate) {
      setRangeError('To Date cannot be before From Date.');
      return;
    }
    setRangeError('');
    onToDateChange(nextValue);
  };

  const handleClear = () => {
    setRangeError('');
    onClear();
  };

  return (
    <div className="operations-new-applications-date-filters">
      <label className="operations-new-applications-date-filter">
        <span className="operations-new-applications-filter-label">From Date</span>
        <input
          type="date"
          value={fromDate}
          max={toDate || undefined}
          onChange={handleFromDateChange}
          aria-label="Filter from date"
        />
      </label>
      <label className="operations-new-applications-date-filter">
        <span className="operations-new-applications-filter-label">To Date</span>
        <input
          type="date"
          value={toDate}
          min={fromDate || undefined}
          onChange={handleToDateChange}
          aria-label="Filter to date"
        />
      </label>
      <button
        type="button"
        className="operations-new-applications-toolbar-action"
        onClick={handleClear}
        disabled={!fromDate && !toDate}
      >
        Clear Dates
      </button>
      {rangeError && <span className="operations-new-applications-date-filter-error" role="alert">{rangeError}</span>}
    </div>
  );
}
