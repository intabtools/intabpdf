import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import {
  computeSelectMenuLayout,
  findFirstEnabledIndex,
  findLastEnabledIndex,
  findNextEnabledIndex,
  findTypeaheadIndex,
  type SelectMenuLayout,
  type SelectOption,
} from './selectFieldUtils';

export type { SelectOption };

export interface SelectFieldProps<T extends string | number = string> {
  id?: string;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  options: readonly SelectOption<T>[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
  icon?: ReactNode;
  placeholder?: string;
  variant?: 'default' | 'compact';
  className?: string;
}

export default function SelectField<T extends string | number = string>({
  id,
  ariaLabel,
  ariaLabelledBy,
  options,
  value,
  onChange,
  disabled = false,
  icon,
  placeholder = 'Select an option',
  variant = 'default',
  className = '',
}: SelectFieldProps<T>): ReactNode {
  const generatedId = useId();
  const triggerId = id || `select-field-${generatedId}`;
  const listboxId = `${triggerId}-listbox`;

  const triggerRef = useRef<HTMLButtonElement>(null);
  const listboxRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const interactingWithMenuRef = useRef(false);
  const typeaheadBuffer = useRef('');
  const typeaheadTimer = useRef<number | null>(null);

  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [menuLayout, setMenuLayout] = useState<SelectMenuLayout | null>(null);

  const selectedIndex = options.findIndex((opt) => opt.value === value);
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  const measureLayout = useCallback((): SelectMenuLayout | null => {
    const triggerEl = triggerRef.current;
    if (!triggerEl || typeof window === 'undefined') return null;
    const rect = triggerEl.getBoundingClientRect();
    const vv = window.visualViewport;
    const viewportW = vv?.width ?? window.innerWidth;
    const viewportH = vv?.height ?? window.innerHeight;
    const mainEl = document.getElementById('main-content');
    const mainRect = mainEl?.getBoundingClientRect();
    const navEl = document.querySelector('.vt');
    const navRect = navEl?.getBoundingClientRect();
    const stbEl = document.querySelector('.stb');
    const stbRect = stbEl?.getBoundingClientRect();

    let safeTop = 0;
    let safeBottom = viewportH;
    if (mainRect && mainRect.height > 0) {
      safeTop = Math.max(0, mainRect.top);
      safeBottom = Math.min(viewportH, mainRect.bottom);
    }
    if (navRect && navRect.height > 0) {
      safeBottom = Math.min(safeBottom, navRect.top);
    }
    if (stbRect && stbRect.height > 0) {
      safeBottom = Math.min(safeBottom, stbRect.top);
    }

    return computeSelectMenuLayout({
      triggerRect: rect,
      viewportW,
      viewportH,
      safeTop,
      safeBottom,
      optionCount: options.length,
      compact: variant === 'compact',
    });
  }, [options.length, variant]);

  const openMenu = useCallback(() => {
    if (disabled || options.length === 0) return;
    const initialIndex =
      selectedIndex >= 0 && !options[selectedIndex]?.disabled
        ? selectedIndex
        : findFirstEnabledIndex(options);
    setActiveIndex(initialIndex);
    setMenuLayout(measureLayout());
    setIsOpen(true);
  }, [disabled, measureLayout, options, selectedIndex]);

  const closeMenu = useCallback((restoreFocus = false) => {
    setIsOpen(false);
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  const commitSelection = useCallback(
    (index: number) => {
      const opt = options[index];
      if (!opt || opt.disabled || disabled) return;
      if (opt.value !== value) {
        onChange(opt.value);
      }
      closeMenu(true);
    },
    [closeMenu, disabled, onChange, options, value],
  );

  // Position synchronously on open and close if parent disclosure collapses or trigger scrolls off-screen
  useLayoutEffect(() => {
    if (!isOpen) return;
    const isHiddenInClosedDetails = (el: HTMLElement) => {
      const details = el.closest('details:not([open])');
      return Boolean(details && !el.closest('summary'));
    };

    const update = () => {
      const triggerEl = triggerRef.current;
      if (!triggerEl) return;
      if (isHiddenInClosedDetails(triggerEl)) {
        setIsOpen(false);
        return;
      }
      const rect = triggerEl.getBoundingClientRect();
      const viewportH = window.visualViewport?.height ?? window.innerHeight;
      if ((rect.width === 0 && rect.height === 0) || rect.bottom < 0 || rect.top > viewportH) {
        setIsOpen(false);
        return;
      }
      setMenuLayout(measureLayout());
    };
    update();

    const handleScroll = (e: Event) => {
      if (listboxRef.current && e.target instanceof Node && listboxRef.current.contains(e.target)) {
        return;
      }
      update();
    };

    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined' && triggerRef.current) {
      ro = new ResizeObserver(update);
      ro.observe(triggerRef.current);
      const detailsEl = triggerRef.current.closest('details');
      if (detailsEl) ro.observe(detailsEl);
    }

    window.addEventListener('resize', update);
    window.addEventListener('scroll', handleScroll, true);
    document.addEventListener('toggle', update, true);
    window.visualViewport?.addEventListener('resize', update);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', handleScroll, true);
      document.removeEventListener('toggle', update, true);
      window.visualViewport?.removeEventListener('resize', update);
    };
  }, [isOpen, measureLayout]);

  // Dismiss on Escape / Android hardware Back before navigation guards run
  useEffect(() => {
    if (!isOpen) return;
    const handleWindowKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      closeMenu(e.code !== 'BrowserBack');
    };
    window.addEventListener('keydown', handleWindowKeyDown, true);
    return () => window.removeEventListener('keydown', handleWindowKeyDown, true);
  }, [isOpen, closeMenu]);

  // Dismiss on outside pointer or focus interaction
  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        !triggerRef.current?.contains(target) &&
        !listboxRef.current?.contains(target)
      ) {
        setIsOpen(false);
      }
    };
    const handleFocusIn = (e: FocusEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        !triggerRef.current?.contains(target) &&
        !listboxRef.current?.contains(target)
      ) {
        setIsOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('focusin', handleFocusIn);
    const clearMenuInteraction = () => {
      interactingWithMenuRef.current = false;
    };
    window.addEventListener('pointerup', clearMenuInteraction, true);
    window.addEventListener('pointercancel', clearMenuInteraction, true);
    return () => {
      interactingWithMenuRef.current = false;
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('focusin', handleFocusIn);
      window.removeEventListener('pointerup', clearMenuInteraction, true);
      window.removeEventListener('pointercancel', clearMenuInteraction, true);
    };
  }, [isOpen]);

  // Keep highlighted option visible when opening or navigating long lists
  useEffect(() => {
    if (!isOpen || activeIndex < 0) return;
    const optEl = optionRefs.current[activeIndex];
    optEl?.scrollIntoView?.({ block: 'nearest' });
  }, [isOpen, activeIndex]);

  useEffect(() => {
    return () => {
      if (typeaheadTimer.current !== null) {
        window.clearTimeout(typeaheadTimer.current);
      }
    };
  }, []);

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;

    if (!isOpen) {
      if (
        e.key === 'ArrowDown' ||
        e.key === 'ArrowUp' ||
        e.key === 'Enter' ||
        e.key === ' '
      ) {
        e.preventDefault();
        openMenu();
      }
      return;
    }

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setActiveIndex((prev) => {
          const base = prev >= 0 ? prev : selectedIndex;
          return findNextEnabledIndex(options, base < 0 ? -1 : base, 1);
        });
        return;

      case 'ArrowUp':
        e.preventDefault();
        if (e.altKey) {
          closeMenu(true);
          return;
        }
        setActiveIndex((prev) => {
          const base = prev >= 0 ? prev : selectedIndex;
          return findNextEnabledIndex(options, base < 0 ? options.length : base, -1);
        });
        return;

      case 'Home':
        e.preventDefault();
        setActiveIndex(findFirstEnabledIndex(options));
        return;

      case 'End':
        e.preventDefault();
        setActiveIndex(findLastEnabledIndex(options));
        return;

      case 'Enter':
      case ' ':
        e.preventDefault();
        if (activeIndex >= 0) {
          commitSelection(activeIndex);
        } else {
          closeMenu(true);
        }
        return;

      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        closeMenu(true);
        return;

      case 'Tab':
        setIsOpen(false);
        return;

      default:
        if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          if (typeaheadTimer.current !== null) {
            window.clearTimeout(typeaheadTimer.current);
          }
          const nextQuery = typeaheadBuffer.current === e.key
            ? e.key
            : typeaheadBuffer.current + e.key;
          typeaheadBuffer.current = nextQuery;
          typeaheadTimer.current = window.setTimeout(() => {
            typeaheadBuffer.current = '';
          }, 550);

          const matchIdx = findTypeaheadIndex(options, nextQuery, activeIndex);
          if (matchIdx >= 0) {
            setActiveIndex(matchIdx);
          } else if (nextQuery.length > 1) {
            const singleIdx = findTypeaheadIndex(options, e.key, activeIndex);
            if (singleIdx >= 0) {
              typeaheadBuffer.current = e.key;
              setActiveIndex(singleIdx);
            }
          }
        }
    }
  };

  const activeDescendantId =
    isOpen && activeIndex >= 0 ? `${listboxId}-opt-${activeIndex}` : undefined;

  const triggerClasses = [
    'select-field-trigger',
    variant === 'compact' ? 'compact' : '',
    isOpen ? 'open' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const menuPortal =
    isOpen && menuLayout && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={listboxRef}
            id={listboxId}
            role="listbox"
            tabIndex={-1}
            aria-label={ariaLabel}
            aria-labelledby={ariaLabelledBy}
            className={`select-field-menu ${menuLayout.placement === 'top' ? 'top' : 'bottom'}`}
            style={{
              left: `${menuLayout.left}px`,
              width: `${menuLayout.width}px`,
              maxHeight: `${menuLayout.maxHeight}px`,
              top: menuLayout.top !== undefined ? `${menuLayout.top}px` : undefined,
              bottom: menuLayout.bottom !== undefined ? `${menuLayout.bottom}px` : undefined,
            }}
            onPointerDownCapture={() => {
              interactingWithMenuRef.current = true;
            }}
            onMouseDown={(e) => {
              // Keep combobox focus intact across option pointer press
              e.preventDefault();
            }}
            onBlur={(e) => {
              if (!isOpen || interactingWithMenuRef.current) return;
              const next = e.relatedTarget as Node | null;
              if (!next || (!triggerRef.current?.contains(next) && !listboxRef.current?.contains(next))) {
                setIsOpen(false);
              }
            }}
          >
            {options.map((opt, index) => {
              const isSelected = opt.value === value;
              const isHighlighted = index === activeIndex;
              return (
                <button
                  key={String(opt.value)}
                  ref={(el) => {
                    optionRefs.current[index] = el;
                  }}
                  id={`${listboxId}-opt-${index}`}
                  type="button"
                  role="option"
                  tabIndex={-1}
                  aria-selected={isSelected}
                  aria-disabled={opt.disabled || undefined}
                  disabled={opt.disabled}
                  data-active={isHighlighted ? 'true' : undefined}
                  className={`select-field-option${isSelected ? ' selected' : ''}${
                    isHighlighted ? ' highlighted' : ''
                  }`}
                  onMouseEnter={() => {
                    if (!opt.disabled) setActiveIndex(index);
                  }}
                  onClick={() => commitSelection(index)}
                >
                  <span className="select-field-option-label">{opt.label}</span>
                  {isSelected && (
                    <span className="select-field-check" aria-hidden="true">
                      <Check size={15} strokeWidth={2.3} />
                    </span>
                  )}
                </button>
              );
            })}
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listboxId : undefined}
        aria-activedescendant={activeDescendantId}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        disabled={disabled}
        data-value={String(value)}
        className={triggerClasses}
        onClick={() => (isOpen ? closeMenu(false) : openMenu())}
        onKeyDown={handleKeyDown}
        onBlur={(e) => {
          if (!isOpen || interactingWithMenuRef.current) return;
          const next = e.relatedTarget as Node | null;
          if (!next || (!triggerRef.current?.contains(next) && !listboxRef.current?.contains(next))) {
            setIsOpen(false);
          }
        }}
      >
        {icon && (
          <span className="select-field-icon" aria-hidden="true">
            {icon}
          </span>
        )}
        <span className="select-field-value">
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <span className="select-field-chevron" aria-hidden="true">
          <ChevronDown size={16} />
        </span>
      </button>
      {menuPortal}
    </>
  );
}
