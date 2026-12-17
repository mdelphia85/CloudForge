export const customerTransferColumns = [
  "code", "company_name", "legal_name", "trading_name", "classification",
  "industry", "website", "status", "notes",
] as const;
export const customerImportMaximumBytes = 24 * 1024;
export const customerImportMaximumRows = 50;

export function parseCustomerCsv(text: string): Record<string, string>[] {
  const input = text.replace(/^\uFEFF/, "");
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(input)) {
    throw new Error("The customer file contains unsupported control characters.");
  }
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let field: "plain" | "quoted" | "closed" = "plain";

  for (let index = 0; index < input.length; index++) {
    const character = input[index];
    if (field === "quoted") {
      if (character !== '"') value += character;
      else if (input[index + 1] === '"') {
        value += '"';
        index++;
      } else field = "closed";
      continue;
    }
    if (character === "," || character === "\r" || character === "\n") {
      row.push(value);
      value = "";
      field = "plain";
      if (character === ",") continue;
      if (character === "\r" && input[index + 1] === "\n") index++;
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
      continue;
    }
    if (field === "closed" || (character === '"' && value !== "")) {
      throw new Error("Use double quotes around an entire field and double any quote inside it.");
    }
    if (character === '"') field = "quoted";
    else value += character;
  }
  if (field === "quoted") throw new Error("The customer file has an unclosed quoted field.");
  if (row.length || value || field === "closed") rows.push([...row, value]);

  const [headers, ...records] = rows;
  if (!headers?.includes("code") || !headers.includes("company_name")) {
    throw new Error("The header row must include code and company_name.");
  }
  const allowed = new Set<string>(customerTransferColumns);
  if (headers.some(header => !allowed.has(header)) || new Set(headers).size !== headers.length) {
    throw new Error("Use the supported column names once each.");
  }
  if (!records.length || records.length > customerImportMaximumRows) {
    throw new Error(`Provide between 1 and ${customerImportMaximumRows} customer records.`);
  }
  return records.map((cells, index) => {
    if (cells.length !== headers.length) throw new Error(`Record ${index + 1} has the wrong number of fields.`);
    return Object.fromEntries(headers.map((header, column) => [header, cells[column]]));
  });
}

export function formatCustomerCsv(rows: Record<typeof customerTransferColumns[number], string>[]): string {
  const records = rows.map(row => customerTransferColumns.map(column => {
    const value = row[column];
    // Prevent spreadsheet applications from evaluating customer-supplied text as a formula.
    const printable = /^[\s\uFEFF]*[=+\-@]/.test(value) || /^[\t\r\n]/.test(value) ? "'" + value : value;
    return '"' + printable.replaceAll('"', '""') + '"';
  }).join(","));
  return [customerTransferColumns.join(","), ...records].join("\r\n") + "\r\n";
}
