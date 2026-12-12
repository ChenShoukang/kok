// A small ink landscape built from a fixed grid of printable ASCII characters.
// Each layer is one line of monospace text per row. No canvas, font download or animation loop.
function landscape(){
 const cols=129,rows=30,sea=21;
 const ink=' .:;+xX%#@',sun='.:+*x#%@';
 const noise=(x,y)=>{const n=Math.sin(x*127.1+y*311.7)*43758.5453;return n-Math.floor(n);};
 const peaks=[[-52,17],[-37,12],[-23,5],[-13,10],[-5,16],[14,15],[27,9],[39,13],[52,17]];
 const layers=[[],[],[]];
 for(let y=0;y<rows;y++){
  const lines=['','',''];
  for(let x=-64;x<=64;x++){
   const grain=noise(x,y),edge=Math.max(0,(Math.abs(x)-43)/21);
   const radius=Math.hypot((x-5)/11,(y-10)/7.6);
   let layer=0,ch=' ';
   if(radius<1){
    layer=2;ch=sun[Math.min(7,Math.floor((1-radius*.32)*6+grain*2))];
   }
   if(y<sea){
    const [peak,height]=peaks.reduce((best,[px,py])=>{
     const h=py+Math.abs(px-x)*.47+Math.sin(x*.63)*.42+noise(x,0)*1.2;
     return h<best[1]?[px,h]:best;
    },[0,sea]);
    const depth=y-height,side=Math.sign(peak);
    if(depth>=0){
     const fold=(x-peak)*side+depth*.54+Math.sin(y*1.1+peak)*1.25;
     const shadow=fold>0 ? .34 : .04;
     const rock=Math.sin(x*1.3+y*.8*side)*.14+grain*.32;
     const haze=Math.max(0,(y-14)/7)*.55;
     const shade=shadow+rock+Math.min(depth*.022,.18)-haze-edge;
     layer=0;ch=ink[Math.max(0,Math.min(9,Math.round(shade*10)))];
    }
    // Darker foothills frame the channel of light at the center.
    const slope=22.7-Math.abs(x-3)*.19+Math.sin(x*.33)*.72+noise(x,2);
    if(y>=slope){
     layer=1;ch=ink[Math.max(0,Math.min(9,Math.floor(5+grain*5-edge*10-(y-slope)*.28)))];
    }
    if(ch===' '&&y<12&&Math.abs(x)<44&&grain>.987){layer=0;ch=grain>.996?'+':'.';}
   }else{
    const d=y-sea,ray=Math.abs(x-5+Math.sin(y*12)*2)<10-d*.6;
    layer=ray?2:0;
    if(grain>edge*.6+d*.07+(ray ? .07 : .33))ch=grain>.87?'=':grain>.63?'-':'.';
   }
   for(let i=0;i<3;i++)lines[i]+=layer===i?ch:' ';
  }
  lines.forEach((line,i)=>{
   if(line.trim())layers[i].push('<text x="0" y="'+(y*10+9)+'" textLength="'+(cols*7)+'" lengthAdjust="spacingAndGlyphs">'+line+'</text>');
  });
 }
 return '<svg class="agent-landscape" aria-hidden="true" focusable="false" viewBox="0 0 '+(cols*7)+' '+(rows*10)+'" xml:space="preserve">'+
  layers.map((lines,i)=>'<g class="landscape-'+['ridge','shore','sun'][i]+'">'+lines.join('')+'</g>').join('')+'</svg>';
}

let scene;
export function agentLandscape(){return scene??=landscape();}
