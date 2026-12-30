import React, { useState, useRef, useEffect, useId } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Search } from 'lucide-react';
import './Select.css';

const DROPDOWN_MAX_HEIGHT = 240;
const DROPDOWN_GAP = 4;

const normalizeText = (text) => String(text ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

function measureTrigger(trigger, searchable) {
  const r = trigger.getBoundingClientRect();
  // With search, a phone keyboard can cover part of the page, so use only the visible area.
  const viewport = searchable ? window.visualViewport : null;
  const visibleTop = viewport ? viewport.offsetTop : 0;
  const visibleBottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
  const spaceBelow = visibleBottom - r.bottom;
  const spaceAbove = Math.min(r.top, visibleBottom) - visibleTop;
  // Open upwards if there's not enough space below AND there is more space above
  const openUp = spaceBelow < DROPDOWN_MAX_HEIGHT + DROPDOWN_GAP && spaceAbove > spaceBelow;
  const space = (openUp ? spaceAbove : spaceBelow) - DROPDOWN_GAP * 2;

  return {
    bottom: r.bottom,
    top: searchable ? Math.min(r.top, visibleBottom) : r.top,
    left: r.left,
    width: r.width,
    maxHeight: Math.max(120, Math.min(DROPDOWN_MAX_HEIGHT, space)),
    openUp,
  };
}

export default function Select({ 
  value, 
  onChange, 
  options = [], 
  placeholder = "Select an option", 
  icon,
  className = "",
  disabled = false,
  error = false,
  searchable = false,
  searchPlaceholder = 'Search...',
  noResultsText = 'No results found'
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(-1);
  const searchRef = useRef(null);
  const listRef = useRef(null);
  const listId = useId();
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

  const selectedOption = options.find(
    (opt) =>
      opt.value === value ||
      (value !== '' && value !== null && value !== undefined && String(opt.value) === String(value)) ||
      (typeof value === 'string' && value.trim() !== '' && typeof opt.label === 'string' && opt.label.trim().toLowerCase() === value.trim().toLowerCase())
  );

  const searchText = searchable ? normalizeText(query) : '';
  const visibleOptions = searchText
    ? options.filter((opt) => normalizeText(opt.label).includes(searchText))
    : options;

  useEffect(() => {
    if (isOpen && searchable) searchRef.current?.focus({ preventScroll: true });
  }, [isOpen, searchable]);

  useEffect(() => {
    if (!isOpen || !searchable || activeIndex < 0) return;
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [isOpen, searchable, activeIndex]);

  const closeAndRefocus = () => {
    setIsOpen(false);
    if (searchable) triggerRef.current?.focus({ preventScroll: true });
  };

  const selectOption = (nextValue) => {
    if (disabled || checkFieldsetDisabled()) return;
    onChange(nextValue);
    closeAndRefocus();
  };

  const handleSearchKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, visibleOptions.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const option = visibleOptions[activeIndex];
      if (option) selectOption(option.value);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeAndRefocus();
    } else if (e.key === 'Tab') {
      // Back to the field first, so Tab moves on from there.
      closeAndRefocus();
    }
  };

  useEffect(() => {
    function handleClickOutside(event) {
      if (triggerRef.current && !triggerRef.current.contains(event.target)) {
        // If they clicked inside the portal dropdown, we handle it in the onClick of the li
        // But we need to check if the click was inside the portal.
        // Actually, easiest is to let the li onClick close it, and if they click elsewhere, close it.
      }
    }
    
    // Better click outside logic that works with portals:
    const handleDocumentClick = (e) => {
      if (triggerRef.current && triggerRef.current.contains(e.target)) return;
      if (e.target instanceof Element && e.target.closest('.aw-custom-select-dropdown')) return;
      setIsOpen(false);
    };

    if (isOpen) {
      document.addEventListener("mousedown", handleDocumentClick);
      
      const handleScroll = (e) => {
        if (e.target instanceof Element && e.target.closest('.aw-custom-select-dropdown')) return;
        if (searchable) {
          // Opening a phone keyboard resizes or scrolls the page; follow the field instead of closing.
          if (triggerRef.current) setRect(measureTrigger(triggerRef.current, true));
          return;
        }
        setIsOpen(false);
      };
      const viewport = searchable ? window.visualViewport : null;
      window.addEventListener("scroll", handleScroll, true);
      window.addEventListener("resize", handleScroll);
      viewport?.addEventListener("resize", handleScroll);
      
      return () => {
        document.removeEventListener("mousedown", handleDocumentClick);
        window.removeEventListener("scroll", handleScroll, true);
        window.removeEventListener("resize", handleScroll);
        viewport?.removeEventListener("resize", handleScroll);
      };
    }
  }, [isOpen, searchable]);

  const handleToggle = () => {
    if (disabled || checkFieldsetDisabled()) {
      if (isOpen) setIsOpen(false);
      return;
    }
    if (!isOpen && triggerRef.current) {
      setRect(measureTrigger(triggerRef.current, searchable));
      setQuery('');
      setActiveIndex(selectedOption ? options.indexOf(selectedOption) : -1);
    }
    setIsOpen(!isOpen);
  };

  return (
    <>
      <div 
        ref={triggerRef}
        className={`aw-custom-select-trigger ${error ? 'has-error' : ''} ${isOpen ? 'is-open' : ''} ${icon ? 'has-icon' : ''} ${effectivelyDisabled ? 'is-disabled' : ''} ${className}`}
        onClick={handleToggle}
        tabIndex={effectivelyDisabled ? -1 : 0}
        role="combobox"
        aria-expanded={isOpen}
        aria-disabled={effectivelyDisabled}
        onKeyDown={(e) => {
          if (effectivelyDisabled) return;
          if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
            e.preventDefault();
            handleToggle();
          }
        }}
      >
        {icon && <span className="aw-custom-select-icon">{icon}</span>}
        <span className={`aw-custom-select-value ${!selectedOption ? 'is-placeholder' : ''}`}>
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown className={`aw-custom-select-chevron ${isOpen ? 'open' : ''}`} size={16} />
      </div>

      {isOpen && !effectivelyDisabled && rect && createPortal(
        <div 
          className={`aw-custom-select-dropdown ${rect.openUp ? 'open-up' : 'open-down'} ${searchable ? 'is-searchable' : ''}`}
          style={{
            position: 'fixed',
            ...(rect.openUp 
                ? { bottom: `${window.innerHeight - rect.top + 4}px` } 
                : { top: `${rect.bottom + 4}px` }),
            left: `${rect.left}px`,
            width: `${rect.width}px`,
            zIndex: 99999,
            ...(searchable ? { maxHeight: `${rect.maxHeight}px` } : {}),
            // Opening upwards, a fixed height keeps the search box still while the list shrinks.
            ...(searchable && rect.openUp ? { height: `${rect.maxHeight}px` } : {})
          }}
        >
          {searchable && (
            <div className="aw-custom-select-search">
              <Search className="aw-custom-select-search-icon" size={14} aria-hidden="true" />
              <input
                ref={searchRef}
                type="text"
                role="searchbox"
                className="aw-custom-select-search-input"
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                aria-controls={listId}
                aria-activedescendant={visibleOptions[activeIndex] ? `${listId}-${activeIndex}` : undefined}
                autoComplete="off"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(e.target.value.trim() ? 0 : -1);
                }}
                onKeyDown={handleSearchKeyDown}
              />
            </div>
          )}
          <ul
            ref={listRef}
            className="aw-custom-select-options"
            {...(searchable ? { id: listId, role: 'listbox' } : {})}
          >
            {searchText && visibleOptions.length === 0 && (
              <li className="aw-custom-select-empty" role="presentation">{noResultsText}</li>
            )}
            {placeholder && !searchText && (
              <li 
                className={`aw-custom-select-option ${value === '' ? 'selected' : ''} placeholder-option`}
                onClick={() => selectOption('')}
              >
                {placeholder}
              </li>
            )}
            {visibleOptions.map((option, index) => {
              const isSelected = option.value === value || (value !== '' && value !== null && value !== undefined && String(option.value) === String(value));
              return (
                <li 
                  key={index} 
                  className={`aw-custom-select-option ${isSelected ? 'selected' : ''} ${searchable && index === activeIndex ? 'is-active' : ''}`}
                  {...(searchable ? {
                    id: `${listId}-${index}`,
                    role: 'option',
                    'aria-selected': isSelected,
                    'data-active': index === activeIndex,
                  } : {})}
                  onClick={() => selectOption(option.value)}
                >
                  {option.label}
                </li>
              );
            })}
          </ul>
        </div>,
        document.body
      )}
    </>
  );
}
