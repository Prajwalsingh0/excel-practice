// Seeds topics, datasets, questions (with real validation configs) and tests.
// Runs automatically on first server start when the users table is empty.

const path = require('path');
const { db, DATA_DIR } = require('../server/db');
const { generateAll, colLetter } = require('./data');

// ---------- aggregate helpers over row arrays ----------
const num = (rows, i) => rows.map(r => +r[i] || 0);
const sumI = (rows, i) => num(rows, i).reduce((a, b) => a + b, 0);
const avgI = (rows, i) => { const n = num(rows, i); return n.reduce((a, b) => a + b, 0) / n.length; };
const maxI = (rows, i) => Math.max(...num(rows, i));
const minI = (rows, i) => Math.min(...num(rows, i));
const countIf = (rows, fn) => rows.filter(fn).length;
const sumIf = (rows, i, fn) => rows.filter(fn).reduce((a, r) => a + (+r[i] || 0), 0);
const findRow = (rows, i, v) => rows.find(r => r[i] === v);
const round2 = n => Math.round(n * 100) / 100;

// ---------- run ----------
async function seed() {
  const existing = db.prepare('SELECT COUNT(*) c FROM questions').get().c;
  if (existing > 0) { console.log('[seed] Questions already exist, skipping content seed.'); return; }

  // Topics (parent categories)
  const topicNames = ['Excel Basics','Formatting','Basic Formulas','Logical Functions','Conditional Functions','Text Functions','Date & Time','Lookup','Data Management','Charts','Pivot Tables'];
  const topicId = {};
  for (const n of topicNames) {
    const info = db.prepare('INSERT INTO topics (name, parent_id) VALUES (?,NULL)').run(n);
    topicId[n] = info.lastInsertRowid;
  }

  // Datasets
  console.log('[seed] Generating datasets...');
  const datasets = await generateAll(path.join(DATA_DIR, 'datasets'));
  const DS = Object.fromEntries(datasets.map(d => [d.key, d]));

  const questions = [];
  const q = spec => questions.push(spec);

  const insertQ = s => {
    const info = db.prepare(`INSERT INTO questions
      (title, instructions, question_type, topic_id, subtopic, difficulty, dataset_id, marks, time_limit_min, hints, explanation, validation_config)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      s.title, s.instructions, s.type || 'mixed', topicId[s.topic], s.subtopic || null,
      s.difficulty || 'beginner', s.dataset ? DS[s.dataset].id : null, s.marks ?? 10,
      s.timeLimit || null, s.hints || null, s.explanation || null, JSON.stringify(s.validation || {}));
    return info.lastInsertRowid;
  };

  // =========================================================
  // SALES dataset questions
  // cols: 0 Date,1 OrderID,2 Customer,3 Product,4 Category,5 Region,6 Salesperson,7 Qty,8 UnitPrice,9 Discount,10 Total,11 Payment
  // =========================================================
  const sales = DS.sales;
  const S = 'Sales';

  q({
    title: 'Total Sales Summary', type: 'formula', topic: 'Basic Formulas', subtopic: 'SUM', difficulty: 'beginner', dataset: 'sales', marks: 5,
    instructions: `The workbook contains 400 sales transactions in sheet "${S}" (data in A2:L401, Total Sales in column K).\n\n1. Create a new worksheet named "Results".\n2. In cell B2 of "Results", use a SUM formula to calculate the grand total of all sales (column K of "${S}").`,
    hints: 'Use =SUM(Sales!K2:K401)', explanation: 'SUM aggregates the entire Total Sales column.',
    validation: { sheets: { required: ['Results'] }, cells: [{ sheet: 'Results', cell: 'B2', value: round2(sumI(sales.rows, 10)), tolerance: 0.01 }], formulas: [{ sheet: 'Results', cell: 'B2', formula: '.*', match: 'regex' }] },
  });

  q({
    title: 'Average Order Value', type: 'formula', topic: 'Basic Formulas', subtopic: 'AVERAGE', difficulty: 'beginner', dataset: 'sales', marks: 5,
    instructions: `In sheet "${S}", column K (K2:K401) holds Total Sales for 400 orders.\n\nCreate a worksheet "Results" and in cell B3 compute the AVERAGE order value using a formula.`,
    hints: '=AVERAGE(Sales!K2:K401)', explanation: 'AVERAGE gives mean order value.',
    validation: { sheets: { required: ['Results'] }, cells: [{ sheet: 'Results', cell: 'B3', value: round2(avgI(sales.rows, 10)), tolerance: 0.01 }], formulas: [{ sheet: 'Results', cell: 'B3', formula: '.*', match: 'regex' }] },
  });

  q({
    title: 'Highest Single Sale', type: 'formula', topic: 'Basic Formulas', subtopic: 'MAX', difficulty: 'beginner', dataset: 'sales', marks: 5,
    instructions: `In sheet "${S}", column K holds Total Sales.\n\nCreate worksheet "Results"; in cell B4 use MAX to find the highest single sale amount.`,
    hints: '=MAX(Sales!K2:K401)', explanation: 'MAX finds the largest transaction.',
    validation: { sheets: { required: ['Results'] }, cells: [{ sheet: 'Results', cell: 'B4', value: round2(maxI(sales.rows, 10)), tolerance: 0.01 }], formulas: [{ sheet: 'Results', cell: 'B4', formula: '.*', match: 'regex' }] },
  });

  q({
    title: 'Count Orders by Region', type: 'formula', topic: 'Conditional Functions', subtopic: 'COUNTIF', difficulty: 'beginner', dataset: 'sales', marks: 5,
    instructions: `Sheet "${S}" lists orders; Region is column F (F2:F401).\n\nCreate worksheet "Results"; in cell B5 count how many orders were from the "West" region using COUNTIF.`,
    hints: '=COUNTIF(Sales!F2:F401,"West")', explanation: 'COUNTIF counts cells matching a criterion.',
    validation: { sheets: { required: ['Results'] }, cells: [{ sheet: 'Results', cell: 'B5', value: countIf(sales.rows, r => r[5] === 'West') }], formulas: [{ sheet: 'Results', cell: 'B5', formula: 'COUNTIF', match: 'contains' }] },
  });

  q({
    title: 'Electronics Sales Total', type: 'formula', topic: 'Conditional Functions', subtopic: 'SUMIF', difficulty: 'intermediate', dataset: 'sales', marks: 8,
    instructions: `Sheet "${S}": Category is column E, Total Sales is column K.\n\nCreate worksheet "Results"; in cell B6 use SUMIF to total sales where Category = "Electronics".`,
    hints: '=SUMIF(Sales!E2:E401,"Electronics",Sales!K2:K401)', explanation: 'SUMIF sums values where a criteria range matches.',
    validation: { sheets: { required: ['Results'] }, cells: [{ sheet: 'Results', cell: 'B6', value: round2(sumIf(sales.rows, 10, r => r[4] === 'Electronics')), tolerance: 0.01 }], formulas: [{ sheet: 'Results', cell: 'B6', formula: 'SUMIF', match: 'contains' }] },
  });

  q({
    title: 'GST Column', type: 'formula', topic: 'Basic Formulas', subtopic: 'Arithmetic', difficulty: 'beginner', dataset: 'sales', marks: 8,
    instructions: `Sheet "${S}": column K = Total Sales (rows 2-401).\n\n1. Add a new column M with header "GST 18%" in M1.\n2. In M2 enter a formula calculating 18% GST on the total (=K2*1.18) and fill down to M401.`,
    hints: 'Header in M1, formula in M2, use fill handle (double-click) to copy down.', explanation: 'Relative references let one formula fill the whole column.',
    validation: {
      cells: [{ sheet: S, cell: 'M1', value: 'GST 18%' }],
      formulas: [{ sheet: S, cell: 'M2', formula: 'K2\\s*\\*\\s*(1\\.18|118%)', match: 'regex' }, { sheet: S, cell: 'M401', formula: 'K401\\s*\\*', match: 'regex' }],
      formulaResults: [{ sheet: S, cell: 'M2', value: round2(sales.rows[0][10] * 1.18), tolerance: 0.02 }, { sheet: S, cell: 'M401', value: round2(sales.rows[399][10] * 1.18), tolerance: 0.02 }],
    },
  });

  q({
    title: 'High Value Order Flag', type: 'formula', topic: 'Logical Functions', subtopic: 'IF', difficulty: 'intermediate', dataset: 'sales', marks: 10,
    instructions: `Sheet "${S}": column K = Total Sales.\n\n1. Add column N with header "Order Size" in N1.\n2. In N2 use an IF formula: if Total Sales (K2) is greater than 50000 return "High", otherwise "Low". Fill down to N401.`,
    hints: '=IF(K2>50000,"High","Low")', explanation: 'IF returns different values based on a condition.',
    validation: {
      cells: [{ sheet: S, cell: 'N1', value: 'Order Size' }],
      formulas: [{ sheet: S, cell: 'N2', formula: 'IF\\s*\\(.*K2.*50000', match: 'regex' }],
      formulaResults: [{ sheet: S, cell: 'N2', value: sales.rows[0][10] > 50000 ? 'High' : 'Low' }],
    },
  });

  q({
    title: 'Sales by Region Pivot', type: 'pivot', topic: 'Pivot Tables', subtopic: 'Creating Pivot Tables', difficulty: 'intermediate', dataset: 'sales', marks: 15,
    instructions: `Sheet "${S}" contains 400 sales rows (headers row 1).\n\nCreate a Pivot Table (Insert > PivotTable) using the data in "${S}"!A1:L401.\n- Rows: Region\n- Values: Sum of Total Sales\nPlace the Pivot Table on a new worksheet named "Pivot".`,
    hints: 'Select all data → Insert → PivotTable → new worksheet → drag Region to Rows, Total Sales to Values.', explanation: 'PivotTables summarize data by row/column fields.',
    validation: {
      sheets: { required: ['Pivot'] },
      pivots: [{ rows: ['Region'], values: [{ field: 'Total Sales', agg: 'sum' }] }],
    },
  });

  q({
    title: 'Highlight Low Sales', type: 'mixed', topic: 'Formatting', subtopic: 'Conditional Formatting', difficulty: 'intermediate', dataset: 'sales', marks: 8,
    instructions: `Sheet "${S}": Total Sales is column K (K2:K401).\n\nApply Conditional Formatting to K2:K401 so that cells with value less than 50000 are highlighted (e.g., red fill). Use "Highlight Cells Rules > Less Than".`,
    hints: 'Select K2:K401 → Home → Conditional Formatting → Highlight Cells Rules → Less Than → 50000.', explanation: 'Conditional formatting changes appearance based on cell values.',
    validation: { conditionalFormatting: [{ sheet: S, range: 'K2:K401' }] },
  });

  q({
    title: 'Sales Trend Chart', type: 'chart', topic: 'Charts', subtopic: 'Column Chart', difficulty: 'intermediate', dataset: 'sales', marks: 10,
    instructions: `Sheet "${S}": column K = Total Sales for rows 2-401.\n\nCreate a COLUMN chart on the "${S}" sheet plotting Total Sales (K2:K101) to visualize the sales trend. Title it "Sales Trend".`,
    hints: 'Select K1:K101 → Insert → Column Chart.', explanation: 'Charts visualize data ranges directly.',
    validation: { charts: [{ type: 'column', sourceRange: `${S}!$K$1:$K$101` }] },
  });

  q({
    title: 'Lookup Customer by Order ID', type: 'lookup', topic: 'Lookup', subtopic: 'VLOOKUP', difficulty: 'intermediate', dataset: 'sales', marks: 8,
    instructions: `Sheet "${S}": column B = Order ID, column C = Customer (rows 2-401).\n\nCreate worksheet "Results". In cell B7 use a lookup formula (VLOOKUP, XLOOKUP or INDEX+MATCH) to find the Customer for Order ID "SO-1200".`,
    hints: '=VLOOKUP("SO-1200",Sales!B2:C401,2,FALSE)', explanation: 'Lookup functions find values in a table by key.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B7', value: findRow(sales.rows, 1, 'SO-1200')[2] }],
      formulas: [{ sheet: 'Results', cell: 'B7', formula: 'VLOOKUP|XLOOKUP|INDEX|MATCH', match: 'regex' }],
    },
  });

  q({
    title: 'Extract Order Year', type: 'formula', topic: 'Text Functions', subtopic: 'Text extraction', difficulty: 'intermediate', dataset: 'sales', marks: 8,
    instructions: `Sheet "${S}": column A (A2:A401) contains dates like 2024-03-15.\n\n1. Add column M with header "Year" in M1.\n2. In M2 enter a formula extracting the year (e.g., using YEAR or text functions) and fill down to M401.`,
    hints: '=YEAR(A2)', explanation: 'YEAR extracts the year from a date.',
    validation: {
      cells: [{ sheet: S, cell: 'M1', value: 'Year' }],
      formulas: [{ sheet: S, cell: 'M2', formula: 'YEAR|LEFT|MID', match: 'regex' }],
      formulaResults: [{ sheet: S, cell: 'M2', value: 2024 }],
    },
  });

  // =========================================================
  // EMPLOYEES dataset questions
  // cols: 0 ID,1 Name,2 Dept,3 Desig,4 DOJ,5 Basic,6 HRA,7 PF,8 Gross,9 TDS,10 City,11 Exp
  // =========================================================
  const emp = DS.employees;
  const E = 'Employees';

  q({
    title: 'Engineering Headcount', type: 'formula', topic: 'Conditional Functions', subtopic: 'COUNTIF', difficulty: 'beginner', dataset: 'employees', marks: 5,
    instructions: `Sheet "${E}": Department is column C (C2:C121).\n\nCreate worksheet "Results"; in B2 use COUNTIF to count employees in the "Engineering" department.`,
    hints: '=COUNTIF(Employees!C2:C121,"Engineering")', explanation: 'COUNTIF counts matching cells.',
    validation: { sheets: { required: ['Results'] }, cells: [{ sheet: 'Results', cell: 'B2', value: countIf(emp.rows, r => r[2] === 'Engineering') }], formulas: [{ sheet: 'Results', cell: 'B2', formula: 'COUNTIF', match: 'contains' }] },
  });

  q({
    title: 'Average Gross Salary', type: 'formula', topic: 'Basic Formulas', subtopic: 'AVERAGE', difficulty: 'beginner', dataset: 'employees', marks: 5,
    instructions: `Sheet "${E}": Gross Salary is column I (I2:I121).\n\nCreate worksheet "Results"; in B3 compute the average gross salary.`,
    hints: '=AVERAGE(Employees!I2:I121)', explanation: 'AVERAGE over the Gross column.',
    validation: { sheets: { required: ['Results'] }, cells: [{ sheet: 'Results', cell: 'B3', value: round2(avgI(emp.rows, 8)), tolerance: 0.01 }], formulas: [{ sheet: 'Results', cell: 'B3', formula: '.*', match: 'regex' }] },
  });

  q({
    title: 'Highest Paid Employee', type: 'lookup', topic: 'Lookup', subtopic: 'INDEX+MATCH', difficulty: 'advanced', dataset: 'employees', marks: 10,
    instructions: `Sheet "${E}": Name is column B, Gross Salary is column I (rows 2-121).\n\nCreate worksheet "Results"; in B4 find the NAME of the highest-paid employee using a lookup (e.g., INDEX+MATCH with MAX).`,
    hints: '=INDEX(Employees!B2:B121,MATCH(MAX(Employees!I2:I121),Employees!I2:I121,0))', explanation: 'INDEX+MATCH finds the row of the maximum value.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B4', value: emp.rows.reduce((a, r) => (+r[8] > +a[8] ? r : a))[1] }],
      formulas: [{ sheet: 'Results', cell: 'B4', formula: 'INDEX|VLOOKUP|XLOOKUP', match: 'regex' }],
    },
  });

  q({
    title: 'Net Pay Column', type: 'formula', topic: 'Basic Formulas', subtopic: 'Arithmetic', difficulty: 'beginner', dataset: 'employees', marks: 8,
    instructions: `Sheet "${E}": Gross=I, PF=H, TDS=J (rows 2-121).\n\n1. Add column M with header "Net Pay" in M1.\n2. In M2 compute Net Pay = Gross − PF − TDS and fill down to M121.`,
    hints: '=I2-H2-J2', explanation: 'Net pay deducts PF and TDS from gross.',
    validation: {
      cells: [{ sheet: E, cell: 'M1', value: 'Net Pay' }],
      formulas: [{ sheet: E, cell: 'M2', formula: 'I2.*H2.*J2', match: 'regex' }],
      formulaResults: [{ sheet: E, cell: 'M2', value: round2(emp.rows[0][8] - emp.rows[0][7] - emp.rows[0][9]), tolerance: 0.02 }],
    },
  });

  q({
    title: 'Department Salary Pivot', type: 'pivot', topic: 'Pivot Tables', subtopic: 'Value Field Settings', difficulty: 'intermediate', dataset: 'employees', marks: 15,
    instructions: `Sheet "${E}" has employee data (headers row 1, 120 rows).\n\nCreate a Pivot Table on a new sheet "Pivot":\n- Rows: Department\n- Values: Average of Gross\n- Also add Count of Employee ID as a second value if possible.`,
    hints: 'Rows=Department, Values=Average of Gross (change summarization via Value Field Settings).', explanation: 'PivotTables support multiple aggregations.',
    validation: {
      sheets: { required: ['Pivot'] },
      pivots: [{ rows: ['Department'], values: [{ field: 'Gross', agg: 'average' }] }],
    },
  });

  q({
    title: 'Salary Band Formatting', type: 'mixed', topic: 'Formatting', subtopic: 'Number formatting', difficulty: 'beginner', dataset: 'employees', marks: 8,
    instructions: `Sheet "${E}": Basic=F, HRA=G, Gross=I (rows 2-121).\n\nApply appropriate number formatting:\n1. Format F2:I121 as Currency (₹ or $ with thousand separators).\n2. Make row 1 (headers) bold with a fill color.`,
    hints: 'Select range → Ctrl+1 → Number → Currency. Headers: bold + fill.', explanation: 'Number formats and styles improve readability.',
    validation: {
      formatting: [
        { sheet: E, range: 'F2:I121', numFmt: '#,##0', numFmtMatch: 'regex' },
        { sheet: E, range: 'A1:L1', bold: true },
      ],
    },
  });

  // =========================================================
  // INVENTORY dataset questions
  // cols: 0 SKU,1 Product,2 Cat,3 Supplier,4 Stock,5 Reorder,6 UnitCost,7 WH,8 Restock
  // =========================================================
  const inv = DS.inventory;
  const I = 'Inventory';

  q({
    title: 'Reorder Flag Column', type: 'formula', topic: 'Logical Functions', subtopic: 'IF', difficulty: 'intermediate', dataset: 'inventory', marks: 10,
    instructions: `Sheet "${I}": Stock=E, Reorder Level=F (rows 2-151).\n\n1. Add column J with header "Reorder?" in J1.\n2. In J2 use IF to return "YES" if Stock (E2) is below Reorder Level (F2), else "NO". Fill down to J151.\n3. In worksheet "Results" cell B2, count how many items need reordering (use COUNTIF on column J).`,
    hints: '=IF(E2<F2,"YES","NO") then =COUNTIF(Inventory!J2:J151,"YES")', explanation: 'Nested task: flag rows then aggregate.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: I, cell: 'J1', value: 'Reorder?' }, { sheet: 'Results', cell: 'B2', value: countIf(inv.rows, r => (+r[4] || 0) < (+r[5] || 0)) }],
      formulas: [{ sheet: I, cell: 'J2', formula: 'IF.*E2.*F2', match: 'regex' }, { sheet: 'Results', cell: 'B2', formula: 'COUNTIF', match: 'contains' }],
    },
  });

  q({
    title: 'Total Inventory Value', type: 'formula', topic: 'Basic Formulas', subtopic: 'SUMPRODUCT', difficulty: 'intermediate', dataset: 'inventory', marks: 10,
    instructions: `Sheet "${I}": Stock=E, Unit Cost=G (rows 2-151).\n\nCreate worksheet "Results"; in B3 compute the total inventory value = SUM of (Stock × Unit Cost) for all items. You may use SUMPRODUCT or a helper column.`,
    hints: '=SUMPRODUCT(Inventory!E2:E151,Inventory!G2:G151)', explanation: 'SUMPRODUCT multiplies ranges element-wise then sums.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B3', value: round2(inv.rows.reduce((a, r) => a + (+r[4] || 0) * (+r[6] || 0), 0)), tolerance: 0.5 }],
      formulas: [{ sheet: 'Results', cell: 'B3', formula: 'SUMPRODUCT|SUM', match: 'regex' }],
    },
  });

  q({
    title: 'Cheapest Item Lookup', type: 'lookup', topic: 'Lookup', subtopic: 'INDEX+MATCH', difficulty: 'advanced', dataset: 'inventory', marks: 10,
    instructions: `Sheet "${I}": Product=B, Unit Cost=G (rows 2-151).\n\nCreate worksheet "Results"; in B4 find the name of the product with the LOWEST unit cost using INDEX+MATCH+MIN.`,
    hints: '=INDEX(Inventory!B2:B151,MATCH(MIN(Inventory!G2:G151),Inventory!G2:G151,0))', explanation: 'MIN+MATCH+INDEX finds the row of the minimum.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B4', value: inv.rows.reduce((a, r) => (+r[6] < +a[6] ? r : a))[1] }],
      formulas: [{ sheet: 'Results', cell: 'B4', formula: 'INDEX|MATCH|VLOOKUP', match: 'regex' }],
    },
  });

  q({
    title: 'Stock by Warehouse Pivot', type: 'pivot', topic: 'Pivot Tables', subtopic: 'Creating Pivot Tables', difficulty: 'intermediate', dataset: 'inventory', marks: 15,
    instructions: `Sheet "${I}" lists inventory (headers row 1).\n\nCreate a Pivot Table on new sheet "Pivot":\n- Rows: Warehouse\n- Values: Sum of Stock\n- Values: Sum of Unit Cost is NOT needed; just Stock.`,
    hints: 'Rows=Warehouse, Values=Sum of Stock.', explanation: 'Pivot summarizes numeric fields by category.',
    validation: {
      sheets: { required: ['Pivot'] },
      pivots: [{ rows: ['Warehouse'], values: [{ field: 'Stock', agg: 'sum' }] }],
    },
  });

  // =========================================================
  // STUDENTS dataset questions
  // cols: 0 Roll,1 Name,2 Class,3 Section,4 Eng,5 Math,6 Sci,7 Soc,8 Total,9 Pct,10 Att,11 City
  // =========================================================
  const stu = DS.students;
  const ST = 'Students';

  q({
    title: 'Class Average Percentage', type: 'formula', topic: 'Basic Formulas', subtopic: 'AVERAGEIF', difficulty: 'intermediate', dataset: 'students', marks: 8,
    instructions: `Sheet "${ST}": Class=C, Percentage=J (rows 2-201).\n\nCreate worksheet "Results"; in B2 use AVERAGEIF to compute the average percentage for Class "10" students only.`,
    hints: '=AVERAGEIF(Students!C2:C201,"10",Students!J2:J201)', explanation: 'AVERAGEIF averages only matching rows.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B2', value: round2(stu.rows.filter(r => r[2] === '10').reduce((a, r) => a + (+r[9] || 0), 0) / stu.rows.filter(r => r[2] === '10').length), tolerance: 0.01 }],
      formulas: [{ sheet: 'Results', cell: 'B2', formula: 'AVERAGEIF|AVERAGEIFS', match: 'regex' }],
    },
  });

  q({
    title: 'At-Risk Students Count', type: 'formula', topic: 'Conditional Functions', subtopic: 'COUNTIF', difficulty: 'beginner', dataset: 'students', marks: 8,
    instructions: `Sheet "${ST}": Attendance %=K (rows 2-201).\n\nCreate worksheet "Results"; in B3 count students with attendance below 75% using COUNTIF.`,
    hints: '=COUNTIF(Students!K2:K201,"<75")', explanation: 'COUNTIF supports comparison criteria like "<75".',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B3', value: countIf(stu.rows, r => (+r[10] || 0) < 75) }],
      formulas: [{ sheet: 'Results', cell: 'B3', formula: 'COUNTIF', match: 'contains' }],
    },
  });

  q({
    title: 'Grade Column', type: 'formula', topic: 'Logical Functions', subtopic: 'Nested IF', difficulty: 'advanced', dataset: 'students', marks: 12,
    instructions: `Sheet "${ST}": Percentage is column J (rows 2-201).\n\n1. Add column L with header "Grade" in L1.\n2. In L2 assign grades by percentage: >=90 "A+", >=80 "A", >=70 "B", >=60 "C", else "D". Use nested IF or IFS. Fill down to L201.`,
    hints: '=IFS(J2>=90,"A+",J2>=80,"A",J2>=70,"B",J2>=60,"C",TRUE,"D")', explanation: 'Nested IF/IFS handles multiple conditions.',
    validation: {
      cells: [{ sheet: ST, cell: 'L1', value: 'Grade' }],
      formulas: [{ sheet: ST, cell: 'L2', formula: 'IFS|IF', match: 'regex' }],
      formulaResults: [{ sheet: ST, cell: 'L2', value: (() => { const p = stu.rows[0][9]; return p >= 90 ? 'A+' : p >= 80 ? 'A' : p >= 70 ? 'B' : p >= 60 ? 'C' : 'D'; })() }],
    },
  });

  q({
    title: 'Performance Pivot by Class', type: 'pivot', topic: 'Pivot Tables', subtopic: 'Grouping', difficulty: 'intermediate', dataset: 'students', marks: 15,
    instructions: `Sheet "${ST}" has student marks (headers row 1).\n\nCreate a Pivot Table on new sheet "Pivot":\n- Rows: Class\n- Values: Average of Percentage\n- Sort class averages descending if possible.`,
    hints: 'Rows=Class, Values=Average of Percentage.', explanation: 'PivotTables group and aggregate automatically.',
    validation: {
      sheets: { required: ['Pivot'] },
      pivots: [{ rows: ['Class'], values: [{ field: 'Percentage', agg: 'average' }] }],
    },
  });

  // =========================================================
  // BANKING dataset questions
  // cols: 0 TxnID,1 Date,2 Acc,3 Cust,4 Type,5 Amt,6 Bal,7 Branch,8 Mode
  // =========================================================
  const bank = DS.banking;
  const B = 'Banking';

  q({
    title: 'Total Credits', type: 'formula', topic: 'Conditional Functions', subtopic: 'SUMIF', difficulty: 'intermediate', dataset: 'banking', marks: 8,
    instructions: `Sheet "${B}": Type=E (Credit/Debit), Amount=F (rows 2-501).\n\nCreate worksheet "Results"; in B2 use SUMIF to total all Credit amounts.`,
    hints: '=SUMIF(Banking!E2:E501,"Credit",Banking!F2:F501)', explanation: 'SUMIF with criteria "Credit".',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B2', value: round2(sumIf(bank.rows, 5, r => r[4] === 'Credit')), tolerance: 0.01 }],
      formulas: [{ sheet: 'Results', cell: 'B2', formula: 'SUMIF', match: 'contains' }],
    },
  });

  q({
    title: 'Large Debits Count', type: 'formula', topic: 'Conditional Functions', subtopic: 'COUNTIFS', difficulty: 'intermediate', dataset: 'banking', marks: 8,
    instructions: `Sheet "${B}": Type=E, Amount=F (rows 2-501).\n\nCreate worksheet "Results"; in B3 count transactions that are Debits AND amount > 10000 using COUNTIFS.`,
    hints: '=COUNTIFS(Banking!E2:E501,"Debit",Banking!F2:F501,">10000")', explanation: 'COUNTIFS handles multiple criteria.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B3', value: countIf(bank.rows, r => r[4] === 'Debit' && (+r[5] || 0) > 10000) }],
      formulas: [{ sheet: 'Results', cell: 'B3', formula: 'COUNTIFS', match: 'regex' }],
    },
  });

  q({
    title: 'Branch Transaction Pivot', type: 'pivot', topic: 'Pivot Tables', subtopic: 'Creating Pivot Tables', difficulty: 'intermediate', dataset: 'banking', marks: 15,
    instructions: `Sheet "${B}" has 500 transactions (headers row 1).\n\nCreate a Pivot Table on new sheet "Pivot":\n- Rows: Branch\n- Columns: Type\n- Values: Sum of Amount`,
    hints: 'Rows=Branch, Columns=Type, Values=Sum of Amount.', explanation: 'Two-dimensional pivot layout.',
    validation: {
      sheets: { required: ['Pivot'] },
      pivots: [{ rows: ['Branch'], cols: ['Type'], values: [{ field: 'Amount', agg: 'sum' }] }],
    },
  });

  q({
    title: 'Transaction Lookup', type: 'lookup', topic: 'Lookup', subtopic: 'VLOOKUP', difficulty: 'intermediate', dataset: 'banking', marks: 8,
    instructions: `Sheet "${B}": Txn ID=A, Customer=D (rows 2-501).\n\nCreate worksheet "Results"; in B4 look up the customer name for Txn ID "TXN000250" using VLOOKUP or similar.`,
    hints: '=VLOOKUP("TXN000250",Banking!A2:D501,4,FALSE)', explanation: 'Lookup by transaction ID.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B4', value: findRow(bank.rows, 0, 'TXN000250')[3] }],
      formulas: [{ sheet: 'Results', cell: 'B4', formula: 'VLOOKUP|XLOOKUP|INDEX|MATCH', match: 'regex' }],
    },
  });

  // =========================================================
  // ATTENDANCE dataset questions
  // cols: 0 EmpID,1 Name,2 Date,3 Status,4 In,5 Out
  // =========================================================
  const att = DS.attendance;
  const A = 'Attendance';

  q({
    title: 'Absent Days Count', type: 'formula', topic: 'Conditional Functions', subtopic: 'COUNTIF', difficulty: 'beginner', dataset: 'attendance', marks: 5,
    instructions: `Sheet "${A}": Status=D (rows 2-4801).\n\nCreate worksheet "Results"; in B2 count all "Absent" records.`,
    hints: '=COUNTIF(Attendance!D2:D4801,"Absent")', explanation: 'COUNTIF on status column.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B2', value: countIf(att.rows, r => r[3] === 'Absent') }],
      formulas: [{ sheet: 'Results', cell: 'B2', formula: 'COUNTIF', match: 'contains' }],
    },
  });

  q({
    title: 'Attendance Rate', type: 'formula', topic: 'Basic Formulas', subtopic: 'Percentage', difficulty: 'intermediate', dataset: 'attendance', marks: 8,
    instructions: `Sheet "${A}": Status=D.\n\nCreate worksheet "Results":\n- B3: count of "Present" records\n- B4: total records (COUNTA of Status)\n- B5: attendance rate = B3/B4 formatted as percentage`,
    hints: 'Present count / total count, format B5 as %.', explanation: 'Percentage = part/whole.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [
        { sheet: 'Results', cell: 'B3', value: countIf(att.rows, r => r[3] === 'Present') },
        { sheet: 'Results', cell: 'B4', value: att.rows.length },
        { sheet: 'Results', cell: 'B5', value: round2(countIf(att.rows, r => r[3] === 'Present') / att.rows.length * 100), tolerance: 0.5 },
      ],
      formatting: [{ sheet: 'Results', cell: 'B5', numFmt: '%', numFmtMatch: 'regex' }],
    },
  });

  // =========================================================
  // EXPENSES dataset questions
  // cols: 0 Date,1 Cat,2 Dept,3 Amt,4 Vendor,5 Mode,6 Project,7 ApprovedBy
  // =========================================================
  const exp = DS.expenses;
  const X = 'Expenses';

  q({
    title: 'Travel Expense Total', type: 'formula', topic: 'Conditional Functions', subtopic: 'SUMIF', difficulty: 'beginner', dataset: 'expenses', marks: 5,
    instructions: `Sheet "${X}": Category=B, Amount=D (rows 2-301).\n\nCreate worksheet "Results"; in B2 use SUMIF for Category "Travel".`,
    hints: '=SUMIF(Expenses!B2:B301,"Travel",Expenses!D2:D301)', explanation: 'SUMIF on category.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B2', value: round2(sumIf(exp.rows, 3, r => r[1] === 'Travel')), tolerance: 0.01 }],
      formulas: [{ sheet: 'Results', cell: 'B2', formula: 'SUMIF', match: 'contains' }],
    },
  });

  q({
    title: 'Department Expense Pivot', type: 'pivot', topic: 'Pivot Tables', subtopic: 'Creating Pivot Tables', difficulty: 'intermediate', dataset: 'expenses', marks: 15,
    instructions: `Sheet "${X}" has 300 expense rows.\n\nCreate a Pivot Table on new sheet "Pivot":\n- Rows: Department\n- Values: Sum of Amount\n- Sort departments by total descending.`,
    hints: 'Rows=Department, Values=Sum of Amount.', explanation: 'Pivot for departmental spend.',
    validation: {
      sheets: { required: ['Pivot'] },
      pivots: [{ rows: ['Department'], values: [{ field: 'Amount', agg: 'sum' }] }],
    },
  });

  q({
    title: 'Large Expense Lookup', type: 'lookup', topic: 'Lookup', subtopic: 'VLOOKUP', difficulty: 'intermediate', dataset: 'expenses', marks: 8,
    instructions: `Sheet "${X}": Date=A, Amount=D, Category=B.\n\nCreate worksheet "Results"; in B3 find the Category of the LARGEST expense using INDEX+MATCH+MAX.`,
    hints: '=INDEX(Expenses!B2:B301,MATCH(MAX(Expenses!D2:D301),Expenses!D2:D301,0))', explanation: 'Lookup max amount row.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B3', value: exp.rows.reduce((a, r) => (+r[3] > +a[3] ? r : a))[1] }],
      formulas: [{ sheet: 'Results', cell: 'B3', formula: 'INDEX|MATCH|VLOOKUP', match: 'regex' }],
    },
  });

  // =========================================================
  // PRODUCTS dataset questions
  // cols: 0 PID,1 Name,2 Cat,3 Price,4 Cost,5 Supplier,6 Stock,7 Sold
  // =========================================================
  const prod = DS.products;
  const P = 'Products';

  q({
    title: 'Revenue Column', type: 'formula', topic: 'Basic Formulas', subtopic: 'Arithmetic', difficulty: 'beginner', dataset: 'products', marks: 8,
    instructions: `Sheet "${P}": Price=D, Units Sold=H (rows 2-121).\n\n1. Add column I with header "Revenue" in I1.\n2. In I2 compute Revenue = Price × Units Sold and fill down to I121.`,
    hints: '=D2*H2', explanation: 'Revenue = price × quantity.',
    validation: {
      cells: [{ sheet: P, cell: 'I1', value: 'Revenue' }],
      formulas: [{ sheet: P, cell: 'I2', formula: 'D2.*H2', match: 'regex' }],
      formulaResults: [{ sheet: P, cell: 'I2', value: round2(prod.rows[0][3] * prod.rows[0][7]), tolerance: 0.02 }],
    },
  });

  q({
    title: 'Low Stock Alert', type: 'formula', topic: 'Conditional Functions', subtopic: 'COUNTIF', difficulty: 'beginner', dataset: 'products', marks: 5,
    instructions: `Sheet "${P}": Stock=G (rows 2-121).\n\nCreate worksheet "Results"; in B2 count products with Stock < 10.`,
    hints: '=COUNTIF(Products!G2:G121,"<10")', explanation: 'COUNTIF numeric comparison.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B2', value: countIf(prod.rows, r => (+r[6] || 0) < 10) }],
      formulas: [{ sheet: 'Results', cell: 'B2', formula: 'COUNTIF', match: 'contains' }],
    },
  });

  q({
    title: 'Top Seller by Revenue', type: 'lookup', topic: 'Lookup', subtopic: 'INDEX+MATCH', difficulty: 'advanced', dataset: 'products', marks: 12,
    instructions: `Sheet "${P}": Name=B, Price=D, Units Sold=H (rows 2-121).\n\n1. Add column J "Revenue" =D*H filled down (if not already done).\n2. Create worksheet "Results"; in B3 find the NAME of the product with highest revenue using INDEX+MATCH+MAX.`,
    hints: 'Helper col J=D2*H2, then =INDEX(B,B MATCH(MAX(J),J,0))', explanation: 'Compute revenue then find max.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B3', value: prod.rows.reduce((a, r) => ((+r[3]||0)*(+r[7]||0) > (+a[3]||0)*(+a[7]||0) ? r : a))[1] }],
      formulas: [{ sheet: 'Results', cell: 'B3', formula: 'INDEX|MATCH|MAX', match: 'regex' }],
    },
  });

  // =========================================================
  // ORDERS dataset questions
  // cols: 0 OID,1 CID,2 ODate,3 ReqDate,4 ShipDate,5 Status,6 Amt,7 Region,8 Rep
  // =========================================================
  const ord = DS.orders;
  const O = 'Orders';

  q({
    title: 'Delivered Orders Count', type: 'formula', topic: 'Conditional Functions', subtopic: 'COUNTIF', difficulty: 'beginner', dataset: 'orders', marks: 5,
    instructions: `Sheet "${O}": Status=F (rows 2-351).\n\nCreate worksheet "Results"; in B2 count orders with Status "Delivered".`,
    hints: '=COUNTIF(Orders!F2:F351,"Delivered")', explanation: 'COUNTIF on status.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B2', value: countIf(ord.rows, r => r[5] === 'Delivered') }],
      formulas: [{ sheet: 'Results', cell: 'B2', formula: 'COUNTIF', match: 'contains' }],
    },
  });

  q({
    title: 'Regional Sales Pivot', type: 'pivot', topic: 'Pivot Tables', subtopic: 'Creating Pivot Tables', difficulty: 'intermediate', dataset: 'orders', marks: 15,
    instructions: `Sheet "${O}" has 350 orders.\n\nCreate a Pivot Table on new sheet "Pivot":\n- Rows: Region\n- Values: Sum of Amount\n- Also show Count of Order ID.`,
    hints: 'Rows=Region, Values=Sum of Amount + Count of Order ID.', explanation: 'Multi-value pivot.',
    validation: {
      sheets: { required: ['Pivot'] },
      pivots: [{ rows: ['Region'], values: [{ field: 'Amount', agg: 'sum' }] }],
    },
  });

  q({
    title: 'Late Shipment Flag', type: 'formula', topic: 'Logical Functions', subtopic: 'IF+AND', difficulty: 'advanced', dataset: 'orders', marks: 12,
    instructions: `Sheet "${O}": Required Date=D, Shipped Date=E, Status=F (rows 2-351). Shipped Date may be "-".\n\n1. Add column J "Late?" in J1.\n2. In J2 flag "Yes" if Shipped Date is not "-" AND is later than Required Date, else "No". Fill down.\n3. In "Results"!B2 count the "Yes" flags.`,
    hints: '=IF(AND(E2<>"-",E2>D2),"Yes","No")', explanation: 'AND inside IF for compound condition.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: O, cell: 'J1', value: 'Late?' }, { sheet: 'Results', cell: 'B2', value: countIf(ord.rows, r => r[4] !== '-' && r[4] > r[3]) }],
      formulas: [{ sheet: O, cell: 'J2', formula: 'IF', match: 'regex' }],
    },
  });

  // =========================================================
  // CUSTOMERS dataset questions
  // cols: 0 CID,1 Name,2 Email,3 Phone,4 City,5 Seg,6 Signup,7 LTV
  // =========================================================
  const cust = DS.customers;
  const C = 'Customers';

  q({
    title: 'Enterprise Customer Count', type: 'formula', topic: 'Conditional Functions', subtopic: 'COUNTIF', difficulty: 'beginner', dataset: 'customers', marks: 5,
    instructions: `Sheet "${C}": Segment=F (rows 2-201).\n\nCreate worksheet "Results"; in B2 count customers in segment "Enterprise".`,
    hints: '=COUNTIF(Customers!F2:F201,"Enterprise")', explanation: 'COUNTIF on segment.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B2', value: countIf(cust.rows, r => r[5] === 'Enterprise') }],
      formulas: [{ sheet: 'Results', cell: 'B2', formula: 'COUNTIF', match: 'contains' }],
    },
  });

  q({
    title: 'Top Customer by LTV', type: 'lookup', topic: 'Lookup', subtopic: 'INDEX+MATCH', difficulty: 'advanced', dataset: 'customers', marks: 10,
    instructions: `Sheet "${C}": Name=B, Lifetime Value=H (rows 2-201).\n\nCreate worksheet "Results"; in B3 find the NAME of the customer with highest Lifetime Value.`,
    hints: '=INDEX(Customers!B2:B201,MATCH(MAX(Customers!H2:H201),Customers!H2:H201,0))', explanation: 'Max LTV lookup.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B3', value: cust.rows.reduce((a, r) => (+r[7] > +a[7] ? r : a))[1] }],
      formulas: [{ sheet: 'Results', cell: 'B3', formula: 'INDEX|MATCH|MAX', match: 'regex' }],
    },
  });

  q({
    title: 'Extract Email Domain', type: 'formula', topic: 'Text Functions', subtopic: 'FIND+RIGHT', difficulty: 'advanced', dataset: 'customers', marks: 10,
    instructions: `Sheet "${C}": Email=C (rows 2-201), format "name.surname@email.com".\n\n1. Add column I "Domain" in I1.\n2. In I2 extract the domain part (after @, e.g., "email.com") using RIGHT/FIND/LEN. Fill down to I201.`,
    hints: '=RIGHT(C2,LEN(C2)-FIND("@",C2))', explanation: 'Text functions parse strings.',
    validation: {
      cells: [{ sheet: C, cell: 'I1', value: 'Domain' }],
      formulas: [{ sheet: C, cell: 'I2', formula: 'RIGHT|MID|TEXTAFTER|TEXTBEFORE', match: 'regex' }],
      formulaResults: [{ sheet: C, cell: 'I2', value: 'email.com' }],
    },
  });

  // =========================================================
  // SALARY dataset questions
  // cols: 0 EmpID,1 Name,2 Month,3 Basic,4 DA,5 HRA,6 PF,7 TDS,8 Net
  // =========================================================
  const sal = DS.salary;
  const SA = 'Salary';

  q({
    title: 'June PF Total', type: 'formula', topic: 'Conditional Functions', subtopic: 'SUMIFS', difficulty: 'intermediate', dataset: 'salary', marks: 8,
    instructions: `Sheet "${SA}": Month=C, PF=G (rows 2-241).\n\nCreate worksheet "Results"; in B2 use SUMIFS to total PF deductions for Month "2024-06" only.`,
    hints: '=SUMIFS(Salary!G2:G241,Salary!C2:C241,"2024-06")', explanation: 'SUMIFS with month criterion.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B2', value: round2(sumIf(sal.rows, 6, r => r[2] === '2024-06')), tolerance: 0.01 }],
      formulas: [{ sheet: 'Results', cell: 'B2', formula: 'SUMIFS', match: 'regex' }],
    },
  });

  q({
    title: 'Payroll Pivot', type: 'pivot', topic: 'Pivot Tables', subtopic: 'Creating Pivot Tables', difficulty: 'intermediate', dataset: 'salary', marks: 15,
    instructions: `Sheet "${SA}" has 240 payroll rows (20 employees × 12 months).\n\nCreate a Pivot Table on new sheet "Pivot":\n- Rows: Month\n- Values: Sum of Net Salary`,
    hints: 'Rows=Month, Values=Sum of Net Salary.', explanation: 'Monthly payroll summary.',
    validation: {
      sheets: { required: ['Pivot'] },
      pivots: [{ rows: ['Month'], values: [{ field: 'Net Salary', agg: 'sum' }] }],
    },
  });

  q({
    title: 'Top Earner Lookup', type: 'lookup', topic: 'Lookup', subtopic: 'INDEX+MATCH', difficulty: 'advanced', dataset: 'salary', marks: 10,
    instructions: `Sheet "${SA}": Name=B, Net Salary=I (rows 2-241).\n\nCreate worksheet "Results"; in B3 find the NAME of the employee with the highest Net Salary across all months.`,
    hints: '=INDEX(Salary!B2:B241,MATCH(MAX(Salary!I2:I241),Salary!I2:I241,0))', explanation: 'Max lookup on net salary.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B3', value: sal.rows.reduce((a, r) => (+r[8] > +a[8] ? r : a))[1] }],
      formulas: [{ sheet: 'Results', cell: 'B3', formula: 'INDEX|MATCH|MAX', match: 'regex' }],
    },
  });

  // =========================================================
  // REGIONAL dataset questions
  // cols: 0 Region,1 Product,2 Quarter,3 Units,4 Revenue
  // =========================================================
  const reg = DS.regional;
  const R = 'Regional';

  q({
    title: 'Regional Revenue Pivot', type: 'pivot', topic: 'Pivot Tables', subtopic: 'Creating Pivot Tables', difficulty: 'intermediate', dataset: 'regional', marks: 15,
    instructions: `Sheet "${R}" has region/product/quarter sales (headers row 1).\n\nCreate a Pivot Table on new sheet "Pivot":\n- Rows: Region\n- Columns: Quarter\n- Values: Sum of Revenue`,
    hints: 'Rows=Region, Columns=Quarter, Values=Sum of Revenue.', explanation: 'Regional quarterly revenue matrix.',
    validation: {
      sheets: { required: ['Pivot'] },
      pivots: [{ rows: ['Region'], cols: ['Quarter'], values: [{ field: 'Revenue', agg: 'sum' }] }],
    },
  });

  q({
    title: 'South Region Revenue', type: 'formula', topic: 'Conditional Functions', subtopic: 'SUMIFS', difficulty: 'intermediate', dataset: 'regional', marks: 8,
    instructions: `Sheet "${R}": Region=A, Revenue=E (rows 2-97).\n\nCreate worksheet "Results"; in B2 use SUMIFS for Region "South" AND Quarter "Q1".`,
    hints: '=SUMIFS(Regional!E2:E97,Regional!A2:A97,"South",Regional!C2:C97,"Q1")', explanation: 'SUMIFS with two criteria.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B2', value: round2(sumIf(reg.rows, 4, r => r[0] === 'South' && r[2] === 'Q1')), tolerance: 0.01 }],
      formulas: [{ sheet: 'Results', cell: 'B2', formula: 'SUMIFS', match: 'regex' }],
    },
  });

  // =========================================================
  // REVENUE dataset questions
  // cols: 0 Month,1 Line,2 Rev,3 Units,4 Returns
  // =========================================================
  const rev = DS.revenue;
  const RV = 'Revenue';

  q({
    title: 'Monthly Revenue Pivot', type: 'pivot', topic: 'Pivot Tables', subtopic: 'Creating Pivot Tables', difficulty: 'intermediate', dataset: 'revenue', marks: 15,
    instructions: `Sheet "${RV}" has monthly revenue by product line.\n\nCreate a Pivot Table on new sheet "Pivot":\n- Rows: Month\n- Columns: Product Line\n- Values: Sum of Revenue`,
    hints: 'Rows=Month, Columns=Product Line, Values=Sum of Revenue.', explanation: 'Revenue matrix pivot.',
    validation: {
      sheets: { required: ['Pivot'] },
      pivots: [{ rows: ['Month'], cols: ['Product Line'], values: [{ field: 'Revenue', agg: 'sum' }] }],
    },
  });

  q({
    title: 'Electronics Revenue', type: 'formula', topic: 'Conditional Functions', subtopic: 'SUMIF', difficulty: 'beginner', dataset: 'revenue', marks: 5,
    instructions: `Sheet "${RV}": Product Line=B, Revenue=C (rows 2-121).\n\nCreate worksheet "Results"; in B2 use SUMIF for Product Line "Electronics".`,
    hints: '=SUMIF(Revenue!B2:B121,"Electronics",Revenue!C2:C121)', explanation: 'SUMIF by product line.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B2', value: round2(sumIf(rev.rows, 2, r => r[1] === 'Electronics')), tolerance: 0.01 }],
      formulas: [{ sheet: 'Results', cell: 'B2', formula: 'SUMIF', match: 'contains' }],
    },
  });

  // =========================================================
  // PROJECTS dataset questions
  // cols: 0 PID,1 Name,2 Mgr,3 Dept,4 Budget,5 Spent,6 Start,7 End,8 Status
  // =========================================================
  const prj = DS.projects;
  const PJ = 'Projects';

  q({
    title: 'Delayed Projects Count', type: 'formula', topic: 'Conditional Functions', subtopic: 'COUNTIF', difficulty: 'beginner', dataset: 'projects', marks: 5,
    instructions: `Sheet "${PJ}": Status=I (rows 2-61).\n\nCreate worksheet "Results"; in B2 count projects with Status "Delayed".`,
    hints: '=COUNTIF(Projects!I2:I61,"Delayed")', explanation: 'COUNTIF on status.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B2', value: countIf(prj.rows, r => r[8] === 'Delayed') }],
      formulas: [{ sheet: 'Results', cell: 'B2', formula: 'COUNTIF', match: 'contains' }],
    },
  });

  q({
    title: 'Budget Variance Column', type: 'formula', topic: 'Basic Formulas', subtopic: 'Arithmetic', difficulty: 'beginner', dataset: 'projects', marks: 8,
    instructions: `Sheet "${PJ}": Budget=E, Spent=F (rows 2-61).\n\n1. Add column J "Variance" in J1.\n2. In J2 compute Spent − Budget and fill down to J61.\n3. In "Results"!B3 sum all positive variances (overspend) using SUMIF(J,">0").`,
    hints: '=F2-E2 then =SUMIF(Projects!J2:J61,">0")', explanation: 'Variance analysis.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: PJ, cell: 'J1', value: 'Variance' }, { sheet: 'Results', cell: 'B3', value: round2(prj.rows.reduce((a, r) => { const v = (+r[5]||0)-(+r[4]||0); return v > 0 ? a + v : a; }, 0)), tolerance: 0.5 }],
      formulas: [{ sheet: PJ, cell: 'J2', formula: 'F2.*E2', match: 'regex' }, { sheet: 'Results', cell: 'B3', formula: 'SUMIF', match: 'contains' }],
    },
  });

  // =========================================================
  // LEADS dataset questions
  // cols: 0 LID,1 Name,2 Company,3 Source,4 Score,5 Status,6 Owner,7 Date
  // =========================================================
  const leads = DS.leads;
  const L = 'Leads';

  q({
    title: 'Won Leads Count', type: 'formula', topic: 'Conditional Functions', subtopic: 'COUNTIF', difficulty: 'beginner', dataset: 'leads', marks: 5,
    instructions: `Sheet "${L}": Status=F (rows 2-251).\n\nCreate worksheet "Results"; in B2 count leads with Status "Won".`,
    hints: '=COUNTIF(Leads!F2:F251,"Won")', explanation: 'COUNTIF won status.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B2', value: countIf(leads.rows, r => r[5] === 'Won') }],
      formulas: [{ sheet: 'Results', cell: 'B2', formula: 'COUNTIF', match: 'contains' }],
    },
  });

  q({
    title: 'Lead Source Pivot', type: 'pivot', topic: 'Pivot Tables', subtopic: 'Creating Pivot Tables', difficulty: 'intermediate', dataset: 'leads', marks: 15,
    instructions: `Sheet "${L}" has 250 leads.\n\nCreate a Pivot Table on new sheet "Pivot":\n- Rows: Source\n- Values: Count of Lead ID\n- Values: Average of Score`,
    hints: 'Rows=Source, Values=Count of Lead ID + Average of Score.', explanation: 'Lead source analysis.',
    validation: {
      sheets: { required: ['Pivot'] },
      pivots: [{ rows: ['Source'], values: [{ field: 'Score', agg: 'average' }] }],
    },
  });

  q({
    title: 'Hot Lead Lookup', type: 'lookup', topic: 'Lookup', subtopic: 'INDEX+MATCH', difficulty: 'advanced', dataset: 'leads', marks: 10,
    instructions: `Sheet "${L}": Name=B, Score=E (rows 2-251).\n\nCreate worksheet "Results"; in B3 find the NAME of the lead with the highest Score.`,
    hints: '=INDEX(Leads!B2:B251,MATCH(MAX(Leads!E2:E251),Leads!E2:E251,0))', explanation: 'Max score lookup.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B3', value: leads.rows.reduce((a, r) => (+r[4] > +a[4] ? r : a))[1] }],
      formulas: [{ sheet: 'Results', cell: 'B3', formula: 'INDEX|MATCH|MAX', match: 'regex' }],
    },
  });

  // =========================================================
  // WEB dataset questions
  // cols: 0 Date,1 Page,2 Visitors,3 Conv,4 Rev,5 Bounce
  // =========================================================
  const web = DS.web;
  const W = 'Web';

  q({
    title: 'Total Visitors', type: 'formula', topic: 'Basic Formulas', subtopic: 'SUM', difficulty: 'beginner', dataset: 'web', marks: 5,
    instructions: `Sheet "${W}": Visitors=C (rows 2-181).\n\nCreate worksheet "Results"; in B2 use SUM for total visitors.`,
    hints: '=SUM(Web!C2:C181)', explanation: 'SUM visitors.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B2', value: sumI(web.rows, 2) }],
      formulas: [{ sheet: 'Results', cell: 'B2', formula: 'SUM', match: 'regex' }],
    },
  });

  q({
    title: 'Conversion Rate', type: 'formula', topic: 'Basic Formulas', subtopic: 'Percentage', difficulty: 'intermediate', dataset: 'web', marks: 8,
    instructions: `Sheet "${W}": Visitors=C, Conversions=D (rows 2-181).\n\nCreate worksheet "Results":\n- B3: total conversions (SUM)\n- B4: conversion rate = total conversions / total visitors, formatted as percentage`,
    hints: '=SUM(D)/SUM(C) then format as %', explanation: 'Rate = part/whole.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [
        { sheet: 'Results', cell: 'B3', value: sumI(web.rows, 3) },
        { sheet: 'Results', cell: 'B4', value: round2(sumI(web.rows, 3) / sumI(web.rows, 2) * 100), tolerance: 0.5 },
      ],
      formatting: [{ sheet: 'Results', cell: 'B4', numFmt: '%', numFmtMatch: 'regex' }],
    },
  });

  // =========================================================
  // HIRING dataset questions
  // cols: 0 CID,1 Name,2 Role,3 Exp,4 CTC,5 Score,6 Status,7 City
  // =========================================================
  const hire = DS.hiring;
  const H = 'Hiring';

  q({
    title: 'Hired Candidates Count', type: 'formula', topic: 'Conditional Functions', subtopic: 'COUNTIF', difficulty: 'beginner', dataset: 'hiring', marks: 5,
    instructions: `Sheet "${H}": Status=G (rows 2-151).\n\nCreate worksheet "Results"; in B2 count candidates with Status "Hired".`,
    hints: '=COUNTIF(Hiring!G2:G151,"Hired")', explanation: 'COUNTIF hired.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B2', value: countIf(hire.rows, r => r[6] === 'Hired') }],
      formulas: [{ sheet: 'Results', cell: 'B2', formula: 'COUNTIF', match: 'contains' }],
    },
  });

  q({
    title: 'Role-wise Hiring Pivot', type: 'pivot', topic: 'Pivot Tables', subtopic: 'Creating Pivot Tables', difficulty: 'intermediate', dataset: 'hiring', marks: 15,
    instructions: `Sheet "${H}" has 150 candidates.\n\nCreate a Pivot Table on new sheet "Pivot":\n- Rows: Role\n- Values: Count of Candidate ID\n- Values: Average of Interview Score`,
    hints: 'Rows=Role, Values=Count + Average Score.', explanation: 'Hiring funnel analysis.',
    validation: {
      sheets: { required: ['Pivot'] },
      pivots: [{ rows: ['Role'], values: [{ field: 'Interview Score', agg: 'average' }] }],
    },
  });

  // =========================================================
  // LIBRARY dataset questions
  // cols: 0 BID,1 Title,2 Author,3 Genre,4 IssuedTo,5 Issue,6 Due,7 Fine
  // =========================================================
  const lib = DS.library;
  const LB = 'Library';

  q({
    title: 'Issued Books Count', type: 'formula', topic: 'Conditional Functions', subtopic: 'COUNTIF', difficulty: 'beginner', dataset: 'library', marks: 5,
    instructions: `Sheet "${LB}": Issued To=E (rows 2-201); issued books have a member ID, unissued show "-".\n\nCreate worksheet "Results"; in B2 count issued books using COUNTIF(E,"<>") or COUNTIF(E,"<>-").`,
    hints: '=COUNTIF(Library!E2:E201,"<>")-COUNTBLANK? Try =COUNTIF(Library!E2:E201,"<>")', explanation: 'Count non-empty issue cells.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B2', value: countIf(lib.rows, r => r[4] !== '-' && r[4] !== '') }],
      formulas: [{ sheet: 'Results', cell: 'B2', formula: 'COUNTIF|COUNTA', match: 'regex' }],
    },
  });

  q({
    title: 'Fine Collection Pivot', type: 'pivot', topic: 'Pivot Tables', subtopic: 'Creating Pivot Tables', difficulty: 'intermediate', dataset: 'library', marks: 15,
    instructions: `Sheet "${LB}" has 200 book records.\n\nCreate a Pivot Table on new sheet "Pivot":\n- Rows: Genre\n- Values: Sum of Fine\n- Values: Count of Book ID`,
    hints: 'Rows=Genre, Values=Sum of Fine + Count of Book ID.', explanation: 'Fine analysis by genre.',
    validation: {
      sheets: { required: ['Pivot'] },
      pivots: [{ rows: ['Genre'], values: [{ field: 'Fine', agg: 'sum' }] }],
    },
  });

  // =========================================================
  // LOGISTICS dataset questions
  // cols: 0 SID,1 Orig,2 Dest,3 Carrier,4 Wt,5 Freight,6 Status,7 Days
  // =========================================================
  const logi = DS.logistics;
  const LG = 'Logistics';

  q({
    title: 'Average Delivery Days', type: 'formula', topic: 'Basic Formulas', subtopic: 'AVERAGE', difficulty: 'beginner', dataset: 'logistics', marks: 5,
    instructions: `Sheet "${LG}": Delivery Days=H (rows 2-221).\n\nCreate worksheet "Results"; in B2 compute average delivery days.`,
    hints: '=AVERAGE(Logistics!H2:H221)', explanation: 'AVERAGE delivery time.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B2', value: round2(avgI(logi.rows, 7)), tolerance: 0.01 }],
      formulas: [{ sheet: 'Results', cell: 'B2', formula: '.*', match: 'regex' }],
    },
  });

  q({
    title: 'Carrier Performance Pivot', type: 'pivot', topic: 'Pivot Tables', subtopic: 'Creating Pivot Tables', difficulty: 'intermediate', dataset: 'logistics', marks: 15,
    instructions: `Sheet "${LG}" has 220 shipments.\n\nCreate a Pivot Table on new sheet "Pivot":\n- Rows: Carrier\n- Values: Average of Delivery Days\n- Values: Sum of Freight`,
    hints: 'Rows=Carrier, Values=Average of Delivery Days + Sum of Freight.', explanation: 'Carrier comparison.',
    validation: {
      sheets: { required: ['Pivot'] },
      pivots: [{ rows: ['Carrier'], values: [{ field: 'Delivery Days', agg: 'average' }] }],
    },
  });

  // =========================================================
  // RESULTS (exam) dataset questions
  // cols: 0 Roll,1 Name,2 Physics,3 Chem,4 Maths,5 Comp,6 Eng,7 PE,8 Total,9 Pct,10 Grade,11 Att,12 City
  // =========================================================
  const res = DS.results;
  const RS = 'Results';

  q({
    title: 'Class topper lookup', type: 'lookup', topic: 'Lookup', subtopic: 'INDEX+MATCH', difficulty: 'advanced', dataset: 'results', marks: 10,
    instructions: `Sheet name is "${RS}" (note: the DATA sheet is also named Results — put your answer in a NEW worksheet also called "Answers").\n\nSheet "${RS}": Name=B, Percentage=J (rows 2-151).\n\nCreate worksheet "Answers"; in B2 find the NAME of the student with the highest Percentage.`,
    hints: '=INDEX(Results!B2:B151,MATCH(MAX(Results!J2:J151),Results!J2:J151,0))', explanation: 'Topper lookup.',
    validation: {
      sheets: { required: ['Answers'] },
      cells: [{ sheet: 'Answers', cell: 'B2', value: res.rows.reduce((a, r) => (+r[9] > +a[9] ? r : a))[1] }],
      formulas: [{ sheet: 'Answers', cell: 'B2', formula: 'INDEX|MATCH|MAX', match: 'regex' }],
    },
  });

  q({
    title: 'Subject-wise Average Pivot', type: 'pivot', topic: 'Pivot Tables', subtopic: 'Creating Pivot Tables', difficulty: 'intermediate', dataset: 'results', marks: 15,
    instructions: `Sheet "${RS}" has exam marks (headers row 1, subjects in C-H).\n\nCreate a Pivot Table on new worksheet "Pivot":\n- Rows: (none needed — create a helper) — instead: compute AVERAGE of each subject column is hard in pivot.\n\nALTERNATIVE: Create a Pivot Table with Rows: City, Values: Average of Percentage.`,
    hints: 'Simpler: Rows=City, Values=Average of Percentage.', explanation: 'City-wise performance.',
    validation: {
      sheets: { required: ['Pivot'] },
      pivots: [{ rows: ['City'], values: [{ field: 'Percentage', agg: 'average' }] }],
    },
  });

  // =========================================================
  // EXTRA questions not tied to generated datasets (use sales for reuse)
  // =========================================================
  q({
    title: 'Absolute vs Relative References', type: 'formula', topic: 'Basic Formulas', subtopic: 'Absolute references', difficulty: 'intermediate', dataset: 'sales', marks: 10,
    instructions: `Sheet "${S}": Quantity=H, Unit Price=I, Discount=J, Total=K (rows 2-401).\n\nAssume tax rate 18% is in cell P1 of sheet "${S}".\n1. Set P1 = 0.18.\n2. Add column M "GST" =K*P$1 style using ABSOLUTE reference for the rate (e.g., =K2*$P$1) and fill down.\n3. In "Results"!B8 compute total GST = SUM(M2:M401).`,
    hints: 'Use $P$1 for the fixed rate.', explanation: 'Absolute references lock a cell when copying formulas.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: S, cell: 'P1', value: 0.18, tolerance: 0.001 }, { sheet: 'Results', cell: 'B8', value: round2(sumI(sales.rows, 10) * 0.18), tolerance: 1 }],
      formulas: [{ sheet: S, cell: 'M2', formula: '\\$?P\\$?1', match: 'regex' }],
    },
  });

  q({
    title: 'Multi-Criteria Lookup', type: 'lookup', topic: 'Lookup', subtopic: 'INDEX+MATCH', difficulty: 'advanced', dataset: 'orders', marks: 12,
    instructions: `Sheet "${O}": Region=H, Status=F, Amount=G (rows 2-351).\n\nCreate worksheet "Results"; in B4 find the Amount of the FIRST order where Region="North" AND Status="Delivered" (use INDEX+MATCH with multiple criteria or helper column).`,
    hints: 'Helper col: =IF(AND(H2="North",F2="Delivered"),G2,"") then lookup first non-blank.', explanation: 'Multi-criteria lookup.',
    validation: {
      sheets: { required: ['Results'] },
      cells: [{ sheet: 'Results', cell: 'B4', value: ord.rows.find(r => r[7] === 'North' && r[5] === 'Delivered')[6] }],
      formulas: [{ sheet: 'Results', cell: 'B4', formula: 'INDEX|MATCH|VLOOKUP|XLOOKUP', match: 'regex' }],
    },
  });

  // ---------- insert all questions ----------
  const ids = questions.map(insertQ);
  console.log(`[seed] Inserted ${ids.length} questions.`);

  // ---------- tests ----------
  const mkTest = (title, desc, durationMin, passingPct, qIndices, maxViolations = 5) => {
    const token = require('../server/util').randomToken(16);
    const info = db.prepare('INSERT INTO tests (title, description, duration_min, passing_pct, max_violations, status, token) VALUES (?,?,?,?,?,?,?)')
      .run(title, desc, durationMin, passingPct, maxViolations, 'published', token);
    const testId = info.lastInsertRowid;
    qIndices.forEach((qi, i) => {
      db.prepare('INSERT INTO test_questions (test_id, question_id, order_index, marks) VALUES (?,?,?,?)')
        .run(testId, ids[qi], i, null);
    });
    return { id: testId, token };
  };

  // Test 1: Beginner formulas & basics (questions 0-4, 13-14, 19-20, 33-34, 49-50)
  const t1 = mkTest('Excel Basics & Formulas — Test 1', 'Foundation test: SUM, AVERAGE, MAX, COUNTIF, basic lookups.', 45, 60, [0,1,2,3,13,14,19,20,33,34]);
  // Test 2: Intermediate functions & formatting
  const t2 = mkTest('Functions & Formatting — Test 2', 'SUMIF/COUNTIFS, IF logic, formatting, conditional formatting.', 60, 60, [4,5,6,7,15,16,21,22,35,36,37,38]);
  // Test 3: Advanced — Pivot, Lookup, Charts
  const t3 = mkTest('Pivot Tables, Lookups & Charts — Test 3', 'Advanced: PivotTables, INDEX+MATCH, charts, complex formulas.', 75, 60, [8,9,10,11,17,23,24,29,39,40,41,42,43,44,45]);

  console.log('[seed] Tests created:');
  console.log(`  Test 1: /student.html?token=${t1.token}`);
  console.log(`  Test 2: /student.html?token=${t2.token}`);
  console.log(`  Test 3: /student.html?token=${t3.token}`);
}

module.exports = { seed };
