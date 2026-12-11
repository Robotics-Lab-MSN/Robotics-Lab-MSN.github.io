import {artwork, primitive} from './art.js';
import {bounds} from './core.js';

export const shapeNames = ['Rectangle','Circle','Ellipse','Triangle','Diamond','Hexagon','Star','Heart'];

export function libraryShape(name) {
  if (name === 'Rectangle') return primitive(name);
  if (name === 'Circle' || name === 'Ellipse') {
    const shape=primitive('Ellipse');
    return {...shape,name,w:name==='Ellipse'?34:25,h:25};
  }
  const points=[];
  if (name === 'Heart') {
    for (let i=0;i<96;i++) {
      const t=i*2*Math.PI/96;
      points.push([16*Math.sin(t)**3, -(13*Math.cos(t)-5*Math.cos(2*t)-2*Math.cos(3*t)-Math.cos(4*t))]);
    }
  } else {
    const sides={Triangle:3,Diamond:4,Hexagon:6,Star:10}[name];
    if (!sides) throw Error('Choose a shape from the library.');
    for (let i=0;i<sides;i++) {
      const t=-Math.PI/2+i*2*Math.PI/sides;
      const r=name==='Star'&&i%2?0.46:1;
      points.push([r*Math.cos(t),r*Math.sin(t)]);
    }
  }
  const box=bounds(points);
  const ring=points.map(([x,y])=>[(x-box.x)/box.w,(y-box.y)/box.h]);
  ring.push(ring[0]);
  return artwork(name,[ring],26,26*box.h/box.w);
}

let lettering;
export async function loadLettering() {
  if (!lettering) lettering=fetch('studio-lettering.json').then(async response=>{
    if(!response.ok)throw Error('The lettering file could not be loaded. Reopen Studio and try again.');
    return response.json();
  }).catch(error=>{lettering=null;throw error});
  return lettering;
}

export function textArtwork(rawText,height,font) {
  const text=rawText.normalize('NFC').replace(/\r\n?/g,'\n');
  if (!text.trim()) throw Error('Enter some text.');
  if (text.length>200) throw Error('Use up to 200 characters per text object.');
  if (!(height>=1 && height<=80)) throw Error('Use a letter height between 1 and 80 mm.');
  const scale=height/font.cap;
  const paths=[];
  let x=0, baseline=0;
  for(const char of text) {
    if(char==='\n'){x=0;baseline+=font.line;continue}
    const glyph=font.chars[char];
    if(!glyph)throw Error('This font has no outline for “'+char+'”.');
    for(const loop of glyph[1])paths.push(loop.map(([gx,gy])=>[gx+x,gy+baseline]));
    x+=glyph[0];
  }
  if(!paths.length)throw Error('Enter a visible character.');
  const b=bounds(paths.flat());
  const w=b.w*scale,h=b.h*scale;
  if(!(w>0&&h>0&&w<=1000&&h<=1000))throw Error('Shorten the text or reduce its letter height.');
  const normalized=paths.map(line=>line.map(([px,py])=>[(px-b.x)/b.w,(py-b.y)/b.h]));
  return artwork(text.trim().split('\n')[0],normalized,w,h,{mode:'Fill',lettering:{text,height,w,h}});
}

