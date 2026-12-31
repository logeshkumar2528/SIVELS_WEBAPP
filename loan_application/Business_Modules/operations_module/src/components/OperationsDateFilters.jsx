import { useState } from 'react';
import AppDatePicker from '../../../../Core/src/components/AppDatePicker/AppDatePicker';

export default function OperationsDateFilters({
  fromDate,
  toDate,
  onFromDateChange,
  onToDateChange,
  onClear,
}) {
  const [rangeError, setRangeError] = useState('');

  const handleFromDateChange = (nextValue) => {
    if (toDate && nextValue && nextValue > toDate) {
      setRangeError('From Date cannot be after To Date.');
      return;
    }
    setRangeError('');
    onFromDateChange(nextValue);
  };

  const handleToDateChange = (nextValue) => {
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
        <AppDatePicker
          value={fromDate}
          max={toDate || undefined}
          onChange={handleFromDateChange}
          ariaLabel="Filter from date"
        />
      </label>
      <label className="operations-new-applications-date-filter">
        <span className="operations-new-applications-filter-label">To Date</span>
        <AppDatePicker
          value={toDate}
          min={fromDate || undefined}
          onChange={handleToDateChange}
          ariaLabel="Filter to date"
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
