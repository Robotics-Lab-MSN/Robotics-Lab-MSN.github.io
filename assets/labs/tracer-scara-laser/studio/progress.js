import {distance} from './core.js';

// Keep the digital head within motion already acknowledged by the controller.
// A planner barrier confirms all preceding segments have physically finished.
export class MotionProgress {
  constructor(kind,plan=null) {
    this.kind=kind;
    this.plan=plan;
    this.start=performance.now();
    this.last=this.start;
    this.total=0;
    this.played=0;
    this.factor=1;
    this.queue=[];
    this.phase='Preparing';
  }
  begin(){
    this.motionStart=this.last=performance.now();
    this.phase=this.kind==='Trace'?'Tracing':'Running';
  }
  advance(now){
    if(!this.motionStart||this.ended!==undefined)return;
    this.played=Math.min(this.total,this.played+Math.max(0,now-this.last)/1000/this.factor);
    this.last=now;
    while(this.queue.length&&this.queue[0].end<=this.played){
      const s=this.queue.shift();
      this.position=s.b;
      if(s.line>=0)this.mark={line:s.line,point:s.point};
    }
  }
  segment(a,b,feed,line=-1,point=0){
    if(!a||!b)return;
    const now=performance.now();
    this.advance(now);
    const seconds=60*distance(a,b)/feed;
    if(!seconds)return;
    const start=this.total;
    this.total+=seconds;
    this.queue.push({a,b,start,end:this.total,line,point});
    // A continuous trace can run indefinitely. Bound display lag and retained segments.
    if(this.queue.length>64){this.played=Math.max(this.played,this.queue[0].end);this.advance(now)}
    if(this.plan&&this.total>3){
      const observed=(now-this.motionStart)/1000/this.total;
      this.factor=Math.max(.5,Math.min(20,observed));
    }
  }
  sync(){
    this.played=this.total;
    this.advance(performance.now());
  }
  finish(phase){
    if(this.ended!==undefined)return;
    this.advance(performance.now());this.ended=performance.now();this.phase=phase;
  }
  sample(now=performance.now()){
    this.advance(now);
    const s=this.queue[0];
    let position=this.position;
    if(s){
      const t=Math.max(0,Math.min(1,(this.played-s.start)/(s.end-s.start)));
      position=s.a.map((v,i)=>v+(s.b[i]-v)*t);
    }
    const full=this.phase==='Complete';
    const fraction=full?1:this.plan?Math.min(.99,this.played/Math.max(this.plan.seconds,.001)):0;
    return {position,mark:this.mark,active:s,percent:Math.floor(100*fraction),
      elapsed:((this.ended??now)-this.start)/1000,
      remaining:full?0:this.plan&&this.motionStart?Math.max(0,this.plan.seconds-this.played)*this.factor:null};
  }
}


