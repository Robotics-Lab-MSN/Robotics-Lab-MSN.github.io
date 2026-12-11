import {bedMatrix,rad} from './core.js';

export const skewSizes = [[100,75],[180,100]];

export function skewMarks(stock,width,height,power,speed){
  const x=stock.x+stock.w/2, y=stock.y+stock.h/2;
  const halfW=width/2, halfH=height/2;
  const centers=[
    [x-halfW,y-halfH], [x-halfW,y+halfH], [x,y],
    [x+halfW,y-halfH], [x+halfW,y+halfH]
  ];
  return centers.flatMap(([cx,cy])=>[
    {points:[[cx-2,cy],[cx+2,cy]],power,speed},
    {points:[[cx,cy-2],[cx,cy+2]],power,speed}
  ]);
}

export function supportedCal(c){
  return c && Number.isFinite(c.sx) && c.sx>=.5 && c.sx<=2 &&
    Number.isFinite(c.sy) && c.sy>=.5 && c.sy<=2 &&
    Number.isFinite(c.angle) && Math.abs(c.angle)<=30 &&
    (c.shear===undefined || Number.isFinite(c.shear) && Math.abs(c.shear)<=1);
}

export function fitSkew(current,width,height,{front,left,rising,falling,gap}){
  if(![width,height,front,left,rising,falling].every(v=>Number.isFinite(v)&&v>0) ||
     !Number.isFinite(gap)||Math.abs(gap)>=front)throw Error('Check the four spans and the signed front offset.');
  // For a parallelogram the two squared diagonals differ by four times U dot V.
  const cosine=(rising*rising-falling*falling)/(4*front*left);
  if(Math.abs(cosine)>=1)throw Error('These spans cannot form a usable rectangle. Check the corner labels.');
  const sum=front*front+left*left, cross=2*front*left*cosine;
  const mismatch=Math.max(Math.abs(Math.sqrt(sum+cross)-rising),Math.abs(Math.sqrt(sum-cross)-falling));
  if(mismatch>1)throw Error('Sides and diagonals disagree by more than 1 mm. Remeasure the centers and check the opposite sides before fitting.');
  const tilt=Math.asin(gap/front),corner=Math.acos(cosine);
  const ux=front*Math.cos(tilt)/width, uy=front*Math.sin(tilt)/width;
  const vx=left*Math.cos(tilt+corner)/height, vy=left*Math.sin(tilt+corner)/height;
  const det=ux*vy-uy*vx;
  // Measurements include the correction already used when these crosses were made.
  const [a,b,c,d]=bedMatrix(current);
  const xx=(a*vy-b*uy)/det, xy=(b*ux-a*vx)/det;
  const yx=(c*vy-d*uy)/det, yy=(d*ux-c*vx)/det;
  const sx=Math.hypot(xx,xy);
  const next={sx,sy:(xx*yy-xy*yx)/sx,angle:Math.atan2(-xy,xx)/rad,shear:(xx*yx+xy*yy)/sx};
  if(!supportedCal(next))throw Error('This fit exceeds the supported calibration range. Recheck the dimensions, units and front reference.');
  return {next,tilt:tilt/rad,corner:corner/rad};
}

