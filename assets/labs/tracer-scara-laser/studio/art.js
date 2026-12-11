import {coords,hatch,rect} from './core.js';
const NS='http://www.w3.org/2000/svg';
export const opDefaults={mode:'Outline',speed:600,power:15,passes:1,spacing:.3,enabled:true};
export function artwork(name,paths,w,h,extra={}){
  return {id:crypto.randomUUID(),name,paths,w,h,x:140,y:90,angle:0,mirror:false,...opDefaults,...extra};
}
function mm(value){
  const m=/^\s*([\d.+-]+)\s*(mm|cm|in|pt|pc|px)?\s*$/.exec(value||'');
  return m?Number(m[1])*({mm:1,cm:10,in:25.4,pt:25.4/72,pc:25.4/6,px:25.4/96}[m[2]||'px']):0;
}
// Split compound paths at actual moves. Relative moves after Z use the previous subpath origin.
function subpaths(d){
  const tokens=d.match(/[a-z]|[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:e[-+]?\d+)?/gi)||[];
  let i=0,cmd='',x=0,y=0,sx=0,sy=0,part='',out=[];
  const sizes={M:2,L:2,H:1,V:1,C:6,S:4,Q:4,T:2,A:7};
  while(i<tokens.length){
    if(/^[a-z]$/i.test(tokens[i]))cmd=tokens[i++];
    const c=cmd.toUpperCase(),rel=c!==cmd;
    if(c==='Z'){part+='Z ';x=sx;y=sy;cmd='';continue}
    const n=sizes[c];if(!n||i+n>tokens.length)throw Error('Invalid SVG path');
    const v=tokens.slice(i,i+n).map(Number);i+=n;
    if(!v.every(Number.isFinite))throw Error('Invalid SVG path parameters');
    if(c==='M'){
      if(part.trim())out.push(part);
      x=v[0]+(rel?x:0);y=v[1]+(rel?y:0);sx=x;sy=y;part='M'+x+' '+y+' ';cmd=rel?'l':'L';
    }else{
      part+=cmd+v.join(' ')+' ';
      if(c==='H')x=v[0]+(rel?x:0);
      else if(c==='V')y=v[0]+(rel?y:0);
      else{x=v[n-2]+(rel?x:0);y=v[n-1]+(rel?y:0)}
    }
  }if(part.trim())out.push(part);return out;
}
export function importSVG(text,name){
  const xml=new DOMParser().parseFromString(text,'image/svg+xml');
  if(xml.querySelector('parsererror')||xml.documentElement.localName!=='svg')throw Error('Invalid SVG');
  if(xml.querySelector('style, [clip-path], [mask], [filter]'))throw Error('Expand SVG styles, clipping and effects into paths before import.');
  const src=xml.documentElement, vb=(src.getAttribute('viewBox')||'').trim().split(/[ ,]+/).map(Number);
  let w=mm(src.getAttribute('width')),h=mm(src.getAttribute('height'));
  if(!w)w=vb[2]*25.4/96;if(!h)h=vb[3]*25.4/96;
  if(!(w>0&&h>0&&Number.isFinite(w+h)))throw Error('SVG needs dimensions or a viewBox');
  const svg=document.createElementNS(NS,'svg');svg.setAttribute('viewBox',src.getAttribute('viewBox')||'0 0 '+w*96/25.4+' '+h*96/25.4);
  svg.setAttribute('width',w);svg.setAttribute('height',h);
  svg.style.cssText='position:fixed;left:0;top:0;visibility:hidden;pointer-events:none';
  document.body.append(svg);
  const paths=[], shapes=new Set(['path','rect','ellipse','circle','polygon','polyline','line']);
  let budget=0;
  function walk(source,parent){
    for(const raw of source.children){
      const tag=raw.localName;
      const style=raw.style;
      if(raw.getAttribute('display')==='none'||raw.getAttribute('visibility')==='hidden'||style?.display==='none'||style?.visibility==='hidden'||style?.opacity==='0'||raw.getAttribute('opacity')==='0')continue;
      if(style?.clipPath||style?.mask||style?.filter||style?.transform)throw Error('Expand SVG transforms and effects into ordinary paths before import.');
      if(['defs','metadata','title','desc','style'].includes(tag))continue;
      if(tag!=='g'&&!shapes.has(tag))throw Error('Unsupported SVG element <'+tag+'>. Convert it to paths first.');
      const parts=tag==='path'?subpaths(raw.getAttribute('d')||''):[''];
      for(const part of parts){
        const el=document.createElementNS(NS,tag);parent.append(el);
        for(const attr of ['transform','x','y','x1','x2','y1','y2','rx','ry','cx','cy','r','width','height','points'])
          if(raw.hasAttribute(attr))el.setAttribute(attr,raw.getAttribute(attr));
        if(tag==='g'){walk(raw,el);continue}
        if(tag==='path')el.setAttribute('d',part);
        const m=el.getScreenCTM(), r=svg.getBoundingClientRect();
        const len=el.getTotalLength();if(!len)continue;
        const count=Math.max(1,Math.ceil(len*Math.max(Math.hypot(m.a,m.b),Math.hypot(m.c,m.d))/.30));
        if((budget+=count)>300000)throw Error('SVG exceeds the 300,000 sample import limit');
        const points=[];
        for(let j=0;j<=count;j++){
          const p=el.getPointAtLength(len*j/count).matrixTransform(m);
          points.push([(p.x-r.x)/r.width,(p.y-r.y)/r.height]);
        }paths.push(points);
      }
    }
  }
  try{walk(src,svg)}finally{svg.remove()}
  if(!paths.length)throw Error('SVG contains no drawable paths');
  return artwork(name,paths,w,h);
}
const imageCache=new Map();
export async function loadImage(url){
  if(!imageCache.has(url))imageCache.set(url,new Promise((ok,fail)=>{const img=new Image();img.onload=()=>ok(img);img.onerror=()=>fail(Error('Cannot decode image'));img.src=url;}));
  return imageCache.get(url);
}
export async function importImage(file){
  const url=await new Promise((ok,fail)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=fail;r.readAsDataURL(file)});
  const img=await loadImage(url),w=Math.min(80,img.width*25.4/96);
  return artwork(file.name,[],w,w*img.height/img.width,{image:url,mode:'Raster',method:'Grayscale',threshold:128,contrast:1,crop:[0,0,100,100]});
}
async function raster(o){
  const img=await loadImage(o.image), cols=Math.ceil(o.w/o.spacing),rows=Math.ceil(o.h/o.spacing);
  if(cols*rows>200000)throw Error('Raster is too dense. Increase line spacing or reduce the image size.');
  const canvas=document.createElement('canvas');canvas.width=cols;canvas.height=rows;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.fillStyle='#fff';ctx.fillRect(0,0,cols,rows);const [x,y,w,h]=o.crop||[0,0,100,100];
  ctx.drawImage(img,img.width*x/100,img.height*y/100,img.width*w/100,img.height*h/100,0,0,cols,rows);
  const data=ctx.getImageData(0,0,cols,rows).data,levels=new Float32Array(cols*rows),out=[];
  for(let j=0;j<levels.length;j++){const k=j*4;levels[j]=Math.max(0,Math.min(255,128+((data[k]*.2126+data[k+1]*.7152+data[k+2]*.0722)-128)*o.contrast));}
  for(let r=0;r<rows;r++){
    let row=[],start=0,prev=-1;
    for(let c=0;c<=cols;c++){
      const i=r*cols+c;let tone=-1;
      if(c<cols){
        let val=levels[i];
        if(o.method!=='Grayscale'){
          const v=val>=o.threshold?255:0,err=val-v;val=v;
          if(o.method==='Dither'){
            if(c+1<cols)levels[i+1]+=err*7/16;
            if(r+1<rows){if(c)levels[i+cols-1]+=err*3/16;levels[i+cols]+=err*5/16;if(c+1<cols)levels[i+cols+1]+=err/16}
          }
        }tone=Math.round((255-val)/255*15);
      }
      if(tone!==prev){
        if(prev>0)row.push({points:[coords(o,[start/cols,(r+.5)/rows]),coords(o,[c/cols,(r+.5)/rows])],power:o.power*prev/15});
        prev=tone;start=c;
      }
    }if(r%2)row.reverse().forEach(p=>p.points.reverse());out.push(...row);
  }return out;
}
function simplify(points,tolerance=.035){
  if(points.length<3)return points;
  const keep=new Set([0,points.length-1]),todo=[[0,points.length-1]];
  while(todo.length){
    const [lo,hi]=todo.pop(),a=points[lo],b=points[hi],vx=b[0]-a[0],vy=b[1]-a[1],den=vx*vx+vy*vy;
    let widest=tolerance,index=-1;
    for(let j=lo+1;j<hi;j++){const p=points[j],t=den?Math.max(0,Math.min(1,((p[0]-a[0])*vx+(p[1]-a[1])*vy)/den)):0,d=Math.hypot(p[0]-a[0]-t*vx,p[1]-a[1]-t*vy);if(d>widest){widest=d;index=j}}
    if(index>=0){keep.add(index);todo.push([lo,index],[index,hi])}
  }
  return [...keep].sort((a,b)=>a-b).map(i=>points[i]);
}
export async function operations(objects){
  const out=[];let samples=0;
  for(const o of objects.filter(o=>o.enabled)){
    if(!(o.spacing>=.08&&o.spacing<=10&&Number.isInteger(o.passes)&&o.passes>=1&&o.passes<=20&&o.w>0&&o.h>0&&o.w<=1000&&o.h<=1000))throw Error('Invalid size, line spacing or passes');
    let runs;
    if(o.image)runs=await raster(o);
    else{
      const paths=o.paths.map(path=>simplify(path.map(p=>coords(o,p))));
      runs=(o.mode==='Fill'?hatch(paths,o.spacing):paths).map(points=>({points,power:o.power}));
    }
    for(let pass=0;pass<o.passes;pass++)for(const run of runs){
      samples+=run.points.length;if(samples>500000)throw Error('Job exceeds 500,000 samples');
      out.push({...run,speed:o.speed,id:o.id,zOffset:o.zOffset||0});
    }
  }return out;
}
export function primitive(type){
  if(type==='Rectangle')return artwork(type,[rect(0,0,1,1)],30,20);
  if(type==='Ellipse')return artwork(type,[Array.from({length:129},(_,i)=>[.5+.5*Math.cos(i*Math.PI/64),.5+.5*Math.sin(i*Math.PI/64)])],25,25);
  return artwork('Line',[[[0,.5],[1,.5]]],25,1);
}
export function fromBedPaths(name,paths){
  const xs=paths.flat().map(p=>p[0]),ys=paths.flat().map(p=>p[1]);
  const x=Math.min(...xs),y=Math.min(...ys),w=Math.max(.01,Math.max(...xs)-x),h=Math.max(.01,Math.max(...ys)-y);
  return artwork(name,paths.map(path=>path.map(([u,v])=>[(u-x)/w,1-(v-y)/h])),w,h,{x:x+w/2,y:y+h/2});
}
