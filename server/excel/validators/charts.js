const { getZip } = require('../workbook');

// config.charts: [{ type?: 'column'|'bar'|'line'|'pie'|'doughnut'|'area'|'scatter',
//                    sheet?, sourceRange?: 'Sheet1!$A$1:$B$10', titleContains?, minCount? }]
// Validates xl/charts/chartN.xml inside the xlsx.

const TYPE_MAP = {
  column: 'barChart', bar: 'barChart', // barChart with barDir=bar is "bar"
  line: 'lineChart', pie: 'pieChart', doughnut: 'doughnutChart',
  area: 'areaChart', scatter: 'scatterChart',
};

async function validate(ctx) {
  const list = ctx.config.charts || [];
  if (!list.length) return;
  const zip = await getZip(ctx.buffer);
  const chartFiles = Object.keys(zip.files).filter(n => /^xl\/charts\/chart\d+\.xml$/.test(n));
  if (!chartFiles.length) {
    for (const c of list) ctx.push({ name: `Chart ${c.type || ''}`, status: 'fail', expected: 'chart present', actual: 'no charts found', message: 'No chart found in workbook' });
    return;
  }
  const charts = [];
  for (const f of chartFiles) {
    const xml = await zip.file(f).async('string');
    charts.push({ file: f, xml });
  }

  for (const c of list) {
    const wantType = c.type ? TYPE_MAP[String(c.type).toLowerCase()] : null;
    const label = `Chart type=${c.type || 'any'}`;
    let matched = null;
    for (const ch of charts) {
      let typeOk = true;
      if (wantType === 'barChart') {
        // distinguish column vs bar via barDir
        const isBarDir = /<c:barDir val="bar"\/>/.test(ch.xml);
        typeOk = c.type === 'bar' ? isBarDir : !isBarDir;
      } else if (wantType) {
        typeOk = ch.xml.includes(`<c:${wantType}`) || ch.xml.includes(`<${wantType}`);
      }
      if (!typeOk) continue;
      if (c.sourceRange) {
        const rng = c.sourceRange.replace(/\$/g, '').replace(/^'([^']+)'!/, '$1!');
        // check series formula references contain the range
        const refs = [...ch.xml.matchAll(/<c:f>([^<]+)<\/c:f>/g)].map(m => m[1]);
        const rngNoSheet = rng.split('!')[1] || rng;
        const sheet = rng.split('!')[0];
        const refOk = refs.some(r => {
          const rr = r.replace(/\$/g, '');
          return rr.toUpperCase().includes(rngNoSheet.toUpperCase()) ||
                 (rr.toUpperCase().startsWith(sheet.toUpperCase() + '!') && rr.toUpperCase().includes(rngNoSheet.toUpperCase()));
        });
        if (!refOk) continue;
      }
      matched = ch; break;
    }
    ctx.push({
      name: label + (c.sourceRange ? ` src=${c.sourceRange}` : ''),
      status: matched ? 'pass' : 'fail',
      expected: `chart ${c.type || 'any'}${c.sourceRange ? ' using ' + c.sourceRange : ''}`,
      actual: matched ? matched.file : 'no matching chart',
      message: matched ? undefined : 'Required chart not found',
    });
  }
}

module.exports = validate;
