import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormPanel } from "@/components/ui/field";
import { InputGroup, InputLeadingIcon, InputWithLeading } from "@/components/ui/input";

type SearchFormProps = {
  /** Form GET action (the page path). */
  action: string;
  name?: string;
  defaultValue?: string;
  placeholder?: string;
  buttonLabel?: string;
  /** Wrap in a bordered panel (default true). */
  bordered?: boolean;
  /** Other active filters to keep when searching (`page` is intentionally dropped). */
  hidden?: Record<string, string | undefined>;
};

/** Shared GET search form — Catalyst-style bordered search input. */
export function SearchForm({
  action,
  name = "q",
  defaultValue,
  placeholder,
  buttonLabel = "Search",
  bordered = true,
  hidden,
}: SearchFormProps) {
  const form = (
    <form className="flex flex-col gap-3 sm:flex-row sm:items-stretch" action={action} method="get">
      <HiddenParams values={hidden} omit={name} />
      <InputGroup className="flex-1">
        <InputLeadingIcon>
          <Search className="h-4 w-4" />
        </InputLeadingIcon>
        <InputWithLeading
          name={name}
          defaultValue={defaultValue}
          placeholder={placeholder}
          aria-label={placeholder ?? "Search"}
        />
      </InputGroup>
      <Button type="submit" className="sm:w-auto">
        {buttonLabel}
      </Button>
    </form>
  );

  if (!bordered) return form;
  return <FormPanel className="p-4 sm:p-5">{form}</FormPanel>;
}

/** `<input type="hidden">` per non-empty value — keeps other filters on a GET submit. */
export function HiddenParams({
  values,
  omit,
}: {
  values?: Record<string, string | undefined>;
  /** Key rendered by the form itself (would otherwise be submitted twice). */
  omit?: string | readonly string[];
}) {
  if (!values) return null;
  const skip = new Set(["page", ...(typeof omit === "string" ? [omit] : (omit ?? []))]);
  return (
    <>
      {Object.entries(values).map(([key, value]) =>
        value && !skip.has(key) ? <input key={key} type="hidden" name={key} value={value} /> : null,
      )}
    </>
  );
}
