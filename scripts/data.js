// Generates realistic datasets deterministically (seeded RNG) so expected
// answers can be computed at seed time.

function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
const rand = (rng, min, max) => min + rng() * (max - min);
const randInt = (rng, min, max) => Math.floor(rand(rng, min, max + 1));
const round2 = n => Math.round(n * 100) / 100;

const FIRST = ['Aarav','Vivaan','Aditya','Arjun','Sai','Reyansh','Krishna','Ishaan','Rohan','Kabir','Ananya','Diya','Aadhya','Myra','Sara','Ira','Priya','Neha','Kavya','Meera','Rahul','Vikram','Suresh','Anil','Deepak','Pooja','Sunita','Ramesh','Manoj','Karan','Nisha','Pallavi','Sneha','Amit','Sanjay','Rohit','Varun','Naveen','Kiran','Divya','Lakshmi','Gauri','Tara','Om','Jay','Ashok','Mohan','Ravi','Sita','Gita'];
const LAST = ['Sharma','Verma','Patel','Singh','Kumar','Gupta','Mehta','Shah','Reddy','Nair','Iyer','Das','Bose','Chopra','Malhotra','Kapoor','Rao','Pillai','Joshi','Kulkarni','Desai','Bhatt','Agarwal','Bansal','Chauhan','Dubey','Earnest','Fernandes','Gomes','Hegde'];
const name = rng => `${pick(rng, FIRST)} ${pick(rng, LAST)}`;

const REGIONS = ['North','South','East','West','Central'];
const CATEGORIES = ['Electronics','Apparel','Grocery','Furniture','Sports','Books','Toys','Beauty'];
const PAYMENT = ['UPI','Card','Cash','NetBanking','Wallet'];
const DEPTS = ['Sales','Marketing','Engineering','HR','Finance','Operations','Support','R&D'];
const CITIES = ['Mumbai','Delhi','Bengaluru','Hyderabad','Chennai','Kolkata','Pune','Ahmedabad','Jaipur','Lucknow','Kochi','Indore'];
const QUARTERS = ['Q1','Q2','Q3','Q4'];
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

function isoDate(rng, y0 = 2023, y1 = 2024) {
  const y = randInt(rng, y0, y1);
  const m = randInt(rng, 1, 12);
  const d = randInt(rng, 1, 28);
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// column letter helper: 1->A
const colLetter = n => {
  let s = '';
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
};

function makeDataset(key, name_, sheet, headers, rows) {
  return { key, name: name_, sheet, headers, rows };
}

// ---------- 1. Sales ----------
function genSales(rng) {
  const products = ['Widget Pro','Gadget X','Smart Watch','Laptop Stand','Wireless Mouse','Keyboard K2','Webcam HD','USB Hub','Monitor 24','SSD 1TB','Power Bank','Bluetooth Speaker','Earbuds','Phone Case','Screen Guard'];
  const cats = { 'Widget Pro':'Electronics','Gadget X':'Electronics','Smart Watch':'Electronics','Laptop Stand':'Furniture','Wireless Mouse':'Electronics','Keyboard K2':'Electronics','Webcam HD':'Electronics','USB Hub':'Electronics','Monitor 24':'Electronics','SSD 1TB':'Electronics','Power Bank':'Electronics','Bluetooth Speaker':'Electronics','Earbuds':'Electronics','Phone Case':'Accessories','Screen Guard':'Accessories' };
  const rows = [];
  let oid = 1001;
  for (let i = 0; i < 400; i++) {
    const p = pick(rng, products);
    const qty = randInt(rng, 1, 20);
    const price = round2(rand(rng, 200, 25000));
    const disc = pick(rng, [0, 0, 5, 10, 15, 20]);
    const total = round2(qty * price * (1 - disc / 100));
    rows.push([isoDate(rng), `SO-${oid++}`, name(rng), p, cats[p] || 'Electronics', pick(rng, REGIONS), name(rng), qty, price, disc, total, pick(rng, PAYMENT)]);
  }
  return makeDataset('sales', 'Sales Transactions 2024', 'Sales',
    ['Date','Order ID','Customer','Product','Category','Region','Salesperson','Quantity','Unit Price','Discount %','Total Sales','Payment Method'], rows);
}

// ---------- 2. Employees ----------
function genEmployees(rng) {
  const rows = [];
  const designations = { Sales:['Sales Exec','Sr Sales Exec','Sales Manager'], Marketing:['Marketing Exec','Brand Manager','Digital Lead'], Engineering:['Junior Dev','Developer','Sr Developer','Tech Lead'], HR:['HR Exec','HR Manager'], Finance:['Accountant','Finance Manager'], Operations:['Ops Exec','Ops Manager'], Support:['Support Agent','Support Lead'], 'R&D':['Researcher','R&D Head'] };
  for (let i = 1; i <= 120; i++) {
    const dept = pick(rng, DEPTS);
    const desig = pick(rng, designations[dept]);
    const basic = randInt(rng, 25000, 120000);
    const hra = round2(basic * rand(rng, 0.2, 0.4));
    const pf = round2(Math.min(basic * 0.12, 1800));
    const gross = round2(basic + hra);
    const tds = round2(gross * rand(rng, 0.05, 0.15));
    const net = round2(gross - pf - tds);
    rows.push([`EMP${String(i).padStart(4, '0')}`, name(rng), dept, desig, isoDate(rng, 2015, 2024), basic, hra, pf, gross, tds, pick(rng, CITIES), randInt(rng, 0, 15)]);
  }
  return makeDataset('employees', 'Employee Master', 'Employees',
    ['Employee ID','Name','Department','Designation','Joining Date','Basic','HRA','PF','Gross','TDS','City','Experience (Yrs)'], rows);
}

// ---------- 3. Inventory ----------
function genInventory(rng) {
  const cats = CATEGORIES;
  const suppliers = ['SuppA','SuppB','SuppC','SuppD','SuppE'];
  const wh = ['WH-North','WH-South','WH-East','WH-West','WH-Central'];
  const rows = [];
  for (let i = 1; i <= 150; i++) {
    const stock = randInt(rng, 0, 500);
    const reorder = randInt(rng, 20, 100);
    rows.push([`SKU${String(i).padStart(5, '0')}`, `${pick(rng, ['Pro','Max','Lite','Ultra','Eco','Prime'])} ${pick(rng, ['Widget','Gadget','Tool','Kit','Set','Pack'])} ${randInt(rng, 100, 999)}`, pick(rng, cats), pick(rng, suppliers), stock, reorder, round2(rand(rng, 50, 5000)), pick(rng, wh), isoDate(rng, 2023, 2024)]);
  }
  return makeDataset('inventory', 'Inventory Stock', 'Inventory',
    ['SKU','Product','Category','Supplier','Stock','Reorder Level','Unit Cost','Warehouse','Last Restock'], rows);
}

// ---------- 4. Students ----------
function genStudents(rng) {
  const classes = ['9','10','11','12'];
  const sections = ['A','B','C'];
  const rows = [];
  for (let i = 1; i <= 200; i++) {
    const eng = randInt(rng, 35, 100), math = randInt(rng, 35, 100), sci = randInt(rng, 35, 100), soc = randInt(rng, 35, 100);
    const total = eng + math + sci + soc;
    const pct = round2(total / 4);
    rows.push([`STU${String(i).padStart(4, '0')}`, name(rng), pick(rng, classes), pick(rng, sections), eng, math, sci, soc, total, pct, randInt(rng, 60, 100), pick(rng, CITIES)]);
  }
  return makeDataset('students', 'Student Marks', 'Students',
    ['Roll No','Name','Class','Section','English','Math','Science','Social','Total Marks','Percentage','Attendance %','City'], rows);
}

// ---------- 5. Banking ----------
function genBanking(rng) {
  const rows = [];
  let bal = 500000;
  const branches = ['Main','Andheri','Bandra','Powai','Thane','Navi Mumbai'];
  for (let i = 1; i <= 500; i++) {
    const type = rng() < 0.55 ? 'Credit' : 'Debit';
    const amt = round2(rand(rng, 100, 50000));
    bal = round2(type === 'Credit' ? bal + amt : Math.max(1000, bal - amt));
    rows.push([`TXN${String(i).padStart(6, '0')}`, isoDate(rng), `ACC${randInt(rng, 100000, 999999)}`, name(rng), type, amt, bal, pick(rng, branches), pick(rng, ['UPI','NEFT','IMPS','Card','Cheque'])]);
  }
  return makeDataset('banking', 'Bank Transactions', 'Banking',
    ['Txn ID','Date','Account No','Customer','Type','Amount','Balance','Branch','Mode'], rows);
}

// ---------- 6. Attendance ----------
function genAttendance(rng) {
  const rows = [];
  const emps = [];
  for (let i = 1; i <= 40; i++) emps.push([`EMP${String(i).padStart(4, '0')}`, name(rng)]);
  const dates = [];
  for (let m = 1; m <= 6; m++) for (let d = 1; d <= 20; d++) dates.push(`2024-0${m}-${String(d).padStart(2, '0')}`);
  for (const dt of dates) {
    for (const [id, nm] of emps) {
      const r = rng();
      const status = r < 0.85 ? 'Present' : r < 0.93 ? 'Absent' : 'Half Day';
      rows.push([id, nm, dt, status, status === 'Absent' ? '-' : `09:${String(randInt(rng,0,30)).padStart(2,'0')}`, status === 'Absent' ? '-' : `18:${String(randInt(rng,0,30)).padStart(2,'0')}`]);
    }
  }
  return makeDataset('attendance', 'Employee Attendance', 'Attendance',
    ['Emp ID','Name','Date','Status','Check In','Check Out'], rows);
}

// ---------- 7. Expenses ----------
function genExpenses(rng) {
  const rows = [];
  const cats = ['Travel','Food','Office Supplies','Software','Rent','Utilities','Marketing','Training','Misc'];
  const depts = DEPTS;
  const vendors = ['VendorA','VendorB','VendorC','Amazon','Flipkart','LocalSupplier','CloudHost','Telco'];
  for (let i = 0; i < 300; i++) {
    rows.push([isoDate(rng), pick(rng, cats), pick(rng, depts), round2(rand(rng, 50, 75000)), pick(rng, vendors), pick(rng, ['UPI','Card','Cash','NEFT']), pick(rng, ['ProjAlpha','ProjBeta','ProjGamma','Overhead']), name(rng)]);
  }
  return makeDataset('expenses', 'Company Expenses', 'Expenses',
    ['Date','Category','Department','Amount','Vendor','Payment Mode','Project','Approved By'], rows);
}

// ---------- 8. Products ----------
function genProducts(rng) {
  const rows = [];
  const cats = CATEGORIES;
  const suppliers = ['SuppA','SuppB','SuppC','SuppD'];
  for (let i = 1; i <= 120; i++) {
    const price = round2(rand(rng, 99, 15000));
    const cost = round2(price * rand(rng, 0.4, 0.75));
    rows.push([`PRD${String(i).padStart(4, '0')}`, `${pick(rng,['Pro','Max','Lite','Ultra','Eco'])} ${pick(rng,['Widget','Gadget','Tool','Kit','Set'])} ${randInt(rng,100,999)}`, pick(rng, cats), price, cost, pick(rng, suppliers), randInt(rng, 0, 300), randInt(rng, 0, 2000)]);
  }
  return makeDataset('products', 'Product Catalog', 'Products',
    ['Product ID','Name','Category','Price','Cost','Supplier','Stock','Units Sold'], rows);
}

// ---------- 9. Orders ----------
function genOrders(rng) {
  const rows = [];
  const statuses = ['Pending','Processing','Shipped','Delivered','Cancelled','Returned'];
  const regions = REGIONS;
  const reps = ['RepA','RepB','RepC','RepD','RepE'];
  let oid = 5000;
  for (let i = 0; i < 350; i++) {
    const od = isoDate(rng);
    const ship = rng() < 0.7 ? isoDate(rng) : '-';
    rows.push([`ORD${oid++}`, `C${randInt(rng,1,200)}`, od, isoDate(rng), ship, pick(rng, statuses), round2(rand(rng, 200, 50000)), pick(rng, regions), pick(rng, reps)]);
  }
  return makeDataset('orders', 'Customer Orders', 'Orders',
    ['Order ID','Customer ID','Order Date','Required Date','Shipped Date','Status','Amount','Region','Sales Rep'], rows);
}

// ---------- 10. Customers ----------
function genCustomers(rng) {
  const rows = [];
  const segments = ['Enterprise','SMB','Consumer','Startup'];
  for (let i = 1; i <= 200; i++) {
    rows.push([`C${i}`, name(rng), `${name(rng).toLowerCase().replace(/ /g,'.')}@email.com`, `+91${randInt(rng,6000000000,9999999999)}`, pick(rng, CITIES), pick(rng, segments), isoDate(rng, 2020, 2024), round2(rand(rng, 1000, 500000))]);
  }
  return makeDataset('customers', 'Customer Database', 'Customers',
    ['Customer ID','Name','Email','Phone','City','Segment','Signup Date','Lifetime Value'], rows);
}

// ---------- 11. Salary ----------
function genSalary(rng) {
  const rows = [];
  const emps = [];
  for (let i = 1; i <= 20; i++) emps.push([`EMP${String(i).padStart(4,'0')}`, name(rng)]);
  for (let m = 1; m <= 12; m++) {
    for (const [id, nm] of emps) {
      const basic = randInt(rng, 30000, 100000);
      const da = round2(basic * 0.3), hra = round2(basic * 0.2), pf = round2(Math.min(basic*0.12,1800));
      const tds = round2((basic+da+hra) * rand(rng,0.05,0.15));
      const net = round2(basic+da+hra-pf-tds);
      rows.push([id, nm, `2024-${String(m).padStart(2,'0')}`, basic, da, hra, pf, tds, net]);
    }
  }
  return makeDataset('salary', 'Monthly Payroll', 'Salary',
    ['Emp ID','Name','Month','Basic','DA','HRA','PF','TDS','Net Salary'], rows);
}

// ---------- 12. Regional ----------
function genRegional(rng) {
  const rows = [];
  const products = ['Widget A','Widget B','Gadget C','Tool D','Kit E'];
  for (const r of REGIONS) for (const p of products) for (const q of QUARTERS) {
    rows.push([r, p, q, randInt(rng, 50, 2000), round2(rand(rng, 50000, 2000000))]);
  }
  return makeDataset('regional', 'Regional Sales Summary', 'Regional',
    ['Region','Product','Quarter','Units','Revenue'], rows);
}

// ---------- 13. Revenue ----------
function genRevenue(rng) {
  const rows = [];
  const lines = ['Electronics','Apparel','Grocery','Home','Beauty'];
  for (let m = 1; m <= 12; m++) for (const l of lines) {
    rows.push([`2024-${String(m).padStart(2,'0')}`, l, round2(rand(rng, 100000, 3000000)), randInt(rng, 500, 15000), round2(rand(rng, 0, 50000))]);
  }
  return makeDataset('revenue', 'Monthly Revenue', 'Revenue',
    ['Month','Product Line','Revenue','Units','Returns'], rows);
}

// ---------- 14. Projects ----------
function genProjects(rng) {
  const rows = [];
  const statuses = ['On Track','At Risk','Delayed','Completed'];
  const depts = DEPTS;
  for (let i = 1; i <= 60; i++) {
    const budget = randInt(rng, 50000, 5000000);
    const spent = round2(budget * rand(rng, 0.3, 1.4));
    rows.push([`PRJ${String(i).padStart(3,'0')}`, `${pick(rng,['Alpha','Beta','Gamma','Delta','Omega'])} ${pick(rng,['Project','Initiative','Rollout','Launch'])} ${i}`, name(rng), pick(rng, depts), budget, spent, isoDate(rng,2023,2024), isoDate(rng,2024,2025), pick(rng,statuses)]);
  }
  return makeDataset('projects', 'Project Portfolio', 'Projects',
    ['Project ID','Name','Manager','Department','Budget','Spent','Start Date','End Date','Status'], rows);
}

// ---------- 15. Leads ----------
function genLeads(rng) {
  const rows = [];
  const sources = ['Website','Referral','Cold Call','Campaign','Partner','Social'];
  const statuses = ['New','Contacted','Qualified','Proposal','Negotiation','Won','Lost'];
  const owners = ['Alice','Bob','Carol','Dave','Eve'];
  for (let i = 1; i <= 250; i++) {
    rows.push([`LD${String(i).padStart(4,'0')}`, name(rng), `${pick(rng,['Acme','Globex','Initech','Umbrella','Stark','Wayne'])} ${pick(rng,['Corp','Inc','LLC','Ltd','Pvt'])}`, pick(rng,sources), randInt(rng,1,100), pick(rng,statuses), pick(rng,owners), isoDate(rng,2023,2024)]);
  }
  return makeDataset('leads', 'Sales Leads', 'Leads',
    ['Lead ID','Name','Company','Source','Score','Status','Owner','Date'], rows);
}

// ---------- 16. Web Analytics ----------
function genWeb(rng) {
  const rows = [];
  const pages = ['/','/products','/pricing','/about','/contact','/blog','/signup'];
  let d = new Date('2024-01-01');
  for (let i = 0; i < 180; i++) {
    const dt = d.toISOString().slice(0,10); d.setDate(d.getDate()+1);
    const visitors = randInt(rng, 200, 5000);
    const conv = Math.round(visitors * rand(rng, 0.01, 0.08));
    rows.push([dt, pick(rng,pages), visitors, conv, round2(conv*rand(rng,20,200)), round2(rand(rng,20,80))]);
  }
  return makeDataset('web', 'Website Analytics', 'Web',
    ['Date','Page','Visitors','Conversions','Revenue','Bounce Rate %'], rows);
}

// ---------- 17. Hiring ----------
function genHiring(rng) {
  const rows = [];
  const roles = ['Software Engineer','Data Analyst','Product Manager','Designer','DevOps','QA Engineer','Sales Exec','HR Exec'];
  const statuses = ['Applied','Screening','Interview','Offer','Hired','Rejected'];
  for (let i = 1; i <= 150; i++) {
    rows.push([`CAND${String(i).padStart(4,'0')}`, name(rng), pick(rng,roles), randInt(rng,0,15), randInt(rng,200000,3000000), randInt(rng,40,98), pick(rng,statuses), pick(rng,CITIES)]);
  }
  return makeDataset('hiring', 'Recruitment Pipeline', 'Hiring',
    ['Candidate ID','Name','Role','Experience (Yrs)','Expected CTC','Interview Score','Status','City'], rows);
}

// ---------- 18. Library ----------
function genLibrary(rng) {
  const rows = [];
  const genres = ['Fiction','Non-Fiction','Science','History','Self-Help','Business','Tech','Children'];
  const authors = ['AuthorA','AuthorB','AuthorC','AuthorD','AuthorE','AuthorF','AuthorG','AuthorH'];
  const members = ['MEM001','MEM002','MEM003','MEM004','MEM005','MEM006','MEM007','MEM008','MEM009','MEM010'];
  for (let i = 1; i <= 200; i++) {
    const issued = rng() < 0.7;
    const issue = isoDate(rng,2023,2024);
    const due = issued ? isoDate(rng,2024,2024) : '-';
    const fine = issued && rng()<0.3 ? round2(rand(rng,10,500)) : 0;
    rows.push([`BK${String(i).padStart(4,'0')}`, `${pick(rng,['The','A','An'])} ${pick(rng,['Great','Silent','Hidden','Lost','Final','Digital'])} ${pick(rng,['Tale','Journey','Code','Path','Story','World'])}`, pick(rng,authors), pick(rng,genres), issued?pick(rng,members):'-', issued?issue:'-', due, fine]);
  }
  return makeDataset('library', 'Library Circulation', 'Library',
    ['Book ID','Title','Author','Genre','Issued To','Issue Date','Due Date','Fine'], rows);
}

// ---------- 19. Logistics ----------
function genLogistics(rng) {
  const rows = [];
  const origins = ['Mumbai','Delhi','Bengaluru','Chennai','Kolkata','Hyderabad'];
  const dests = ['Pune','Jaipur','Goa','Indore','Lucknow','Patna','Bhopal','Nagpur'];
  const carriers = ['DelExpress','SpeedPost','BlueDart','DTDC','XpressBees'];
  const statuses = ['In Transit','Delivered','Delayed','Cancelled','Out for Delivery'];
  for (let i = 1; i <= 220; i++) {
    rows.push([`SHP${String(i).padStart(5,'0')}`, pick(rng,origins), pick(rng,dests), pick(rng,carriers), round2(rand(rng,0.5,50)), round2(rand(rng,100,5000)), pick(rng,statuses), randInt(rng,1,10)]);
  }
  return makeDataset('logistics', 'Shipment Tracking', 'Logistics',
    ['Shipment ID','Origin','Destination','Carrier','Weight (kg)','Freight','Status','Delivery Days'], rows);
}

// ---------- 20. Exam Results ----------
function genResults(rng) {
  const rows = [];
  const subjects = ['Physics','Chemistry','Maths','Computer','English','Physical Ed'];
  for (let i = 1; i <= 150; i++) {
    const marks = subjects.map(() => randInt(rng, 20, 100));
    const total = marks.reduce((a,b)=>a+b,0);
    const pct = round2(total/6);
    const grade = pct>=90?'A+':pct>=80?'A':pct>=70?'B':pct>=60?'C':pct>=50?'D':'F';
    rows.push([`R${String(i).padStart(4,'0')}`, name(rng), ...marks, total, pct, grade, randInt(rng,60,100), pick(rng,CITIES)]);
  }
  return makeDataset('results', 'Exam Results', 'Results',
    ['Roll No','Name','Physics','Chemistry','Maths','Computer','English','Physical Ed','Total','Percentage','Grade','Attendance %','City'], rows);
}

const GENERATORS = [genSales,genEmployees,genInventory,genStudents,genBanking,genAttendance,genExpenses,genProducts,genOrders,genCustomers,genSalary,genRegional,genRevenue,genProjects,genLeads,genWeb,genHiring,genLibrary,genLogistics,genResults];

async function generateAll(outDir) {
  const { db: database } = require('../server/db');
  const path = require('path');
  const fs = require('fs');
  fs.mkdirSync(outDir, { recursive: true });
  const result = [];
  for (let idx = 0; idx < GENERATORS.length; idx++) {
    const rng = mulberry32(1000 + idx * 77);
    const ds = GENERATORS[idx](rng);
    const wb = new (require('exceljs').Workbook)();
    const ws = wb.addWorksheet(ds.sheet);
    ws.addRow(ds.headers);
    ws.getRow(1).font = { bold: true };
    ds.rows.forEach(r => ws.addRow(r));
    const filename = `ds_${ds.key}_${Date.now()}_${idx}.xlsx`;
    const filepath = path.join(outDir, filename);
    await wb.xlsx.writeFile(filepath);
    const info = database.prepare('INSERT INTO datasets (name, filename, original_name, row_count) VALUES (?,?,?,?)')
      .run(ds.name, filename, `${ds.name}.xlsx`, ds.rows.length);
    result.push({ ...ds, id: info.lastInsertRowid, filepath });
  }
  return result;
}

module.exports = { generateAll, colLetter };
