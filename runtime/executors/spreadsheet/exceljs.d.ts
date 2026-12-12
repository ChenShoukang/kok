// The local executor works with in-memory workbooks. These pinned entry points
// keep streaming archives and their optional cloud adapters out of the bundle.
declare module 'exceljs/lib/doc/workbook.js' {
  import { Workbook } from 'exceljs';
  export default Workbook;
}

declare module 'exceljs/lib/doc/enums.js' {
  export { FormulaType } from 'exceljs';
}
