"use client";

import { useState } from "react";
import { Select } from "@/components/ui/input";
import { internalScreenNote } from "@/lib/notifications/internalScreens";

/**
 * Screen picker for "Message this user": shows the D87 note when the chosen
 * screen only opens in app versions released after the allowlist grew.
 */
export function ScreenLinkSelect({
  name,
  options,
}: {
  name: string;
  options: readonly { value: string; label: string }[];
}) {
  const [value, setValue] = useState("");
  const note = internalScreenNote(value);
  return (
    <div className="space-y-1.5">
      <Select name={name} value={value} onChange={(event) => setValue(event.target.value)}>
        {options.map((option) => (
          <option key={option.value || "none"} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
      {note ? (
        <p className="text-xs text-warning" role="status">
          {note}
        </p>
      ) : null}
    </div>
  );
}
