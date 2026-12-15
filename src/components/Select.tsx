import {
  Children,
  isValidElement,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

type OptionProps = {
  value?: string | number;
  disabled?: boolean;
  children?: ReactNode;
};

type SelectChangeEvent = { target: { value: string } };

type SelectProps = {
  children: ReactNode;
  className?: string;
  menuClassName?: string;
  style?: CSSProperties;
  value?: string | number;
  defaultValue?: string | number;
  disabled?: boolean;
  id?: string;
  onChange?: (event: SelectChangeEvent) => void;
  "aria-label"?: string;
  "aria-labelledby"?: string;
};

export function Select({
  children,
  className = "",
  menuClassName = "",
  style,
  value,
  defaultValue,
  disabled = false,
  id,
  onChange,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
}: SelectProps) {
  const generatedId = useId();
  const selectId = id ?? `select-${generatedId}`;
  const listboxId = `${selectId}-listbox`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listboxRef = useRef<HTMLDivElement>(null);
  const typeaheadRef = useRef("");
  const typeaheadTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const isControlled = value !== undefined;
  const [uncontrolledValue, setUncontrolledValue] = useState(String(defaultValue ?? ""));
  const selectedValue = String(isControlled ? value : uncontrolledValue);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [position, setPosition] = useState<CSSProperties>({ visibility: "hidden" });

  const options = useMemo(() => Children.toArray(children).flatMap((child, index) => {
    if (!isValidElement<OptionProps>(child) || child.type !== "option") return [];
    return [{
      key: child.key ?? `${index}`,
      value: String(child.props.value ?? child.props.children ?? ""),
      label: child.props.children,
      disabled: Boolean(child.props.disabled),
    }];
  }), [children]);

  const selectedOption = options.find((option) => option.value === selectedValue);

  const findEnabledIndex = (start: number, direction: 1 | -1) => {
    if (!options.length) return -1;
    for (let offset = 0; offset < options.length; offset += 1) {
      const index = (start + direction * offset + options.length * 2) % options.length;
      if (!options[index].disabled) return index;
    }
    return -1;
  };

  const openListbox = (direction: 1 | -1 = 1) => {
    const selectedIndex = options.findIndex((option) => option.value === selectedValue && !option.disabled);
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : findEnabledIndex(direction === 1 ? 0 : options.length - 1, direction));
    setOpen(true);
  };

  const chooseOption = (option: (typeof options)[number]) => {
    if (option.disabled) return;
    if (!isControlled) setUncontrolledValue(option.value);
    onChange?.({ target: { value: option.value } });
    setOpen(false);
    triggerRef.current?.focus();
  };

  const onTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      if (!open) {
        openListbox(direction);
      } else {
        setActiveIndex((current) => findEnabledIndex(current + direction, direction));
      }
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      const index = event.key === "Home"
        ? findEnabledIndex(0, 1)
        : findEnabledIndex(options.length - 1, -1);
      setActiveIndex(index);
      setOpen(true);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (!open) openListbox();
      else if (options[activeIndex]) chooseOption(options[activeIndex]);
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      setOpen(false);
    } else if (event.key.length === 1 && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      const query = `${typeaheadRef.current}${event.key}`.toLocaleLowerCase();
      typeaheadRef.current = query;
      if (typeaheadTimerRef.current) clearTimeout(typeaheadTimerRef.current);
      typeaheadTimerRef.current = setTimeout(() => { typeaheadRef.current = ""; }, 700);
      const currentIndex = options.findIndex((option) => option.value === selectedValue);
      const match = options.findIndex((option, index) => {
        if (option.disabled) return false;
        const label = typeof option.label === "string" || typeof option.label === "number" ? String(option.label) : "";
        return index > currentIndex && label.toLocaleLowerCase().startsWith(query);
      });
      const wrappedMatch = match >= 0 ? match : options.findIndex((option) => {
        const label = typeof option.label === "string" || typeof option.label === "number" ? String(option.label) : "";
        return !option.disabled && label.toLocaleLowerCase().startsWith(query);
      });
      if (wrappedMatch >= 0) {
        if (open) setActiveIndex(wrappedMatch);
        else chooseOption(options[wrappedMatch]);
      }
    }
  };

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (!triggerRef.current?.contains(target) && !listboxRef.current?.contains(target)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const trigger = triggerRef.current;
      const listbox = listboxRef.current;
      if (!trigger || !listbox) return;
      const rect = trigger.getBoundingClientRect();
      const menuHeight = listbox.getBoundingClientRect().height;
      const spaceBelow = window.innerHeight - rect.bottom;
      const openAbove = spaceBelow < menuHeight + 8 && rect.top > spaceBelow;
      const width = Math.min(rect.width, window.innerWidth - 16);
      setPosition({
        position: "fixed",
        left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
        top: openAbove
          ? Math.max(8, rect.top - menuHeight - 6)
          : Math.min(rect.bottom + 6, window.innerHeight - menuHeight - 8),
        width,
        zIndex: 160,
      });
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, options.length]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    document.getElementById(`${listboxId}-option-${activeIndex}`)?.scrollIntoView?.({ block: "nearest" });
  }, [activeIndex, listboxId, open]);

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className={`select app-select-trigger ${className}`.trim()}
        style={style}
        value={selectedValue}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={open && activeIndex >= 0 ? `${listboxId}-option-${activeIndex}` : undefined}
        onClick={() => open ? setOpen(false) : openListbox()}
        onKeyDown={onTriggerKeyDown}
      >
        <span className="app-select-value">{selectedOption?.label ?? "\u00a0"}</span>
        <span className="app-select-chevron" aria-hidden="true" />
      </button>
      {open && createPortal(
        <div
          ref={listboxRef}
          id={listboxId}
          role="listbox"
          className={`app-select-listbox ${menuClassName}`.trim()}
          style={position}
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
        >
          {options.map((option, index) => (
            <button
              key={option.key}
              id={`${listboxId}-option-${index}`}
              type="button"
              role="option"
              className={`app-select-option${activeIndex === index ? " is-active" : ""}`}
              aria-selected={option.value === selectedValue}
              disabled={option.disabled}
              onMouseMove={() => !option.disabled && setActiveIndex(index)}
              onClick={() => chooseOption(option)}
            >
              <span>{option.label}</span>
              {option.value === selectedValue && <span className="app-select-check" aria-hidden="true">✓</span>}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}
