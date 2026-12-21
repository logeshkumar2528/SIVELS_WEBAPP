import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight } from 'lucide-react';
import { formatDateOfBirth, normalizeDateOfBirth } from '../../../../../Core/src/utils/dateHelper';
import './DatePicker.css';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

const DAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

// Generate years from 1900 to current year + 10
const currentYear = new Date().getFullYear();
const YEARS = Array.from({ length: currentYear - 1900 + 11 }, (_, i) => 1900 + i).reverse();

function getDaysInMonth(year, month) {
  return new Date(year, month + 1, 0).getDate();
}

function getFirstDayOfMonth(year, month) {
  return new Date(year, month, 1).getDay();
}

function formatDateDisplay(dateStr, calendarDate) {
  if (!dateStr) return '';
  if (calendarDate) return formatDateOfBirth(dateStr, String(dateStr));
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `${day}-${month}-${year}`; // display DD-MM-YYYY
}

export default function DatePicker({
  value,
  onChange,
  placeholder = "Select date",
  className = "",
  disabled = false,
  error = false,
  max,
  calendarDate = false,
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [rect, setRect] = useState(null);
  const [isFieldsetDisabled, setIsFieldsetDisabled] = useState(false);
  const triggerRef = useRef(null);

  const checkFieldsetDisabled = () => {
    if (triggerRef.current) {
      return Boolean(triggerRef.current.closest('fieldset:disabled, fieldset[disabled]'));
    }
    return false;
  };

  useEffect(() => {
    setIsFieldsetDisabled(checkFieldsetDisabled());
  });

  const effectivelyDisabled = Boolean(disabled || isFieldsetDisabled || checkFieldsetDisabled());
  
  // Date states for the calendar view
  const parseDateValue = (dateValue) => {
    if (!dateValue) return null;
    if (calendarDate) {
      const normalized = normalizeDateOfBirth(dateValue);
      if (!normalized) return null;
      const [year, month, day] = normalized.split('-').map(Number);
      return new Date(year, month - 1, day);
    }
    const parsed = new Date(dateValue);
    return isNaN(parsed.getTime()) ? null : parsed;
  };

  const initialDate = parseDateValue(value) || new Date();
  const [viewDate, setViewDate] = useState(initialDate);

  useEffect(() => {
    const handleDocumentClick = (e) => {
      if (triggerRef.current && triggerRef.current.contains(e.target)) return;
      if (e.target instanceof Element && e.target.closest('.aw-datepicker-dropdown')) return;
      setIsOpen(false);
    };

    if (isOpen) {
      document.addEventListener('mousedown', handleDocumentClick);
      
      const handleScroll = (e) => {
        if (e.target instanceof Element && e.target.closest('.aw-datepicker-dropdown')) return;
        setIsOpen(false);
      };
      
      window.addEventListener('scroll', handleScroll, true);
      window.addEventListener('resize', handleScroll);

      return () => {
        document.removeEventListener('mousedown', handleDocumentClick);
        window.removeEventListener('scroll', handleScroll, true);
        window.removeEventListener('resize', handleScroll);
      };
    }
  }, [isOpen]);

  const handleToggle = () => {
    if (disabled || checkFieldsetDisabled()) {
      if (isOpen) setIsOpen(false);
      return;
    }
    if (!isOpen && triggerRef.current) {
      const r = triggerRef.current.getBoundingClientRect();
      const spaceBelow = window.innerHeight - r.bottom;
      const spaceAbove = r.top;
      // Dropdown needs ~340px
      const openUp = spaceBelow < 340 && spaceAbove > spaceBelow;
      
      setRect({
        bottom: r.bottom,
        top: r.top,
        left: r.left,
        width: r.width,
        openUp
      });
      
      // Reset view to selected date when opening
      const selectedValue = parseDateValue(value);
      if (selectedValue) {
        setViewDate(selectedValue);
      } else {
        setViewDate(new Date());
      }
    }
    setIsOpen(!isOpen);
  };

  const handlePrevMonth = () => {
    setViewDate(new Date(viewDate.getFullYear(), viewDate.getMonth() - 1, 1));
  };

  const handleNextMonth = () => {
    setViewDate(new Date(viewDate.getFullYear(), viewDate.getMonth() + 1, 1));
  };

  const handleMonthChange = (e) => {
    setViewDate(new Date(viewDate.getFullYear(), parseInt(e.target.value), 1));
  };

  const handleYearChange = (e) => {
    setViewDate(new Date(parseInt(e.target.value), viewDate.getMonth(), 1));
  };

  const handleDateSelect = (day) => {
    if (disabled || checkFieldsetDisabled()) return;
    const selected = new Date(viewDate.getFullYear(), viewDate.getMonth(), day);
    if (calendarDate) {
      const selectedDate = `${selected.getFullYear()}-${String(selected.getMonth() + 1).padStart(2, '0')}-${String(selected.getDate()).padStart(2, '0')}`;
      onChange(selectedDate);
      setIsOpen(false);
      return;
    }
    // Format as YYYY-MM-DD for standard input values
    const offset = selected.getTimezoneOffset();
    selected.setMinutes(selected.getMinutes() - offset);
    onChange(selected.toISOString().split('T')[0]);
    setIsOpen(false);
  };

  const handleClear = () => {
    if (disabled || checkFieldsetDisabled()) return;
    onChange('');
    setIsOpen(false);
  };

  const handleToday = () => {
    if (disabled || checkFieldsetDisabled()) return;
    const today = new Date();
    if (calendarDate) {
      const todayDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      onChange(todayDate);
      setIsOpen(false);
      return;
    }
    const offset = today.getTimezoneOffset();
    today.setMinutes(today.getMinutes() - offset);
    onChange(today.toISOString().split('T')[0]);
    setIsOpen(false);
  };

  const renderCalendarDays = () => {
    const year = viewDate.getFullYear();
    const month = viewDate.getMonth();
    const daysInMonth = getDaysInMonth(year, month);
    const firstDay = getFirstDayOfMonth(year, month);
    const daysInPrevMonth = getDaysInMonth(year, month - 1);
    
    const maxDate = parseDateValue(max);
    if (maxDate) maxDate.setHours(23, 59, 59, 999);
    
    const today = new Date();
    today.setHours(0,0,0,0);
    
    const selectedDate = parseDateValue(value);
    if (selectedDate) selectedDate.setHours(0,0,0,0);

    const days = [];

    // Prev month days
    for (let i = firstDay - 1; i >= 0; i--) {
      days.push(
        <div key={`prev-${i}`} className="aw-datepicker-day muted disabled">
          {daysInPrevMonth - i}
        </div>
      );
    }

    // Current month days
    for (let i = 1; i <= daysInMonth; i++) {
      const currentDate = new Date(year, month, i);
      currentDate.setHours(0,0,0,0);
      
      const isToday = currentDate.getTime() === today.getTime();
      const isSelected = selectedDate && currentDate.getTime() === selectedDate.getTime();
      const isDisabled = maxDate && currentDate > maxDate;

      days.push(
        <div 
          key={`day-${i}`} 
          className={`aw-datepicker-day ${isToday ? 'today' : ''} ${isSelected ? 'selected' : ''} ${isDisabled ? 'disabled' : ''}`}
          onClick={() => !isDisabled && handleDateSelect(i)}
        >
          {i}
        </div>
      );
    }

    // Next month days to complete grid (42 cells max)
    const totalCells = days.length;
    const remainingCells = 42 - totalCells;
    for (let i = 1; i <= remainingCells; i++) {
      days.push(
        <div key={`next-${i}`} className="aw-datepicker-day muted disabled">
          {i}
        </div>
      );
    }

    return days;
  };

  return (
    <div className={`aw-datepicker-container ${effectivelyDisabled ? 'is-disabled' : ''}`}>
      <div 
        ref={triggerRef}
        className={`aw-datepicker-trigger ${error ? 'has-error' : ''} ${isOpen ? 'is-open' : ''} ${effectivelyDisabled ? 'is-disabled' : ''} has-icon ${className}`}
        onClick={handleToggle}
        tabIndex={effectivelyDisabled ? -1 : 0}
        aria-disabled={effectivelyDisabled}
        onKeyDown={(e) => {
          if (effectivelyDisabled) return;
          if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
            e.preventDefault();
            handleToggle();
          }
        }}
      >
        <CalendarIcon className="aw-datepicker-icon" size={14} />
        <span className={`aw-datepicker-value ${!value ? 'is-placeholder' : ''}`}>
          {value ? formatDateDisplay(value, calendarDate) : placeholder}
        </span>
      </div>

      {isOpen && !effectivelyDisabled && rect && createPortal(
        <div 
          className={`aw-datepicker-dropdown ${rect.openUp ? 'open-up' : 'open-down'}`}
          style={{
            position: 'fixed',
            ...(rect.openUp 
                ? { bottom: `${window.innerHeight - rect.top + 4}px` } 
                : { top: `${rect.bottom + 4}px` }),
            left: `${rect.left}px`,
            zIndex: 99999
          }}
        >
          <div className="aw-datepicker-header">
            <button onClick={handlePrevMonth} type="button">
              <ChevronLeft size={16} />
            </button>
            
            <div className="aw-datepicker-month-year">
              <select 
                className="aw-datepicker-select" 
                value={viewDate.getMonth()} 
                onChange={handleMonthChange}
              >
                {MONTHS.map((m, i) => (
                  <option key={m} value={i}>{m}</option>
                ))}
              </select>
              <select 
                className="aw-datepicker-select" 
                value={viewDate.getFullYear()} 
                onChange={handleYearChange}
              >
                {YEARS.map(y => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
            </div>

            <button onClick={handleNextMonth} type="button">
              <ChevronRight size={16} />
            </button>
          </div>

          <div className="aw-datepicker-grid">
            {DAYS.map(day => (
              <div key={day} className="aw-datepicker-day-name">{day}</div>
            ))}
            {renderCalendarDays()}
          </div>

          <div className="aw-datepicker-footer">
            <button type="button" onClick={handleClear}>Clear</button>
            <button type="button" onClick={handleToday}>Today</button>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
