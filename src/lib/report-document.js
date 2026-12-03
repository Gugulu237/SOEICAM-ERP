// One immutable report snapshot feeds both the print view and the Excel workbook.
// Strings are always inline text cells, including user input beginning with '='.
const encoder = new TextEncoder();
const clean = value => String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');
export const escapeReportText = value => clean(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
export function reportSnapshot(report) {
  if (!report?.title || !Array.isArray(report.sections) || !report.sections.length) throw new Error('No report is available to export.');
  const snapshot = structuredClone({ ...report, generatedAt: report.generatedAt || new Date().toISOString() });
  for (const section of snapshot.sections) {
    if (!section.columns?.length || !Array.isArray(section.rows)) throw new Error('Invalid report section.');
    if (section.columns.length > 16384) throw new Error('This report exceeds the Excel column limit. Narrow the report filters.');
    for (const row of [...section.rows, ...(section.totals || [])]) {
      if (!Array.isArray(row) || row.length > section.columns.length) throw new Error('Invalid report row.');
      for (const value of row) {
        if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('A report value is invalid. Review the source data.');
        if (value != null && !['string','number','boolean'].includes(typeof value)) throw new Error('Report cells must contain text or numbers.');
        if (clean(value).length > 32767) throw new Error('A report cell exceeds the Excel text limit.');
      }
    }
  }
  return snapshot;
}
function calendarSerial(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const instant = new Date(value + 'T00:00:00Z');
  if (Number.isNaN(instant.getTime()) || instant.toISOString().slice(0, 10) !== value || value < '1900-01-01') return null;
  // Excel reserves serial 60 for the fictitious 29 February 1900.
  return instant.getTime() / 86400000 + (value < '1900-03-01' ? 25568 : 25569);
}
function periodFor(report) {
  if (report.period) return report.period;
  const meta = new Map(report.metadata || []);
  const asOf = meta.get('As at') || meta.get('As of') || meta.get('Au');
  if (calendarSerial(asOf) !== null) return {to: asOf};
  const from = meta.get('From') || meta.get('Du'), to = meta.get('To') || meta.get('Au');
  return from || to ? {from, to} : null;
}
export function reportFilename(report, extension) {
  const title = clean(report.title).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 96) || 'report';
  const period = periodFor(report);
  const from = calendarSerial(period?.from) !== null ? period.from : '';
  const to = calendarSerial(period?.to) !== null ? period.to : '';
  const scope = from && to ? (from === to ? from : from + '_to_' + to)
    : from ? 'from_' + from : to ? 'through_' + to : period ? 'all-dates' : report.generatedAt.slice(0, 10);
  return title + '-' + scope + '.' + extension;
}
const columnLabel = column => typeof column === 'string' ? column : column.label;
const display = (value, column) => typeof value === 'number'
  ? new Intl.NumberFormat('en-CM', {maximumFractionDigits: column?.type === 'money' ? 2 : 10, minimumFractionDigits: column?.type === 'money' ? 2 : 0}).format(value)
  : String(value ?? '');
export function reportPrintHtml(input) {
  const r = reportSnapshot(input), e = escapeReportText;
  const rows = (data, columns, tag='td') => data.map(row => `<tr>${columns.map((column,i) => `<${tag} class="${typeof row[i] === 'number'?'number':''}">${e(display(row[i],column))}</${tag}>`).join('')}</tr>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${e(reportFilename(r,'pdf'))}</title><style>
  @page{size:A4 landscape;margin:14mm}*{box-sizing:border-box}body{font:11px Arial,sans-serif;color:#172033;margin:24px}h1{font-size:22px;margin:8px 0}h2{font-size:15px;margin:24px 0 8px}header{border-bottom:2px solid #172033;padding-bottom:12px}p{margin:6px 0}dl{display:flex;gap:8px 24px;flex-wrap:wrap}dl div{display:flex;gap:6px}dt{font-weight:bold}dd{margin:0}table{border-collapse:collapse;width:100%;table-layout:auto}th,td{padding:6px;border:1px solid #cbd5e1;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{background:#eef2f6}thead{display:table-header-group}tfoot{display:table-row-group;font-weight:bold;background:#f8fafc}tr{break-inside:avoid}.number{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.notes{padding:10px;border-left:3px solid #475569;background:#fffbeb;white-space:pre-wrap}footer{margin-top:18px;color:#475569}.toolbar{position:sticky;top:0;background:white;padding:12px 0}button{padding:8px 16px;cursor:pointer}@media print{body{margin:0}.toolbar{display:none}}
  </style></head><body><div class="toolbar"><button id="report-print" type="button">Print / save PDF</button></div><header><p>${e(r.company || 'SOEICAM')}</p><h1>${e(r.title)}</h1>${r.subtitle?`<p>${e(r.subtitle)}</p>`:''}<dl>${[...(r.metadata||[]),['Currency','XAF'],['Generated',r.generatedAt]].map(([k,v])=>`<div><dt>${e(k)}:</dt><dd>${e(v)}</dd></div>`).join('')}</dl></header>${r.notes?.length?`<div class="notes">${r.notes.map(e).join('<br>')}</div>`:''}${r.sections.map(s=>`<section><h2>${e(s.title||r.title)}</h2><table><thead><tr>${s.columns.map(c=>`<th scope="col">${e(columnLabel(c))}</th>`).join('')}</tr></thead><tbody>${rows(s.rows,s.columns)}${!s.rows.length?`<tr><td colspan="${s.columns.length}">No records</td></tr>`:''}</tbody>${s.totals?.length?`<tfoot>${rows(s.totals,s.columns)}</tfoot>`:''}</table><p>${s.rows.length} records</p></section>`).join('')}<footer>Report snapshot · ${e(r.generatedAt)}</footer></body></html>`;
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) { crc ^= byte; for (let i=0;i<8;i++) crc = (crc>>>1) ^ (crc&1 ? 0xedb88320 : 0); }
  return (crc ^ 0xffffffff) >>> 0;
}
function join(parts) { const out = new Uint8Array(parts.reduce((n,p)=>n+p.length,0)); let offset=0; for(const p of parts){out.set(p,offset);offset+=p.length;} return out; }
// ZIP STORE keeps this small exporter dependency-free and loads only on demand.
function zip(files) {
  const local=[], central=[]; let offset=0;
  for (const [name, xml] of files) {
    const path=encoder.encode(name), data=encoder.encode(xml), crc=crc32(data);
    const header=new Uint8Array(30), h=new DataView(header.buffer);
    h.setUint32(0,0x04034b50,true);h.setUint16(4,20,true);h.setUint16(6,0x800,true);h.setUint16(12,33,true);h.setUint32(14,crc,true);h.setUint32(18,data.length,true);h.setUint32(22,data.length,true);h.setUint16(26,path.length,true);
    local.push(header,path,data);
    const directory=new Uint8Array(46), d=new DataView(directory.buffer);
    d.setUint32(0,0x02014b50,true);d.setUint16(4,20,true);d.setUint16(6,20,true);d.setUint16(8,0x800,true);d.setUint16(14,33,true);d.setUint32(16,crc,true);d.setUint32(20,data.length,true);d.setUint32(24,data.length,true);d.setUint16(28,path.length,true);d.setUint32(42,offset,true);
    central.push(directory,path);offset+=header.length+path.length+data.length;
  }
  const directory=join(central), end=new Uint8Array(22), d=new DataView(end.buffer);
  if (offset+directory.length>0xffffffff || files.length>65535) throw new Error('The workbook is too large. Narrow the report filters.');
  d.setUint32(0,0x06054b50,true);d.setUint16(8,files.length,true);d.setUint16(10,files.length,true);d.setUint32(12,directory.length,true);d.setUint32(16,offset,true);
  return join([...local,directory,end]);
}
function colName(index) { let name=''; for(index++;index;index=Math.floor((index-1)/26)) name=String.fromCharCode(65+(index-1)%26)+name; return name; }
const xmlHead='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const spreadsheetNS='http://schemas.openxmlformats.org/spreadsheetml/2006/main';

const identityLabel = value => value;
const excelStyles = ['plain','brand','title','scope','header','metadata','note'];
const dataRoles = ['data','section','subtotal','total'];
const dataTypes = ['text','number','money','date'];
function workbookStyles() {
  const font = (size, color, bold=false) => `<font>${bold?'<b/>':''}<sz val="${size}"/><color rgb="FF${color}"/><name val="Calibri"/></font>`;
  const fill = color => `<fill><patternFill patternType="solid"><fgColor rgb="FF${color}"/><bgColor indexed="64"/></patternFill></fill>`;
  const format = (fontId, fillId, horizontal='left', numFmtId=0, wrap=true) => `<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1" applyNumberFormat="1"><alignment horizontal="${horizontal}" vertical="center" wrapText="${wrap?1:0}"/></xf>`;
  const fonts = [font(11,'172B39'),font(10,'16645B',true),font(17,'173849',true),font(11,'FFFFFF',true),font(11,'173849',true),font(10,'425563')];
  const fills = ['<fill><patternFill patternType="none"/></fill>','<fill><patternFill patternType="gray125"/></fill>',...['185A54','E5F0EE','D1E5E0','F1F5F8','224254'].map(fill)];
  const formats = [format(0,0),format(1,0),format(2,0),format(5,0),format(3,2),format(4,5),format(5,0)];
  const roleStyles = [[0,0],[4,5],[4,3],[3,6]];
  for (const [fontId, fillId] of roleStyles) {
    // Negative totals retain the white type on the dark total band.
    [49,165,fillId===6?167:164,166].forEach((numFmtId,index) => formats.push(format(fontId,fillId,index===0?'left':'right',numFmtId,index===0)));
  }
  return xmlHead+`<styleSheet xmlns="${spreadsheetNS}"><numFmts count="4"><numFmt numFmtId="164" formatCode="#,##0.00;[Red](#,##0.00);0.00"/><numFmt numFmtId="165" formatCode="#,##0.##########"/><numFmt numFmtId="166" formatCode="dd mmm yyyy"/><numFmt numFmtId="167" formatCode="#,##0.00;(#,##0.00);0.00"/></numFmts><fonts count="${fonts.length}">${fonts.join('')}</fonts><fills count="${fills.length}">${fills.join('')}</fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${formats.length}">${formats.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
}

const sheetName = (title, used, fallback) => {
  let base = clean(title).replace(/[\\/?*\[\]:]/g,' ').trim().replace(/^'+|'+$/g,'').trim().slice(0,31).replace(/'+$/,'') || fallback;
  if (base.toLowerCase() === 'history') base += ' 1';
  let name = base, index = 1;
  while (used.has(name.toLowerCase())) {
    const suffix = ' ('+(++index)+')';
    name = base.slice(0,31-suffix.length) + suffix;
  }
  used.add(name.toLowerCase());
  return name;
};
function xmlCell(ref, value, style) {
  if (value == null || value === '') return `<c r="${ref}" s="${style}"/>`;
  if (typeof value === 'number') return `<c r="${ref}" s="${style}"><v>${value}</v></c>`;
  if (typeof value === 'boolean') return `<c r="${ref}" s="${style}" t="b"><v>${value?1:0}</v></c>`;
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeReportText(value)}</t></is></c>`;
}
const legacyDateLabels = /^(date|entry date|invoice date|due date|payment date|expiry|acquisition date|date d’échéance|échéance)$/i;
function workbookSheet(report, section, index, used, t) {
  const name = sheetName(t(section.title || report.title),used,t('Report')+' '+(index+1));
  const labels = section.columns.map(column => t(columnLabel(column)));
  const dateColumns = section.columns.map(c => c.type === 'date' || (!c.type && legacyDateLabels.test(columnLabel(c))));
  const widths = section.columns.map((column, i) => {
    if (Number.isFinite(column.width)) return Math.max(9,Math.min(85,column.width));
    if (dateColumns[i]) return Math.min(42, Math.max(16,labels[i].length+4));
    if (column.type==='money' || column.type==='number') return Math.min(34,Math.max(18,labels[i].length+4));
    let longest = Math.min(48, labels[i].length + 5);
    for (const row of section.rows.slice(0,500)) longest = Math.max(longest, Math.min(52,clean(row[i]).length+3));
    return Math.max(i===0 && section.columns.length<3 ? 26 : 13, longest);
  });
  const count = widths.length, lastCol = colName(count-1);
  const totalWidth = widths.reduce((sum,width)=>sum+width,0);
  const rows = [], merges = [];
  const lineCount = (value, width) => clean(value).split('\n').reduce((n,line)=>n+Math.max(1,Math.ceil(line.length/Math.max(1,width-2))),0);
  function append(cells,height) {
    rows.push(`<row r="${rows.length+1}" ht="${Math.min(409,height)}" customHeight="1">${cells}</row>`);
  }
  function band(value,role,height) {
    const n=rows.length+1;
    if (count>1) merges.push(`<mergeCell ref="A${n}:${lastCol}${n}"/>`);
    append(xmlCell('A'+n,value,excelStyles.indexOf(role)),Math.max(height,15*lineCount(value,totalWidth)+5));
  }
  const period = periodFor(report);
  const bounds = [period?.from,period?.to].filter(v=>calendarSerial(v)!==null);
  const scope = bounds.length===2 ? bounds.join(' – ') : bounds.length ? (period.from?t('From'):t('Through'))+' '+bounds[0] : period ? t('All dates') : '';
  band([report.company||'SOEICAM', report.currency||'XAF'].join('   ·   '),'brand',20);
  band(t(report.title),'title',29);
  band([name!==t(report.title)?t(section.title||name):'',scope].filter(Boolean).join('   ·   ') || t('Report'),'scope',21);
  if (report.subtitle) band(report.subtitle,'scope',20);
  const scopeKeys = ['Account','Customer','Supplier','Status','Search'].flatMap(key=>[key,t(key)]);
  const selection = (report.metadata||[]).filter(([key,value])=>scopeKeys.includes(key) && value && clean(value).length<=75).slice(0,3);
  if (selection.length) band(selection.map(([key,value])=>t(key)+': '+value).join('   ·   '),'scope',20);
  if (index===0 && report.workbookNotice) band(report.workbookNotice,'metadata',24);
  const headerRow=rows.length+1;
  append(labels.map((label,i)=>xmlCell(colName(i)+headerRow,label,excelStyles.indexOf('header'))).join(''),
    Math.max(28,...labels.map((label,i)=>lineCount(label,widths[i])*15+6)));
  function dataRow(values,role) {
    const rowNo=rows.length+1, roleIndex=Math.max(0,dataRoles.indexOf(role));
    let height=21;
    const cells=section.columns.map((column,i)=>{
      let value=values[i], type='text';
      if (dateColumns[i] && calendarSerial(value)!==null) {value=calendarSerial(value);type='date';}
      else if (typeof value==='number') type=column.type==='money'?'money':'number';
      else if (value!=null) height=Math.max(height,lineCount(value,widths[i])*15+5);
      return xmlCell(colName(i)+rowNo,value,excelStyles.length+roleIndex*dataTypes.length+dataTypes.indexOf(type));
    });
    append(cells.join(''),height);
  }
  section.rows.forEach((row,i)=>dataRow(row,section.rowKinds?.[i]||'data'));
  const endRow=rows.length;
  if (!section.rows.length) band(t('No records'),'note',22);
  (section.totals||[]).forEach(row=>dataRow(row,'total'));
  append('',8);
  band(t('Report details'),'metadata',22);
  for (const [label,value] of report.metadata||[]) band(t(label)+': '+(value??''),'note',18);
  for (const note of report.notes||[]) band(note,'note',18);
  band(t('Generated')+': '+report.generatedAt,'note',18);
  if (rows.length>1048576) throw new Error('This report exceeds the Excel row limit. Narrow the report filters.');
  const columns=widths.map((width,i)=>`<col min="${i+1}" max="${i+1}" width="${width}" customWidth="1"/>`).join('');
  const filter=section.filter!==false && section.rows.length ? `<autoFilter ref="A${headerRow}:${lastCol}${endRow}"/>` : '';
  const xml=xmlHead+`<worksheet xmlns="${spreadsheetNS}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${lastCol}${rows.length}"/><sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane ySplit="${headerRow}" topLeftCell="A${headerRow+1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${headerRow+1}" sqref="A${headerRow+1}"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="16"/><cols>${columns}</cols><sheetData>${rows.join('')}</sheetData>${filter}${merges.length?`<mergeCells count="${merges.length}">${merges.join('')}</mergeCells>`:''}<pageMargins left="0.3" right="0.3" top="0.5" bottom="0.5" header="0.2" footer="0.2"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>&amp;L${escapeReportText((report.company||'SOEICAM').replace(/&/g,'&&'))}&amp;R&amp;P / &amp;N</oddFooter></headerFooter></worksheet>`;
  return {name,xml,headerRow};
}
export function reportWorkbook(input, {translate = identityLabel} = {}) {
  const source = input?.workbookSections ? {...input, sections:input.workbookSections} : input;
  const r = reportSnapshot(source), used = new Set(), e = escapeReportText;
  const sheets = r.sections.map((section,i)=>workbookSheet(r,section,i,used,translate));
  const files=[
    ['[Content_Types].xml',xmlHead+`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels',xmlHead+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/workbook.xml',xmlHead+`<workbook xmlns="${spreadsheetNS}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s,i)=>`<sheet name="${e(s.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets><definedNames>${sheets.map((s,i)=>`<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${e(s.name.replace(/'/g,"''"))}'!$${s.headerRow}:$${s.headerRow}</definedName>`).join('')}</definedNames></workbook>`],
    ['xl/_rels/workbook.xml.rels',xmlHead+`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_,i)=>`<Relationship Id="rId${i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml',workbookStyles()],
    ...sheets.map((s,i)=>[`xl/worksheets/sheet${i+1}.xml`,s.xml]),
  ];
  return zip(files);
}
export function downloadWorkbook(report, options) {
  const r=reportSnapshot(report), url=URL.createObjectURL(new Blob([reportWorkbook(r, options)],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
  const link=document.createElement('a');link.href=url;link.download=reportFilename(r,'xlsx');document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
export function showPrintReport(popup, report) {
  if(!popup || popup.closed) throw new Error('Allow pop-ups to open the printable report.');
  popup.document.open();popup.document.write(reportPrintHtml(report));popup.document.close();
  const print=()=>{popup.focus();popup.print();};
  popup.document.getElementById('report-print')?.addEventListener('click',print);
  popup.requestAnimationFrame(()=>popup.requestAnimationFrame(print));
}
