// Template coordinates use a 16:9 canvas. Emit editable DrawingML in a single batch per deck.
export type Slide = {
  title?: string; kicker?: string; subtitle?: string; source?: string; layout?: string;
  bullets?: string[]; headers?: string[]; sheet_chart?: unknown;
  table?: { headers?: string[]; rows?: string[][] };
  chart?: { kind?: string; unit?: string; items?: { label?: string; value?: number | string; note?: string }[] };
};
type SlideRequest = { row: Slide; page: number; theme: string; width?: number; height?: number };

function palette(theme: string) {
  switch(theme.toLowerCase()){
   case "midnight":
    return {Bg:"111218",Ink:"F5F6FA",Muted:"9DA4B8",Accent:"8B7BFF",Accent2:"34D3B3",Card:"1B1E2A",Border:"2D3246",AccentInk:"111218",HeaderFill:"242838",HeaderInk:"F5F6FA",Zebra:"161923",DisplayFace:"Microsoft YaHei"};
   case "violet":
    return {Bg:"F7F5FF",Ink:"1E1A2E",Muted:"68607C",Accent:"6D4AFF",Accent2:"0F8A6E",Card:"FFFFFF",Border:"E2D9F8",AccentInk:"FFFFFF",HeaderFill:"281F4A",HeaderInk:"FFFFFF",Zebra:"F2EEFE",DisplayFace:"Microsoft YaHei"};
   case "slate":
    return {Bg:"F6F6F3",Ink:"171716",Muted:"6E6D67",Accent:"E0532C",Accent2:"181817",Card:"FFFFFF",Border:"E2E1DA",AccentInk:"FFFFFF",HeaderFill:"181817",HeaderInk:"FFFFFF",Zebra:"F0EFEA",DisplayFace:"Microsoft YaHei"};
   case "ocean":
    return {Bg:"F8FAFC",Ink:"0F172A",Muted:"64748B",Accent:"0369A1",Accent2:"0D9488",Card:"FFFFFF",Border:"D7E2EE",AccentInk:"FFFFFF",HeaderFill:"0F172A",HeaderInk:"FFFFFF",Zebra:"F1F5F9",DisplayFace:"Microsoft YaHei"};
   case "paper":
    return {Bg:"FFFFFF",Ink:"111827",Muted:"64748B",Accent:"1D4ED8",Accent2:"0F766E",Card:"F5F7FA",Border:"E2E8F0",AccentInk:"FFFFFF",HeaderFill:"1E293B",HeaderInk:"FFFFFF",Zebra:"F8FAFC",DisplayFace:"Microsoft YaHei"};
   default: // editorial: preserves FFF9F0 + D95338 + SimSun display contract
    return {Bg:"FFF9F0",Ink:"221F1B",Muted:"706A5E",Accent:"D95338",Accent2:"237566",Card:"F5EEE2",Border:"E5DAC8",AccentInk:"FFFFFF",HeaderFill:"25231F",HeaderInk:"FFF9F0",Zebra:"EFE7DA",DisplayFace:"SimSun"};
  }
}

const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));
const twoDigits = (n: number) => String(n).padStart(2, '0');
const chartNumber = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 2 });

function splitLead(raw: string) {
  for (const separator of ['｜', '|', '：', ':']) {
    const i = raw.indexOf(separator);
    if (i < 2 || i > 24 || i >= raw.length - 2) continue;
    const head = raw.slice(0, i).trim(), body = raw.slice(i + 1).trim();
    if (head.length >= 2 && body.length >= 2) return [head, body];
    break;
  }
  return ['', raw];
}

// Match the original renderer's UTF-16 width accounting and paragraph spacing.
function fit(text: string, width: number, height: number, preferred: number, minimum: number) {
  if (!text) return preferred;
  const widths = text.replaceAll('\r\n', '\n').split('\n').map(line => {
    let units = 0;
    for (let i = 0; i < line.length; i++) units += line.charCodeAt(i) > 255 ? 1 : 0.56;
    return Math.max(1, units);
  });
  for (let size = preferred; size >= Math.min(minimum, preferred); size--) {
    const cols = Math.max(1, width * 72 / (size * 1.02));
    const lines = widths.reduce((n, w) => n + Math.ceil(w / cols), 0);
    const gaps = (widths.length - 1) * Math.max(2, size * 0.22);
    if (lines * size * (size >= 20 ? 1.18 : 1.12) + gaps <= height * 72) return size;
  }
  throw new Error('Slide copy is too dense for this layout. Shorten the title/body and put details in speaker notes.');
}

// Round halfway coordinates to even, as in the desktop OOXML writer.
function emu(inches: number) {
  const n = inches * 914400, floor = Math.floor(n);
  return n - floor === 0.5 && floor % 2 === 0 ? floor : Math.round(n);
}
function escapeText(s: string) {
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff\ud800-\udfff]/u.test(s)) throw new Error('Invalid XML character in slide text.');
  return s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('\r','&#xD;');
}
const paint = (color: string | null) => color ? '<a:solidFill><a:srgbClr val="' + color + '"/></a:solidFill>' : '<a:noFill/>';
function renderSlide({row, page, theme, width = 13.333333, height = 7.5}: SlideRequest) {
  const p = palette(theme ?? '');
  const title = String(row.title ?? '').trim(), kicker = String(row.kicker ?? '').trim();
  const subtitle = String(row.subtitle ?? '').trim(), source = String(row.source ?? '').trim();
  const bullets = (row.bullets ?? []).map(s => String(s ?? '')), headers = (row.headers ?? []).map(s => String(s ?? ''));
  const tableObj = row.table, chartObj = row.chart;
  let layout = String(row.layout ?? '').trim().toLowerCase();
  if (Object.hasOwn(row, 'sheet_chart')) layout = 'sheet_chart';
  if (!layout) layout = page === 1 ? 'cover' : tableObj ? 'table' : chartObj ? 'chart' : bullets.length >= 4 ? 'cards' : 'content';
  const sx = width / 13.333333, sy = height / 7.5;
  const shapes: string[] = [];

  function draw(name: string, geom: string, x: number, y: number, w: number, h: number,
                fill: string | null, border: string | null, body = '', isTitle = false) {
    const id = shapes.length + 2;
    // Names, geometry and color tokens come from the templates. User text enters only via escapeText.
    shapes.push(`<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr${body ? ' txBox="1"' : ''}/><p:nvPr>${isTitle ? '<p:ph type="title"/>' : ''}</p:nvPr></p:nvSpPr>` +
      `<p:spPr><a:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${Math.max(9144, emu(w))}" cy="${Math.max(9144, emu(h))}"/></a:xfrm>` +
      `<a:prstGeom prst="${geom}"><a:avLst/></a:prstGeom>${paint(fill)}<a:ln${border ? ' w="12700"' : ''}>${paint(border)}</a:ln></p:spPr>${body}</p:sp>`);
  }
  function box(name: string, geom: string, x: number, y: number, w: number, h: number, fill: string | null, border: string | null) {
    x = clamp(x, 0, 13.32);
    y = clamp(y, 0, 7.49);
    draw(name, geom, x*sx, y*sy, clamp(w, 0.02, 13.333333-x)*sx, clamp(h, 0.012, 7.5-y)*sy, fill, border);
  }
  function txt(name: string, value: string, x: number, y: number, w: number, h: number,
               sz: number, col: string, bold: boolean, isTitle: boolean, align: string, valign: string,
               fill: string | null, border: string | null, geom: string, px: number, py: number) {
    x = clamp(x, 0, 13.30);
    y = clamp(y, 0, 7.48);
    w = clamp(w, 0.1, 13.333333-x)*sx;
    h = clamp(h, 0.12, 7.5-y)*sy;
    px *= sx;
    py *= sy;
    const min = isTitle ? Math.min(sz, 20) : sz >= 16 ? 16 : 10;
    const size = fit(value, Math.max(0.2, w-2*px), Math.max(0.15, h-2*py), sz, min);
    const face = isTitle ? p.DisplayFace : 'Microsoft YaHei';
    const paragraphs = value.replaceAll('\r\n','\n').split('\n').map(line =>
      `<a:p><a:pPr${align === 'l' ? '' : ' algn="'+align+'"'}><a:lnSpc><a:spcPct val="${size >= 20 ? 116000 : 112000}"/></a:lnSpc>` +
      `<a:spcAft><a:spcPts val="${size >= 20 ? 450 : 300}"/></a:spcAft></a:pPr>` +
      `<a:r><a:rPr lang="zh-CN" sz="${size*100}" b="${bold ? 1 : 0}">${paint(col)}<a:latin typeface="${face}"/><a:ea typeface="${face}"/></a:rPr>` +
      `<a:t xml:space="preserve">${escapeText(line)}</a:t></a:r><a:endParaRPr sz="${size*100}"/></a:p>`).join('');
    const body = `<p:txBody><a:bodyPr wrap="square" anchor="${valign}" lIns="${emu(px)}" rIns="${emu(px)}" tIns="${emu(py)}" bIns="${emu(py)}"><a:normAutofit/></a:bodyPr><a:lstStyle/>${paragraphs}</p:txBody>`;
    draw(name, geom, x*sx, y*sy, w, h, fill, border, body, isTitle);
  }
  // Helper for consistent executive header on non-cover/section slides (Title emitted first so roundtrip title detection always finds it)
  const renderHeader=()=>{
    let y=0.48;
    const kickerY=y;
    if(kicker)y+=0.44;
    const titleH=!subtitle?0.78:0.66;
    txt("Title",title,0.82,y,11.68,titleH,30,p.Ink,true,true,"l","t",null,null,"rect",0,0);
    if(kicker){
      const pillW=clamp(kicker.length*0.17+0.55,1.2,4.2);
      txt("Kicker",kicker,0.82,kickerY,pillW,0.34,11,p.Accent,true,false,"l","ctr",p.Card,p.Border,"roundRect",0.12,0.02);
    }
    y+=titleH+0.04;
    if(subtitle){
      txt("Subtitle",subtitle,0.82,y,11.68,0.42,15,p.Muted,false,false,"l","t",null,null,"rect",0,0);
      y+=0.46;
    }
    box("Heading rule","rect",0.82,y,11.68,0.018,p.Border,null);
    box("Heading accent","rect",0.82,y,0.85,0.04,p.Accent,null);
    return y+0.26;
  };

  if(layout=="sheet_chart"){
    renderHeader();
  }else if(layout=="cover"){
    // Editorial architectural poster cover (emit Title as first text shape)
    box("Accent field","rect",9.65,0,3.683333,7.5,p.Accent,null);
    box("Inset field","roundRect",10.0,0.42,2.98,6.66,p.Card,null);
    box("Cover circle","ellipse",10.72,1.18,1.54,1.54,p.Accent,null);
    box("Cover mini bar1","roundRect",10.38,3.25,2.22,0.1,p.Border,null);
    box("Cover mini bar2","roundRect",10.38,3.52,1.56,0.1,p.Border,null);
    box("Cover mini bar3","roundRect",10.38,3.79,1.88,0.1,p.Border,null);

    const ty=1.45;
    txt("Title",title,0.82,ty,8.35,2.45,46,p.Ink,true,true,"l","ctr",null,null,"rect",0,0);
    if(kicker){
      const pw=clamp(kicker.length*0.18+0.6,1.3,4.8);
      txt("Cover kicker",kicker,0.82,ty-0.55,pw,0.38,12,p.Accent,true,false,"ctr","ctr",p.Card,p.Border,"roundRect",0.12,0.02);
    }
    box("Rule","roundRect",0.82,4.15,1.2,0.06,p.Accent,null);
    const subText=subtitle?subtitle:bullets.join("\n");
    if(subText)txt("Subtitle",subText,0.82,4.48,8.2,1.85,20,p.Muted,false,false,"l","t",null,null,"rect",0,0);
    txt("Cover number",twoDigits(page),10.72,1.18,1.54,1.54,38,p.AccentInk,true,false,"ctr","ctr",null,null,"rect",0,0);
    if(source)txt("Cover meta",source,10.24,5.95,2.5,0.82,11,p.Muted,false,false,"ctr","b",null,null,"rect",0,0);
  }else if(layout=="section"){
    box("Section panel","rect",0,0,4.25,7.5,p.Accent,null);
    box("Section badge","ellipse",1.12,1.72,2.0,2.0,p.Card,null);
    box("Section bar","roundRect",1.52,4.18,1.2,0.06,p.AccentInk,null);
    txt("Title",title,4.95,2.15,7.45,1.85,40,p.Ink,true,true,"l","ctr",null,null,"rect",0,0);
    txt("Section number",twoDigits(page),1.12,1.72,2.0,2.0,56,p.Accent,true,false,"ctr","ctr",null,null,"rect",0,0);
    if(kicker)txt("Section kicker",kicker,4.95,1.65,7.4,0.4,13,p.Accent,true,false,"l","ctr",null,null,"rect",0,0);
    box("Section rule","roundRect",4.95,4.18,1.0,0.05,p.Accent,null);
    const subText=subtitle?subtitle:bullets.join("\n");
    if(subText)txt("Subtitle",subText,4.95,4.46,7.3,1.95,20,p.Muted,false,false,"l","t",null,null,"rect",0,0);
  }else if(layout=="quote"){
    const top=renderHeader();
    box("Quote card","roundRect",0.82,top+0.12,11.68,4.35,p.Card,p.Border);
    box("Quote rule","roundRect",1.16,top+0.55,0.09,3.45,p.Accent,null);
    txt("Quote mark","“",1.48,top+0.28,0.85,0.95,64,p.Accent,true,false,"l","t",null,null,"rect",0,0);
    const qText=bullets.length>0?bullets.join("\n"):subtitle;
    txt("Quote",qText,1.6,top+1.05,10.35,2.65,30,p.Ink,false,false,"l","ctr",null,null,"rect",0,0);
    if(source)txt("Quote source","— "+source,1.6,top+3.85,10.35,0.42,14,p.Muted,false,false,"r","ctr",null,null,"rect",0,0);
  }else if(layout=="agenda"){
    const top=renderHeader();
    const count=Math.max(1,bullets.length);
    const availH=6.62-top,gap=0.14;
    const rowH=clamp((availH-gap*(count-1))/count,0.56,1.05);
    for(let n=0;n<bullets.length;n++){
      const y=top+n*(rowH+gap);
      box("Agenda row "+n,"roundRect",0.82,y,11.68,rowH,p.Card,p.Border);
      txt("Agenda num "+n,twoDigits(n+1),1.02,y+(rowH-0.44)/2,0.58,0.44,15,p.AccentInk,true,false,"ctr","ctr",p.Accent,null,"roundRect",0.04,0.02);
      const [head,body]=splitLead(bullets[n]);
      if(head){
        txt("Agenda head "+n,head,1.8,y+0.08,3.6,rowH-0.16,18,p.Ink,true,false,"l","ctr",null,null,"rect",0,0);
        txt("Agenda body "+n,body,5.55,y+0.08,6.7,rowH-0.16,15,p.Muted,false,false,"l","ctr",null,null,"rect",0,0);
      }else{
        txt("Agenda item "+n,bullets[n],1.8,y+0.08,10.45,rowH-0.16,18,p.Ink,false,false,"l","ctr",null,null,"rect",0,0);
      }
    }
  }else if(layout=="two_columns"||layout=="comparison"){
    const top=renderHeader();
    const split=Math.ceil(bullets.length/2);
    const leftItems=bullets.slice(0,split);
    const rightItems=bullets.slice(split);
    const cardH=6.64-top,colW=5.66;
    const leftHead=headers.length>0&&headers[0].trim()?headers[0]:"";
    const rightHead=headers.length>1&&headers[1].trim()?headers[1]:"";
    const hasHeaders=leftHead||rightHead;

    box("Left card","roundRect",0.82,top,colW,cardH,p.Card,p.Border);
    box("Right card","roundRect",6.84,top,colW,cardH,p.Card,p.Border);
    if(hasHeaders){
      txt("Left header",!leftHead?"核心要点 A":leftHead,0.82,top,colW,0.56,17,p.AccentInk,true,false,"l","ctr",p.Accent,null,"roundRect",0.22,0.04);
      txt("Right header",!rightHead?"核心要点 B":rightHead,6.84,top,colW,0.56,17,p.HeaderInk,true,false,"l","ctr",p.HeaderFill,null,"roundRect",0.22,0.04);
    }else{
      box("Left accent","roundRect",0.82,top,colW,0.08,p.Accent,null);
      box("Right accent","roundRect",6.84,top,colW,0.08,p.Accent2,null);
    }
    const bodyY=top+(hasHeaders?0.74:0.32),bodyH=Math.max(1.2,cardH-(hasHeaders?0.94:0.52));
    txt("Left",leftItems.join("\n"),1.08,bodyY,colW-0.52,bodyH,19,p.Ink,false,false,"l","t",null,null,"rect",0,0);
    txt("Right",rightItems.join("\n"),7.10,bodyY,colW-0.52,bodyH,19,p.Ink,false,false,"l","t",null,null,"rect",0,0);
  }else if(layout=="process"){
    const top=renderHeader();
    const count=Math.max(1,bullets.length);
    const cols=count<=4?count:count<=6?3:4;
    const rows=Math.ceil(count/cols);
    const availH=6.62-top,gapX=0.34,gapY=0.26;
    const cellW=(11.68-(cols-1)*gapX)/cols;
    const cellH=(availH-(rows-1)*gapY)/rows;
    for(let n=0;n<bullets.length;n++){
      const r=Math.floor(n/cols),c=n%cols;
      const x=0.82+c*(cellW+gapX),y=top+r*(cellH+gapY);
      box("Step card "+n,"roundRect",x,y,cellW,cellH,p.Card,p.Border);
      txt("Step badge "+n,twoDigits(n+1),x+0.2,y+0.2,0.52,0.52,15,p.AccentInk,true,false,"ctr","ctr",p.Accent,null,"ellipse",0,0);
      if(c<cols-1&&n<bullets.length-1){
        txt("Step arrow "+n,"→",x+cellW+0.02,y+cellH*0.42,gapX-0.04,0.4,18,p.Accent,true,false,"ctr","ctr",null,null,"rect",0,0);
      }
      const [head,body]=splitLead(bullets[n]);
      if(head){
        txt("Step title "+n,head,x+0.2,y+0.86,cellW-0.4,0.48,17,p.Ink,true,false,"l","t",null,null,"rect",0,0);
        txt("Step body "+n,body,x+0.2,y+1.36,cellW-0.4,Math.max(0.4,cellH-1.52),14,p.Muted,false,false,"l","t",null,null,"rect",0,0);
      }else{
        txt("Step "+n,bullets[n],x+0.2,y+0.88,cellW-0.4,Math.max(0.5,cellH-1.06),17,p.Ink,false,false,"l","t",null,null,"rect",0,0);
      }
    }
  }else if(layout=="timeline"){
    const top=renderHeader();
    const count=bullets.length;
    if(count==0)throw new Error("Timeline layout requires at least one milestone.");
    const trackY=top+0.68,gap=0.2;
    const cellW=(11.68-(count-1)*gap)/count;
    if(count>1)box("Timeline track","roundRect",0.82+cellW/2,trackY-0.025,11.68-cellW,0.05,p.Border,null);
    for(let n=0;n<count;n++){
      const x=0.82+n*(cellW+gap),cx=x+cellW/2;
      box("Node "+n,"ellipse",cx-0.18,trackY-0.18,0.36,0.36,n==count-1?p.Accent:p.Accent2,null);
      const [head,body]=splitLead(bullets[n]);
      const phase=head?head:("阶段 "+(n+1));
      const desc=head?body:bullets[n];
      txt("Phase "+n,phase,x,top+0.02,cellW,0.4,14,p.Accent,true,false,"ctr","ctr",null,null,"rect",0,0);
      const cardY=trackY+0.42,cardH=Math.max(1.4,6.56-cardY);
      box("Milestone card "+n,"roundRect",x,cardY,cellW,cardH,p.Card,p.Border);
      box("Milestone top "+n,"roundRect",x,cardY,cellW,0.06,n==count-1?p.Accent:p.Accent2,null);
      txt("Milestone "+n,desc,x+0.18,cardY+0.24,cellW-0.36,cardH-0.4,15,p.Ink,false,false,"l","t",null,null,"rect",0,0);
    }
  }else if(layout=="metrics"){
    const top=renderHeader();
    const count=Math.max(1,bullets.length);
    const cols=count<=4?count:count<=6?3:4;
    const rows=Math.ceil(count/cols);
    const availH=6.62-top,gap=0.24;
    const cellW=(11.68-(cols-1)*gap)/cols;
    const cellH=Math.min(4.15,(availH-(rows-1)*gap)/rows);
    const startY=top+(availH-(rows*cellH+(rows-1)*gap))*0.35;
    for(let n=0;n<bullets.length;n++){
      const x=0.82+(n%cols)*(cellW+gap),y=startY+(Math.floor(n/cols))*(cellH+gap);
      box("Metric card "+n,"roundRect",x,y,cellW,cellH,p.Card,p.Border);
      box("Metric top "+n,"roundRect",x,y,cellW,0.07,n%2==0?p.Accent:p.Accent2,null);
      const parts=bullets[n].split(/(?:[|｜])/);
      if(parts.length>3) parts.splice(2,parts.length-2,bullets[n].replace(/^[^|｜]*[|｜][^|｜]*[|｜]/,''));
      if(parts.length>=2&&parts[0].trim()){
        txt("Metric "+n,parts[0].trim(),x+0.26,y+0.32,cellW-0.52,Math.min(1.35,cellH*0.44),44,p.Accent,true,false,"l","ctr",null,null,"rect",0,0);
        txt("Metric label "+n,parts[1].trim(),x+0.26,y+cellH*0.52,cellW-0.52,Math.min(0.68,cellH*0.24),18,p.Ink,true,false,"l","t",null,null,"rect",0,0);
        if(parts.length==3&&parts[2].trim()){
          txt("Metric note "+n,parts[2].trim(),x+0.26,y+cellH*0.76,cellW-0.52,Math.max(0.32,cellH*0.18),13,p.Muted,false,false,"l","t",null,null,"rect",0,0);
        }
      }else{
        txt("Metric text "+n,bullets[n],x+0.26,y+0.36,cellW-0.52,cellH-0.62,22,p.Ink,false,false,"l","ctr",null,null,"rect",0,0);
      }
    }
  }else if(layout=="table"){
    const top=renderHeader();
    let tHeaders = (tableObj?.headers ?? []).map(String);
    let tRows = (tableObj?.rows ?? []).map(row => (row ?? []).map(String));
    // Fallback if model passed pipe-separated bullets for a table slide
    if(tHeaders.length==0&&bullets.length>0){
      const split=bullets.map(b=>b.split(/[|｜]/).map(c=>c.trim()));
      tHeaders=split[0];tRows=split.slice(1);
    }
    const cols=Math.max(1,tHeaders.length);
    const rCount=Math.max(1,Math.min(8,tRows.length));
    const availH=6.60-top-(bullets.length>0&&tableObj!=null?0.72:0);
    const headH=0.56;
    const rowH=clamp((availH-headH)/rCount,0.42,0.72);
    const colW=11.68/cols;

    box("Table header bg","roundRect",0.82,top,11.68,headH,p.HeaderFill,null);
    for(let c=0;c<cols;c++){
      txt("TH "+c,tHeaders[c],0.82+c*colW+0.12,top+0.04,colW-0.24,headH-0.08,14,p.HeaderInk,true,false,c==0?"l":"ctr","ctr",null,null,"rect",0,0);
    }
    for(let r=0;r<Math.min(8,tRows.length);r++){
      const ry=top+headH+r*rowH;
      box("TR "+r,"rect",0.82,ry,11.68,rowH,r%2==1?p.Zebra:p.Card,p.Border);
      const cells=tRows[r]??[];
      for(let c=0;c<cols;c++){
        const cell=c<cells.length?cells[c]:"";
        txt("TD "+r+"_"+c,cell,0.82+c*colW+0.12,ry+0.04,colW-0.24,rowH-0.08,13,c==0?p.Ink:p.Muted,c==0,false,c==0?"l":"ctr","ctr",null,null,"rect",0,0);
      }
    }
    if(tableObj!=null&&bullets.length>0){
      const noteY=Math.min(5.98,top+headH+Math.min(8,tRows.length)*rowH+0.18);
      txt("Table takeaway",bullets.join("  ·  "),0.82,noteY,11.68,0.54,13,p.Ink,false,false,"l","ctr",p.Card,p.Border,"roundRect",0.18,0.04);
    }
  }else if(layout=="chart"){
    const top=renderHeader();
    const kind = chartObj?.kind?.toLowerCase() ?? 'hbar', unit = chartObj?.unit ?? '';
    const hasInsights = bullets.length > 0;
    const chartX=0.82,chartW=hasInsights?7.75:11.68,chartH=6.60-top;
    box("Chart panel","roundRect",chartX,top,chartW,chartH,p.Card,p.Border);
    const parsed = (chartObj?.items ?? []).map(item => {
        const raw = Number(String(item.value ?? '').replaceAll(',', ''));
        const value = Number.isFinite(raw) ? raw : 0;
        const number = chartNumber.format(value);
        return { label: String(item.label ?? ''), value, note: String(item.note || ((number === '-0' ? '0' : number) + unit)) };
    });
    const maxVal = parsed.reduce((max, item) => Math.max(max, Math.abs(item.value)), 0.0001);
    if(parsed.length>0){
      if(kind=="bar"){
        const n=parsed.length;
        const innerX=chartX+0.42,innerW=chartW-0.84,baseY=top+chartH-0.78,maxBarH=Math.max(1.0,chartH-1.52);
        const slotW=innerW/n,barW=Math.min(0.95,slotW*0.58);
        box("Axis","rect",innerX,baseY,innerW,0.02,p.Border,null);
        for(let i=0;i<n;i++){
          const ratio=clamp(Math.abs(parsed[i].value)/maxVal,0.06,1.0);
          const bh=maxBarH*ratio,bx=innerX+i*slotW+(slotW-barW)/2,by=baseY-bh;
          const isPeak=Math.abs(parsed[i].value)>=maxVal*0.999;
          box("Bar "+i,"roundRect",bx,by,barW,bh,isPeak?p.Accent:p.Accent2,null);
          txt("Val "+i,parsed[i].note,innerX+i*slotW,Math.max(top+0.12,by-0.38),slotW,0.34,13,isPeak?p.Accent:p.Ink,true,false,"ctr","b",null,null,"rect",0,0);
          txt("Cat "+i,parsed[i].label,innerX+i*slotW,baseY+0.08,slotW,0.58,12,p.Muted,false,false,"ctr","t",null,null,"rect",0,0);
        }
      }else{
        const n=parsed.length;
        const innerY=top+0.32,innerH=chartH-0.64,gap=0.14;
        const rowH=clamp((innerH-gap*(n-1))/n,0.36,0.68);
        const labelW=Math.min(2.45,chartW*0.30),valW=1.25;
        const trackX=chartX+0.28+labelW+0.12,trackW=Math.max(1.2,chartW-0.56-labelW-valW-0.24);
        for(let i=0;i<n;i++){
          const ry=innerY+i*(rowH+gap),barH=Math.min(0.32,rowH*0.62),by=ry+(rowH-barH)/2;
          const ratio=clamp(Math.abs(parsed[i].value)/maxVal,0.05,1.0);
          const isPeak=Math.abs(parsed[i].value)>=maxVal*0.999;
          txt("Bar label "+i,parsed[i].label,chartX+0.26,ry,labelW,rowH,13,p.Ink,isPeak,false,"r","ctr",null,null,"rect",0,0);
          box("Bar track "+i,"roundRect",trackX,by,trackW,barH,p.Border,null);
          box("Bar fill "+i,"roundRect",trackX,by,Math.max(0.14,trackW*ratio),barH,isPeak?p.Accent:p.Accent2,null);
          txt("Bar val "+i,parsed[i].note,trackX+trackW+0.1,ry,valW,rowH,13,isPeak?p.Accent:p.Muted,true,false,"l","ctr",null,null,"rect",0,0);
        }
      }
    }
    if(hasInsights){
      const ix=chartX+chartW+0.26,iw=12.5-ix;
      box("Insight card","roundRect",ix,top,iw,chartH,p.Card,p.Border);
      box("Insight accent","roundRect",ix,top,iw,0.07,p.Accent,null);
      txt("Insight heading","核心洞察",ix+0.22,top+0.22,iw-0.44,0.4,16,p.Accent,true,false,"l","ctr",null,null,"rect",0,0);
      txt("Insight body",bullets.map(b=>"• "+b).join("\n"),ix+0.22,top+0.72,iw-0.44,chartH-0.92,15,p.Ink,false,false,"l","t",null,null,"rect",0,0);
    }
  }else if(layout=="summary"){
    const top=renderHeader();
    const count=Math.max(1,bullets.length);
    const mainPts=count>1?bullets.slice(0,count-1):bullets;
    const actionPt=count>1?bullets[bullets.length-1]:"";
    const cardsH=!actionPt?(6.60-top):(6.60-top-1.16);
    const cols=Math.min(3,Math.max(1,mainPts.length));
    const rows=Math.ceil(mainPts.length/cols);
    const gap=0.22,cw=(11.68-(cols-1)*gap)/cols,ch=(cardsH-(rows-1)*gap)/rows;
    for(let n=0;n<mainPts.length;n++){
      const x=0.82+(n%cols)*(cw+gap),y=top+(Math.floor(n/cols))*(ch+gap);
      box("Summary card "+n,"roundRect",x,y,cw,ch,p.Card,p.Border);
      box("Summary bar "+n,"roundRect",x+0.22,y+0.22,0.46,0.06,p.Accent,null);
      const [head,body]=splitLead(mainPts[n]);
      if(head){
        txt("Sum head "+n,head,x+0.22,y+0.42,cw-0.44,0.48,18,p.Ink,true,false,"l","t",null,null,"rect",0,0);
        txt("Sum body "+n,body,x+0.22,y+0.96,cw-0.44,Math.max(0.4,ch-1.14),15,p.Muted,false,false,"l","t",null,null,"rect",0,0);
      }else{
        txt("Sum "+n,mainPts[n],x+0.22,y+0.46,cw-0.44,ch-0.66,18,p.Ink,false,false,"l","t",null,null,"rect",0,0);
      }
    }
    if(actionPt){
      const ay=top+cardsH+0.22;
      txt("Next step",actionPt,0.82,ay,11.68,0.88,16,p.HeaderInk,true,false,"l","ctr",p.HeaderFill,null,"roundRect",0.28,0.1);
    }
  }else if(layout=="cards"){
    const top=renderHeader();
    const count=Math.max(1,bullets.length);
    const cols=count<=3?count:count==4?2:count>6?4:3;
    const rows=Math.ceil(count/cols);
    const availH=6.62-top,gap=0.24;
    const cellW=(11.68-(cols-1)*gap)/cols;
    const cellH=Math.min(4.15,(availH-(rows-1)*gap)/rows);
    for(let n=0;n<bullets.length;n++){
      const x=0.82+(n%cols)*(cellW+gap),y=top+(Math.floor(n/cols))*(cellH+gap);
      box("Card field "+n,"roundRect",x,y,cellW,cellH,p.Card,p.Border);
      txt("Card index "+n,twoDigits(n+1),x+0.24,y+0.22,0.46,0.3,11,p.AccentInk,true,false,"ctr","ctr",p.Accent,null,"roundRect",0.04,0.02);
      const [head,body]=splitLead(bullets[n]);
      if(head){
        txt("Card head "+n,head,x+0.24,y+0.64,cellW-0.48,0.48,18,p.Ink,true,false,"l","t",null,null,"rect",0,0);
        txt("Card body "+n,body,x+0.24,y+1.16,cellW-0.48,Math.max(0.4,cellH-1.36),15,p.Muted,false,false,"l","t",null,null,"rect",0,0);
      }else{
        txt("Card "+n,bullets[n],x+0.24,y+0.66,cellW-0.48,Math.max(0.5,cellH-0.86),20,p.Ink,false,false,"l","t",null,null,"rect",0,0);
      }
    }
  }else{ // content: clean structured statement cards
    const top=renderHeader();
    const count=Math.max(1,bullets.length);
    const availH=6.62-top,gap=0.18;
    const rowH=clamp((availH-gap*(count-1))/count,0.62,1.25);
    for(let n=0;n<bullets.length;n++){
      const y=top+n*(rowH+gap);
      box("Point card "+n,"roundRect",0.82,y,11.68,rowH,p.Card,p.Border);
      box("Bullet accent "+n,"roundRect",0.82,y+0.14,0.08,Math.max(0.24,rowH-0.28),p.Accent,null);
      const [head,body]=splitLead(bullets[n]);
      if(head){
        txt("Point head "+n,head,1.14,y+0.12,11.1,Math.min(0.42,rowH*0.42),17,p.Ink,true,false,"l","ctr",null,null,"rect",0,0);
        txt("Point body "+n,body,1.14,y+Math.min(0.54,rowH*0.50),11.1,Math.max(0.32,rowH*0.44),15,p.Muted,false,false,"l","t",null,null,"rect",0,0);
      }else{
        txt("Point "+n,bullets[n],1.14,y+0.08,11.1,rowH-0.16,bullets.length>5?18:22,p.Ink,false,false,"l","ctr",null,null,"rect",0,0);
      }
    }
  }

  if(layout!="cover"){
    box("Footer rule","rect",0.82,6.88,11.68,0.015,p.Border,null);
    if(source&&layout!="quote"){
      txt("Footer source",source,0.82,6.98,10.5,0.34,10,p.Muted,false,false,"l","ctr",null,null,"rect",0,0);
    }
    txt("Page",twoDigits(page),11.9,6.98,0.6,0.34,11,p.Muted,true,false,"r","ctr",null,null,"rect",0,0);
  }
  const ns = 'http://schemas.openxmlformats.org';
  return `<p:sld xmlns:p="${ns}/presentationml/2006/main" xmlns:a="${ns}/drawingml/2006/main" xmlns:r="${ns}/officeDocument/2006/relationships">` +
    `<p:cSld><p:bg><p:bgPr>${paint(p.Bg)}<a:effectLst/></p:bgPr></p:bg>` +
    '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>' +
    shapes.join('') + '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>';
}

export function designSlides(input: { slides: SlideRequest[]; validateOnly?: boolean }) {
  try {
    const pages = input.slides.map(renderSlide);
    return { pages: input.validateOnly ? [] : pages };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Invalid slide format' };
  }
}
