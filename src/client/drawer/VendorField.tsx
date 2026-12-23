import { VENDOR_MAX } from "@shared/schemas/entry";
import { type KeyboardEvent, useEffect, useState } from "react";
import { Input } from "../components/ui/input";
import { useVendorSuggestions } from "../features/entries/api";

export function VendorField({
  id,
  describedBy,
  value,
  onChange,
}: {
  id: string;
  describedBy?: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState<number>();
  const { data: suggestions = [] } = useVendorSuggestions(value.trim(), open);
  const expanded = open && suggestions.length > 0;
  const active = expanded && highlighted !== undefined ? suggestions[highlighted] : undefined;
  const listId = `${id}-suggestions`;
  const activeId = active && highlighted !== undefined ? `${listId}-${highlighted}` : undefined;

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" });
  }, [activeId]);

  function close() {
    setOpen(false);
    setHighlighted(undefined);
  }

  function choose(name: string) {
    onChange(name);
    close();
  }

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      const step = event.key === "ArrowDown" ? 1 : -1;
      const last = suggestions.length - 1;
      if (last >= 0)
        setHighlighted(
          highlighted === undefined ? (step === 1 ? 0 : last) : (highlighted + step + last + 1) % (last + 1),
        );
    } else if (event.key === "Enter" && active) {
      event.preventDefault();
      event.stopPropagation();
      choose(active);
    } else if (event.key === "Escape" && expanded) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }

  return (
    <div className="relative">
      <Input
        id={id}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        aria-activedescendant={activeId}
        aria-describedby={describedBy}
        autoComplete="off"
        value={value}
        maxLength={VENDOR_MAX}
        placeholder="Optional"
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={close}
        onKeyDown={handleKey}
        onChange={(event) => {
          onChange(event.target.value);
          setHighlighted(undefined);
          setOpen(true);
        }}
      />
      {expanded && (
        <div
          id={listId}
          role="listbox"
          aria-label="Vendors"
          className="absolute inset-x-0 bottom-full z-20 mb-1 max-h-40 overflow-y-auto rounded-xl border bg-popover p-1 text-popover-foreground shadow-md"
        >
          {suggestions.map((name, index) => (
            // Keyboard selection stays on the combobox input, which manages aria-activedescendant.
            // biome-ignore lint/a11y/useKeyWithClickEvents: Keyboard users select with the combobox.
            <div
              key={name}
              id={`${listId}-${index}`}
              role="option"
              tabIndex={-1}
              aria-selected={highlighted === index}
              className="cursor-pointer rounded-lg px-3 py-2 text-sm hover:bg-accent aria-selected:bg-accent"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(name)}
            >
              {name}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
