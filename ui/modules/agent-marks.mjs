// The compact status mark echoes the two facing K shapes in the app icon.
export const horizon = '<span class="kok-horizon" aria-hidden="true"><span>| /\\ |\n|&lt;  &gt;|\n| \\/ |</span></span>';

export function progressMark(done,total){
 if(!total)return '';
 const cells=Math.min(total,12),filled=Math.floor(cells*done/total);
 return '<span class="kok-progress" aria-hidden="true"><b>'+'#'.repeat(filled)+'</b>'+'.'.repeat(cells-filled)+'</span>';
}

export function memoryHeading(label){
 return '<header class="kok-memory-heading">'+horizon+'<h2>'+esc(label)+'</h2></header>';
}
