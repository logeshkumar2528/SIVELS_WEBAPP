import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileText } from 'lucide-react';
import './MasterDescriptionPopover.css';

export function MasterDescriptionPopover({ title, description }) {
  const buttonRef = useRef(null);
  const popoverRef = useRef(null);
  const [isOpen, setIsOpen] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const id = useId();
  const popoverId = `master-description-popover-${id.replace(/:/g, '')}`;
  const hasDescription = typeof description === 'string'
    ? description.trim().length > 0
    : description !== null && description !== undefined;

  const updatePosition = useCallback(() => {
    if (!buttonRef.current) return;

    const rect = buttonRef.current.getBoundingClientRect();
    const width = Math.min(360, window.innerWidth - 32);
    const gap = 8;
    let left = rect.left;
    let top = rect.bottom + gap;

    if (left + width > window.innerWidth - 16) left = window.innerWidth - width - 16;
    if (left < 16) left = 16;
    if (top + 260 > window.innerHeight - 16) top = Math.max(16, rect.top - 260 - gap);

    setPosition({ top, left });
  }, []);

  const closePopover = useCallback(() => {
    setIsOpen(false);
    requestAnimationFrame(() => buttonRef.current?.focus());
  }, []);

  useEffect(() => {
    if (!isOpen) return undefined;

    updatePosition();
    const handlePointerDown = (event) => {
      if (buttonRef.current?.contains(event.target) || popoverRef.current?.contains(event.target)) return;
      closePopover();
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') closePopover();
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);

    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [closePopover, isOpen, updatePosition]);

  if (!hasDescription) {
    return <span className="master-description-empty">—</span>;
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="master-description-trigger"
        aria-label={`View description for ${title || 'record'}`}
        aria-expanded={isOpen}
        aria-controls={isOpen ? popoverId : undefined}
        onClick={() => (isOpen ? closePopover() : setIsOpen(true))}
      >
        <FileText size={15} aria-hidden="true" />
        <span>View Description</span>
      </button>

      {isOpen && createPortal(
        <div
          ref={popoverRef}
          id={popoverId}
          className="master-description-popover"
          role="dialog"
          aria-label={`${title || 'Record'} description`}
          style={{ top: position.top, left: position.left }}
        >
          <h3>{title || 'Description'}</h3>
          <div className="master-description-popover-body">{description}</div>
        </div>,
        document.body,
      )}
    </>
  );
}
