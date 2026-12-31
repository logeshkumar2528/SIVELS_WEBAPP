import { useState } from 'react';
import dayjs from 'dayjs';
import customParseFormat from 'dayjs/plugin/customParseFormat';
import { DatePicker } from '@mui/x-date-pickers/DatePicker';
import { normalizeDateOfBirth } from '../../utils/dateHelper';
import './AppDatePicker.css';

dayjs.extend(customParseFormat);

const toDayjs = (value) => {
  const iso = normalizeDateOfBirth(value);
  if (!iso) return null;
  const parsed = dayjs(iso, 'YYYY-MM-DD', true);
  return parsed.isValid() ? parsed : null;
};

export default function AppDatePicker({
  id,
  name,
  value,
  onChange,
  onBlur,
  disabled = false,
  readOnly = false,
  required = false,
  max,
  min,
  error = false,
  className = '',
  ariaLabel,
  openOnClick = false,
  hideOpenPickerButton = false,
}) {
  const [open, setOpen] = useState(false);
  const canOpen = openOnClick && !disabled && !readOnly;

  return (
    <div
      className={canOpen ? 'app-date-picker-wrap app-date-picker-open-on-click' : 'app-date-picker-wrap'}
      onMouseDown={canOpen ? () => setOpen(true) : undefined}
    >
      <DatePicker
        format="DD/MM/YYYY"
        value={toDayjs(value)}
        onChange={(next) => {
          if (!next || !next.isValid()) {
            onChange?.('');
          } else {
            onChange?.(next.format('YYYY-MM-DD'));
          }
          if (canOpen) {
            setOpen(false);
          }
        }}
        disabled={disabled}
        readOnly={readOnly}
        maxDate={toDayjs(max) || undefined}
        minDate={toDayjs(min) || undefined}
        open={canOpen ? open : undefined}
        onOpen={canOpen ? () => setOpen(true) : undefined}
        onClose={canOpen ? () => setOpen(false) : undefined}
        slotProps={{
          textField: {
            id,
            name,
            required,
            error: Boolean(error),
            onBlur,
            fullWidth: true,
            size: 'small',
            className: `app-date-picker ${error ? 'app-date-picker-invalid' : ''} ${className}`.trim(),
          },
          htmlInput: ariaLabel ? { 'aria-label': ariaLabel } : undefined,
          openPickerButton: hideOpenPickerButton ? { sx: { display: 'none' } } : undefined,
          field: {
            clearable: !required && !readOnly && !disabled,
          },
        }}
      />
    </div>
  );
}
