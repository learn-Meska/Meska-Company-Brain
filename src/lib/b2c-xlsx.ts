import "server-only";
import ExcelJS from "exceljs";
import { B2C_COHORT_COLUMNS, B2C_COHORT_SHEET, type Cell } from "./b2c";

// The B2C template's rows (A..J) from the "B2C Sessions" sheet, or the first sheet. Null when not a readable .xlsx.
export async function readB2CCohortWorkbook(data: ArrayBuffer): Promise<Cell[][] | null> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(data);
  } catch {
    return null;
  }
  const ws = wb.getWorksheet(B2C_COHORT_SHEET) ?? wb.worksheets[0];
  if (!ws) return null;
  const out: Cell[][] = [];
  ws.eachRow({ includeEmpty: true }, (row, n) => {
    out[n - 1] = (row.values as Cell[]).slice(1, B2C_COHORT_COLUMNS.length + 1);
  });
  return Array.from(out, (r) => r ?? []);
}

// The empty B2C template: the Create a cohort form's columns, with Online/Offline and trainer name dropdowns.
export async function b2cCohortTemplate(trainerNames: string[]): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(B2C_COHORT_SHEET, { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = [
    { key: "course", width: 26 },
    { key: "cohort", width: 12 },
    { key: "session", width: 24 },
    { key: "date", width: 16, style: { numFmt: "ddd d mmm yyyy" } },
    { key: "start", width: 10, style: { numFmt: "h:mm AM/PM" } },
    { key: "end", width: 10, style: { numFmt: "h:mm AM/PM" } },
    { key: "format", width: 10 },
    { key: "link", width: 34 },
    { key: "location", width: 26 },
    { key: "trainer", width: 22 },
  ];
  const head = ws.addRow([...B2C_COHORT_COLUMNS]);
  head.font = { bold: true, color: { argb: "FFFFFFFF" } };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0B1F4B" } };
  // trainer names live on a hidden sheet so the dropdown isn't limited by Excel's 255-character list
  const names = wb.addWorksheet("Trainers", { state: "hidden" });
  trainerNames.forEach((n, i) => (names.getCell(`A${i + 1}`).value = n));
  for (let r = 2; r <= 200; r++) {
    ws.getCell(`G${r}`).dataValidation = { type: "list", allowBlank: true, formulae: ['"Online,Offline"'] };
    if (trainerNames.length) ws.getCell(`J${r}`).dataValidation = { type: "list", allowBlank: true, formulae: [`Trainers!$A$1:$A$${trainerNames.length}`] };
  }
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}
