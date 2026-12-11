import {distance} from './core.js';

const timelines = new WeakMap();

export function timelineFor(plan) {
  if (timelines.has(plan)) return timelines.get(plan);
  let seconds = 0, edges = 0, previous = null;
  const lines = plan.lines.map(line => {
    const points = line.bed;
    const start = seconds;
    const travelFrom = previous || points[0];
    seconds += distance(travelFrom, points[0]) / 10;
    const times = new Float64Array(points.length);
    times[0] = seconds;
    for (let i=1; i<points.length; i++) {
      seconds += distance(points[i-1], points[i]) * 60 / line.speed;
      times[i] = seconds;
    }
    const firstEdge = edges;
    edges += points.length-1;
    previous = points.at(-1);
    return {points,times,start,end:seconds,travelFrom,firstEdge,power:line.power};
  });
  const timeline = {lines,seconds,edges};
  timelines.set(plan,timeline);
  return timeline;
}

function firstAtOrAfter(length, atOrAfter) {
  let low=0, high=length-1;
  while (low<high) {
    const mid=(low+high)>>>1;
    if (atOrAfter(mid)) high=mid; else low=mid+1;
  }
  return low;
}
export function poseAt(timeline,seconds) {
  if (!timeline?.lines.length) return null;
  const t=Math.max(0,Math.min(timeline.seconds,seconds));
  const index=firstAtOrAfter(timeline.lines.length,i=>timeline.lines[i].end>=t);
  const line=timeline.lines[index], travel=t<line.times[0];
  const j=travel?0:Math.max(1,firstAtOrAfter(line.times.length,i=>line.times[i]>=t));
  const a=travel?line.travelFrom:line.points[j-1], b=line.points[j];
  const start=travel?line.start:line.times[j-1];
  const f=Math.min(1,Math.max(0,(t-start)/(line.times[j]-start||1)));
  return {xy:[a[0]+(b[0]-a[0])*f,a[1]+(b[1]-a[1])*f],line:index,point:j,
    edges:line.firstEdge+(travel?0:j-1+(f>=1?1:0)),travel,power:travel?0:line.power};
}

