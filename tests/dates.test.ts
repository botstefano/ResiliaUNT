import { describe, expect, it } from "vitest";
import { formatSqlDateOnly, formatSqlDateTimePeru } from "@/lib/dates";

describe("SQL date formatting", () => {
  it("preserves the calendar date of a SQL DATE serialized at UTC midnight", () => {
    const formatted = formatSqlDateOnly("2026-12-02T00:00:00.000Z");
    expect(formatted).toMatch(/2.*dic.*2026/i);
  });

  it("displays UTC DATETIME2 values in the Peru time zone", () => {
    const formatted = formatSqlDateTimePeru("2026-12-02T14:00:00.000Z");
    expect(formatted).toContain("09:00");
    expect(formatted).not.toContain("04:00");
  });

  it("handles missing or malformed values safely", () => {
    expect(formatSqlDateOnly(null)).toBe("—");
    expect(formatSqlDateTimePeru(undefined)).toBe("—");
    expect(formatSqlDateTimePeru("fecha-invalida")).toBe("fecha-invalida");
  });
});
