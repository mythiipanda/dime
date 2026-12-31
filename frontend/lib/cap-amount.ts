/** Salary and exception inputs are in millions. Scenario amounts use whole US dollars. */
export function dollarsFromMillions(input: string): number | null {
  const value = input.trim().match(/^\$?(\d+(?:\.\d{0,6})?|\.\d{1,6})\s*[mM]?$/)?.[1];
  if (!value) return null;
  const [whole, fraction = ""] = value.split(".");
  const dollars = Number(whole + fraction.padEnd(6, "0"));
  return Number.isSafeInteger(dollars) && dollars > 0 ? dollars : null;
}
