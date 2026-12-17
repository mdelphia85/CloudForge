import { describe, expect, it } from "vitest";
import { formatCustomerCsv, parseCustomerCsv } from "../src/lib/customer-transfer";

describe("customer directory CSV", () => {
  it("reads a UTF-8 BOM, reordered headers, quoted fields and multiline values", () => {
    expect(parseCustomerCsv('\uFEFFcompany_name,code,notes\r\n"Fixture, Inc.",A-1,"A ""quoted"" line\r\nand a follow-up"\r\n'))
      .toEqual([{ code: "A-1", company_name: "Fixture, Inc.", notes: 'A "quoted" line\r\nand a follow-up' }]);
  });

  it.each([
    ["code,company_name,code\nA-1,Fixture,A-1", "column names once"],
    ["code,company_name,organization_id\nA-1,Fixture,foreign", "column names once"],
    ["code,company_name\nA-1", "wrong number of fields"],
    ['code,company_name\nA-1,"Fixture', "unclosed quoted field"],
    ['code,company_name\nA-1,"Fixture"tail', "around an entire field"],
    ["code,company_name\n" + "A-1,Fixture\n".repeat(51), "between 1 and 50"],
  ])("rejects an invalid file shape", (csv, message) => {
    expect(() => parseCustomerCsv(csv)).toThrow(message);
  });

  it("quotes comma and newline characters and neutralizes spreadsheet formulas", () => {
    const [row] = parseCustomerCsv(formatCustomerCsv([{
      code: "A-1", company_name: "  =FORMULA()", legal_name: "Fixture, Inc.", trading_name: "",
      classification: "", industry: "", website: "", status: "active", notes: 'First line\n"Second line"',
    }]));
    expect(row).toMatchObject({
      company_name: "'  =FORMULA()", legal_name: "Fixture, Inc.", notes: 'First line\n"Second line"',
    });
  });
});
