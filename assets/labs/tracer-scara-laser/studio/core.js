// Bed coordinates are millimeters, positive Y away from the front. Artwork Y points down.
export const W=280, H=180, center=[140,90], rad=Math.PI/180;
export const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
export const identity={sx:1,sy:1,angle:0};
export const localFit={sx:19.4152/20,sy:23.2558/20,angle:1.957};
export function bedMatrix(cal){
  const a=cal.angle*rad, co=Math.cos(a), si=Math.sin(a), k=cal.shear??0;
  return [cal.sx*co,-cal.sx*si,cal.sy*si+k*co,cal.sy*co-k*si];
}
export function correction([x,y],cal){
  const [a,b,c,d]=bedMatrix(cal), dx=x-140,dy=y-90;
  return [140+a*dx+b*dy,90+c*dx+d*dy];
}
export function coords(o,[u,v]){
  const a=o.angle*rad, x=(u-.5)*o.w*(o.mirror?-1:1), y=(.5-v)*o.h;
  return [o.x+x*Math.cos(a)-y*Math.sin(a),o.y+x*Math.sin(a)+y*Math.cos(a)];
}
export function fk(a,b){
  return [140+228.15*Math.cos(a*rad)+136.2*Math.cos((a+b)*rad),-130+228.15*Math.sin(a*rad)+136.2*Math.sin((a+b)*rad)];
}
export function target([x,y],tip,profile){
  if(![x,y].every(Number.isFinite)||x<0||x>W||y<0||y>H) throw Error('Point outside the bed');
  const [forward,left]=tip, dx=x-140,dy=y+130, l=Math.hypot(forward,left);
  const cos=(dx*dx+dy*dy-228.15**2-l*l)/(2*228.15*l);
  if(!(cos>-1 && cos<1)) throw Error('Point outside arm reach');
  const bend=Math.acos(cos),theta=(Math.atan2(dy,dx)-Math.atan2(l*Math.sin(bend),228.15+l*cos))/rad;
  const a=theta+profile.straight[0]-90,b=(bend-Math.atan2(left,forward))/rad+profile.straight[1];
  const wrist=fk(a,b);
  if(!(a>-92&&a<180&&b>0&&b<170&&wrist[0]>=0&&wrist[0]<=W&&wrist[1]>=0&&wrist[1]<=H))throw Error('Point outside calibrated joint or controller travel');
  return {a,b,wrist};
}
export function interpolate(points,step=2){
  if (!points.length || !(step > 0) || points.some(p=>!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite))) throw Error('Invalid path coordinates');
  const out=[points[0]];
  for(let i=1;i<points.length;i++){
    const a=points[i-1], b=points[i], n=Math.ceil(distance(a,b)/step);
    for(let j=1;j<=n;j++) out.push([a[0]+(b[0]-a[0])*j/n,a[1]+(b[1]-a[1])*j/n]);
  }return out;
}
export function bounds(points){
  let x=Infinity,y=Infinity,r=-Infinity,t=-Infinity;
  for(const [u,v] of points){x=Math.min(x,u);y=Math.min(y,v);r=Math.max(r,u);t=Math.max(t,v)}
  return {x,y,w:r-x,h:t-y};
}
export function rect(x,y,w,h){return [[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]]}
export function hatch(rings, spacing){
  const lines=[], {y,h}=bounds(rings.flat());
  for(let row=0,scan=y+spacing/2;scan<y+h;scan+=spacing,row++){
    const cuts=[];
    for(const ring of rings)for(let i=0;i<ring.length;i++){
      const a=ring[i],b=ring[(i+1)%ring.length];
      if((a[1]>scan)!==(b[1]>scan))cuts.push(a[0]+(scan-a[1])*(b[0]-a[0])/(b[1]-a[1]));
    }
    cuts.sort((a,b)=>a-b);const intervals=[];
    for(let i=0;i+1<cuts.length;i+=2)if(cuts[i+1]-cuts[i]>.015) intervals.push([[cuts[i],scan],[cuts[i+1],scan]]);
    if(row%2) intervals.reverse().forEach(p=>p.reverse());
    lines.push(...intervals);
  }return lines;
}
export function inside(p,box){
  return p[0]>=box.x-.0001&&p[0]<=box.x+box.w+.0001&&p[1]>=box.y-.0001&&p[1]<=box.y+box.h+.0001;
}
export function framePolygon(profile,stock,cal=identity){
  const origin=[stock.x+stock.w/2,stock.y+stock.h/2];
  function reachable(p){try{target(correction(p,cal),profile.beam,profile);return true}catch{return false}}
  if(!reachable(origin))throw Error('Build center is outside calibrated reach');
  const edge=interpolate(rect(stock.x,stock.y,stock.w,stock.h),3);
  const outline=edge.map(end=>{
    const d=distance(origin,end),n=Math.ceil(d/2);
    const along=t=>origin.map((v,i)=>v+(end[i]-v)*t);
    let last=0;
    for(let i=1;i<=n;i++){
      if(!reachable(along(i/n))){
        let lo=last,hi=i/n;
        for(let j=0;j<10;j++){const mid=(lo+hi)/2;if(reachable(along(mid)))lo=mid;else hi=mid}
        last=lo;break;
      }
      last=i/n;
    }
    return along(Math.max(0,last-1/d));
  });
  if(interpolate(outline,.5).some(p=>!reachable(p)))throw Error('The reachable perimeter is discontinuous');
  return outline;
}
export function validatePlan(contours,project,profile){
  if(!contours.length)throw Error('Add artwork before running');
  const cal=project.cal,stock=project.stock;
  const result=[];let previous=null,length=0,seconds=0,travel=0;
  for(const line of contours){
    if(!Number.isFinite(line.speed)||line.speed<1||line.speed>6000||!Number.isFinite(line.power)||line.power<0||line.power>100)throw Error('Invalid operation speed or power');
    const wrist=[];
    if(line.points.some(p=>!inside(p,stock)))throw Error('Artwork extends beyond the stock');
    const bed=interpolate(line.points);
    for(const p of bed){
      if(!inside(p,stock))throw Error('Artwork extends beyond the stock');
      const cmd=target(correction(p,cal),profile.beam,profile);
      wrist.push(cmd.wrist);
    }
    if(wrist.length<2)continue;
    for(let i=1;i<line.points.length;i++){const d=distance(line.points[i-1],line.points[i]);length+=d;seconds+=60*d/line.speed}
    if(previous)travel+=distance(previous,line.points[0]);
    previous=line.points.at(-1);result.push({...line,wrist,bed});
  }
  if(!result.length)throw Error('No drawable segments');
  return {lines:result,length,travel,seconds:seconds+travel/10};
}
