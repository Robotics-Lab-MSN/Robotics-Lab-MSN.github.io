import {effectivePower} from './power-access.js';
import {target,correction,distance,inside,center,interpolate} from './core.js';
import {surfaceKey,traceFeed} from './trace.js';
import {MotionProgress} from './progress.js';
class TraceStopped extends Error {}
const f=v=>Number(v).toFixed(3);
const xyz=p=>'X'+f(p[0])+' Y'+f(p[1]);
const pwm=v=>Math.floor(effectivePower(v)*255/100);
const pause=ms=>new Promise(r=>setTimeout(r,ms));
export function parsePosition(s){
  const m=/\bX:([-\d.]+)\s+Y:([-\d.]+)\s+Z:([-\d.]+)\s+Count A:\s*(-?\d+)\s*B:\s*(-?\d+)\s*Z:\s*(-?\d+)/.exec(s);
  if(!m)throw Error('Missing controller position');return m.slice(1).map(Number);
}
export function* commands(plan,progress=null){
  let last=null,currentSpeed=null,armed=false,zOffset=0;
  let lastBed=null,lineIndex=-1;
  for(const line of plan.lines){
    lineIndex++;
    const requested=line.zOffset||0;
    if(requested!==zOffset){
      yield 'M400';yield 'M5 I';armed=false;yield 'G91';yield 'G1 Z'+f(requested-zOffset)+' F150';yield 'M400';yield 'G90';currentSpeed=null;zOffset=requested;
    }
    const start=line.wrist[0];
    if(!last||distance(last,start)>.001){
      yield 'G0 '+xyz(start)+' F600 S0';currentSpeed=null;
      if(progress)progress.segment(lastBed,line.bed[0],600);
    }
    if(line.power>0&&!armed){yield 'M3 I S0';armed=true}
    for(let j=1;j<line.wrist.length;j++){
      const p=line.wrist[j];
      yield 'G1 '+xyz(p)+(line.speed!==currentSpeed?' F'+f(line.speed):'')+' S'+pwm(line.power);
      currentSpeed=line.speed;
      if(progress)progress.segment(line.bed[j-1],line.bed[j],line.speed,lineIndex,j);
    }
    last=line.wrist.at(-1);lastBed=line.bed?.at(-1);
  }
  if(last){const p=plan.lines.at(-1).wrist.at(-2);yield 'G0 '+xyz(p)+' F600 S0'}
  yield 'M400';yield 'M5 I';
  if(zOffset){yield 'G91';yield 'G1 Z'+f(-zOffset)+' F150';yield 'M400';yield 'G90'}
}
export class Device{
  constructor(profile,notify,cue=()=>{}){this.cue=cue;this.profile=profile;this.notify=notify;this.surface=null;this.stockEpoch=0;this.topZ=null;this.requireHome=false;this.port=null;this.ready=false;this.homed=false;this.busy=false;this.phase='Offline';this.log=[];}
  newStock(){this.stockEpoch++;this.surface=null;this.notify()}
  forgetReference(){this.surface=null;this.topZ=null;this.homed=false;this.parked=false}
  note(s){this.log.push(s);if(this.log.length>120)this.log.shift();this.notify()}
  status(s){this.phase=s;this.note(s)}
  async connect(){
    if(this.profile.previewOnly)throw Error('Open local Studio to connect hardware.');
    if(!navigator.serial)throw Error('Open TRACER on localhost or HTTPS in desktop Chrome or Edge for USB.');
    if(this.port)throw Error('Already connected');
    const port=await navigator.serial.requestPort();
    this.forgetReference();this.requireHome=false;
    await port.open({baudRate:115200,bufferSize:65536});this.port=port;this.cancelled=false;this.homed=false;this.ready=false;
    this.reader=port.readable.getReader();this.writer=port.writable.getWriter();this.readLoop(this.reader,port);
    try{
      await pause(1500);const info=await this.send('M115');
      if(!info.includes('MACHINE_TYPE:SCARA Laser J1-CW'))throw Error('This is not the configured SCARA controller');
      await this.send('M5 I');this.ready=info.includes('SCARA Laser J1-CW TRACER-1');
      await this.refresh();this.status(this.ready?'Connected · position unverified':'Connected · install TRACER motion firmware');
    }catch(e){await this.disconnect();throw e}
  }
  async readLoop(reader,port){
    const decoder=new TextDecoder();let tail='';
    try{
      while(true){
        const {value,done}=await reader.read();if(done)break;
        tail+=decoder.decode(value,{stream:true});
        let n;while((n=tail.indexOf('\n'))>=0){
          const row=tail.slice(0,n).trim();tail=tail.slice(n+1);if(!row)continue;
          if(/^start$|halted|kill\(\)/i.test(row)){this.ready=false;this.forgetReference()}
          const pending=this.pending;
          if(pending){
            pending.lines.push(row);
            if(/^(?:Error|!!|start\b)|unknown command|home [XYZ ]+ first|kill\(\)/i.test(row))pending.error=row;
            if(/^ok\b/i.test(row)||/^!!|halted|kill\(\)|^start$/i.test(row)){
              this.pending=null;clearTimeout(pending.timer);
              if(pending.error)pending.reject(Error(pending.error));else pending.resolve(pending.lines.join('\n'));
            }
          }else if(/^start|halted|kill\(\)/i.test(row)){this.ready=false;this.homed=false;this.status('Controller reset · reconnect')}
        }
      }
    }catch(e){this.note(e.message)}finally{
      reader.releaseLock();
      if(this.port===port){this.forgetReference();this.ready=false;this.rejectPending('USB connection ended');this.status('Disconnected · reconnect and home');}
    }
  }
  rejectPending(message){if(this.pending){clearTimeout(this.pending.timer);this.pending.reject(Error(message));this.pending=null}}
  async send(cmd,timeout=12000){
    if(!this.port||!this.writer)throw Error('Connect the controller first');
    if(this.traceSession?.stopped&&/^(G0|G1|G28|M1102|M1103|M3)( |$)/.test(cmd))throw new TraceStopped();
    if(this.busy&&!this.ready&&cmd!=='M5 I')throw Error('Controller session ended. Reconnect before moving.');
    if(this.pending)throw Error('Previous command is still pending');
    if(this.cancelled&&!['M5 I','M410'].includes(cmd))throw Error('Operation stopped');
    const promise=new Promise((resolve,reject)=>{this.pending={resolve,reject,lines:[],timer:setTimeout(()=>{this.rejectPending('Controller timed out · reconnect and home');void this.stop()},timeout)}});
    this.writer.write(new TextEncoder().encode(cmd+'\n')).catch(e=>this.rejectPending(e.message));
    return promise;
  }
  async disconnect(){
    if(this.busy)throw Error('Stop the active operation first');
    const port=this.port;this.port=null;this.ready=false;this.forgetReference();this.cancelled=false;
    try{await this.reader?.cancel()}catch{}try{this.writer?.releaseLock();await port?.close()}catch{}
    this.reader=null;this.writer=null;this.status('Offline');
  }
  async stop(){
    this.progress?.finish('Stopped');
    this.cancelled=true;this.forgetReference();this.ready=false;
    this.rejectPending('Operation stopped');
    if(this.writer)await this.writer.write(new TextEncoder().encode('M112\n')).catch(()=>{});
    this.status('Stopped · reset and reconnect');this.cue('error');
  }
  async refresh(){this.pos=parsePosition(await this.send('M114'));this.switches=await this.send('M119');this.notify()}
  async perform(work){
    if(this.busy)throw Error('Another machine operation is running');
    if(!this.ready||!this.port)throw Error('Connect the matching TRACER-1 firmware before moving');
    this.busy=true;this.cancelled=false;this.notify();
    try{await this.send('M5 I');await this.send('G21');await this.send('G90');
      const cfg=await this.send('M503');
      if(!/M92 X177\.78 Y134\.00 Z2560\.00\b/.test(cfg)||!/M420 S0\b/.test(cfg)||!/M665 [^\n]*P-0\.02 T-28\.00/.test(cfg))throw Error('Stored machine calibration differs from this profile');
      const limits=await this.send('M211');if(!limits.includes('M211 S1'))throw Error('Machine travel limits are disabled');
      const lim=key=>{const m=new RegExp(key+':\\s*X\\s*([-\\d.]+)\\s+Y\\s*([-\\d.]+)\\s+Z\\s*([-\\d.]+)').exec(limits);if(!m)throw Error('Cannot read travel limits');return m.slice(1).map(Number)};
      this.low=lim('Min');this.high=lim('Max');
      const trusted=(await this.send('M1100')).includes('TRACER trusted:1');
      if(!trusted)this.forgetReference();
      this.homed=trusted&&!this.requireHome;
      await this.refresh();
      if(this.homed&&this.switches.includes('z_max: TRIGGERED'))this.topZ=this.pos[2];
      await work();await this.refresh();
      this.status(this.parked?'Parked':'Ready');
    }catch(e){this.progress?.finish(this.cancelled?'Stopped':'Interrupted');this.forgetReference();this.requireHome=true;if(!this.cancelled){try{await this.send('M5 I')}catch{}}this.status(e.message);if(!this.cancelled)this.cue('error');throw e}
    finally{this.busy=false;this.notify()}
  }
  checkLimits(p){if(!p.every((v,i)=>Number.isFinite(v)&&v>=this.low[i]-.001&&v<=this.high[i]+.001))throw Error('Active controller travel limit exceeded')}
  async home(){
    this.forgetReference();this.status('Homing');
    const drivers=await this.send('M122 X Y');if(!['X','Y'].every(a=>drivers.includes('Testing '+a+' connection... OK')))throw Error('Check arm driver connection and motor power');
    const t=performance.now();await this.send('G28',360000);await this.refresh();
    if(!['x_min','y_min','z_max'].every(s=>this.switches.includes(s+': TRIGGERED')))throw Error('Home switches did not confirm');
    this.homed=true;this.requireHome=false;this.topZ=this.pos[2];this.note('Home cycle '+((performance.now()-t)/1000).toFixed(1)+' s');
  }
  async top(){
    await this.send('M5 I');await this.refresh();
    if(!this.switches.includes('z_max: TRIGGERED')){
      const inWorkPose=this.pos[4]>0&&this.pos[4]/134<170;
      if(this.homed&&inWorkPose&&this.topZ!==null&&this.pos[2]<this.topZ-.04){
        this.status('Raising Z');
        await this.moveZ(this.topZ);
      }
      if(!this.switches.includes('z_max: TRIGGERED')){
        this.surface=null;this.status('Homing Z');
        await this.send('G28 Z',240000);await this.refresh();
      }
    }
    if(!this.switches.includes('z_max: TRIGGERED'))throw Error('Upper Z switch did not confirm');
    this.topZ=this.pos[2];
  }
  async joints(a,b){
    await this.refresh();if(!this.homed||!this.switches.includes('z_max: TRIGGERED'))throw Error('Home and top clearance required');
    const da=a-this.pos[3]/177.78,db=b-this.pos[4]/134;
    if(Math.max(Math.abs(da),Math.abs(db))>.02){
      const r=await this.send('M1103 A'+f(a)+' B'+f(b),180000);
      if(!r.includes('TRACER joints complete'))throw Error('Joint move was not confirmed');
    }await this.refresh();
    if(Math.abs(this.pos[3]/177.78-a)>.2||Math.abs(this.pos[4]/134-b)>.2||!this.switches.includes('z_max: TRIGGERED'))throw Error('Joint position or top clearance check failed');
  }
  async park(alreadyAtHome=false){
    const atSwitches=this.homed&&['x_min','y_min','z_max'].every(k=>this.switches.includes(k+': TRIGGERED'));
    if(!alreadyAtHome&&!atSwitches)await this.home();this.status('Parking');
    // Far limit is taught at B=26001 counts, not a second hardware switch.
    await this.joints(this.pos[3]/177.78,this.profile.parkB);
    if(!this.switches.includes('x_min: TRIGGERED')||!this.switches.includes('y_min: open'))throw Error('Unexpected park switch state');
    this.parked=true;
  }
  async working(point,tip){
    const t=target(point,tip,this.profile);this.checkLimits(t.wrist);
    if(!this.homed||this.parked||this.pos[4]/134>=170)await this.home();
    await this.top();
    if(!this.switches.includes('z_probe: TRIGGERED'))throw Error('Stow the probe before moving the arms');
    if(this.pos[4]<0){
      if(!['x_min','y_min'].every(k=>this.switches.includes(k+': TRIGGERED'))||Math.abs(this.pos[3]/177.78+92.02)>.12||Math.abs(this.pos[4]/134+153)>.12)throw Error('Unexpected folded position. Home before positioning.');
      const approach=target(center,this.profile.probe,this.profile);
      await this.joints(approach.a,approach.b);
    }
    await this.joints(t.a,t.b);
    await this.refresh();
    if(distance(this.pos,t.wrist)>.2)throw Error('Controller XY does not match calibrated target');
    this.parked=false;
  }
  async probe(point,key=null,repeat=false){
    const previous=this.surface,epoch=this.stockEpoch;
    this.surface=null;
    const wrist=target(point,this.profile.probe,this.profile).wrist;
    if(repeat&&this.homed&&previous?.key===key&&this.topZ!==null&&distance(this.pos,wrist)<.2){
      await this.moveZ(Math.min(this.topZ,previous.z+15));
    }else await this.working(point,this.profile.probe);
    this.status('Measuring stock height');
    const before=performance.now(),reply=await this.send('M1102',230000);
    const m=/TRACER surface Z:\s*([-\d.]+)/.exec(reply);if(!m)throw Error('Surface contact was not confirmed');
    await this.refresh();const z=Number(m[1]);
    if(!this.switches.includes('z_probe: TRIGGERED')||Math.abs(this.pos[2]-z)>.04)throw Error('Contact height or probe stow mismatch');
    this.surface=key===null||epoch!==this.stockEpoch?null:{key,z};
    this.note('Surface '+z.toFixed(2)+' mm · '+((performance.now()-before)/1000).toFixed(1)+' s');return z;
  }
  async heights(project){
    if(!inside(project.probe,project.stock))throw Error('Place the probe on the stock');
    const key=surfaceKey(project);
    const reusable=this.surface?.key===key&&this.homed&&!this.parked&&this.pos[4]>0&&this.pos[4]/134<170&&this.switches.includes('z_probe: TRIGGERED');
    const z=reusable?this.surface.z:await this.probe(correction(project.probe,project.cal),key);
    const focus=z+this.profile.focus_shift,clear=Math.max(z,focus)+5;
    if(![focus,clear].every(h=>Number.isFinite(h)&&h>=this.low[2]&&h<=this.high[2]))throw Error('Focus or clearance exceeds Z travel');
    if(reusable)this.note('Using measured surface Z '+z.toFixed(2)+' mm');
    return {focus,clear};
  }
  async moveZ(z){if(Math.abs(this.pos[2]-z)<.005)return;this.checkLimits([this.pos[0],this.pos[1],z]);const before=[...this.pos];await this.send('G1 Z'+f(z)+' F150');await this.send('M400',180000);await this.refresh();if(Math.abs(this.pos[2]-z)>.04||Math.abs(before[2]+(this.pos[5]-before[5])/2560-z)>.04)throw Error('Z target was not reached')}
  async trace(setup,session){
    this.traceSession=session;
    this.progress=new MotionProgress('Trace');this.notify();
    try{await this.followFrame(setup,session)}
    catch(e){if(!(e instanceof TraceStopped)){this.progress.finish('Interrupted');throw e}}
    finally{
      this.traceSession=null;
      if(this.ready&&!this.cancelled){await this.send('M5 I',120000);this.progress.sync()}
      this.progress.finish('Trace stopped');this.notify();
    }
  }
  async followFrame(setup,session){
    let frame=session.read();
    if(!frame||session.stopped)return;
    const {focus,clear}=await this.heights(setup);
    if(session.stopped)return;
    await this.moveZ(Math.max(this.pos[2],clear));
    let cursor=this.pos.slice(0,2),active=null,index=0,armed=false,atFocus=false;
    this.status('Live trace · 1%');
    let bedCursor=null;
    this.progress.begin();
    while(!session.stopped){
        frame=session.read();
        if(!frame)break;
        if(frame!==active){
          // Finish the short queued moves, blank the beam and follow only the latest edit.
          if(armed){await this.send('M5 I');this.progress.sync();armed=false;continue}
          for(const point of frame.wrist)this.checkLimits(point);
          index=0;
          for(let i=1;i<frame.wrist.length;i++)
            if(distance(cursor,frame.wrist[i])<distance(cursor,frame.wrist[index]))index=i;
          const start=frame.wrist[index];
          const travel=interpolate([cursor,start],1);
          const departure=bedCursor;
          for(let j=1;j<travel.length;j++){
            const pt=travel[j];
            if(session.stopped||session.read()!==frame)break;
            await this.send('G0 '+xyz(pt)+' F'+traceFeed+' S0');cursor=pt;
            if(departure){
              const nextBed=departure.map((v,k)=>v+(frame.bed[index][k]-v)*j/(travel.length-1));
              this.progress.segment(bedCursor,nextBed,traceFeed);bedCursor=nextBed;
            }
          }
          if(session.stopped||session.read()!==frame)continue;
          await this.send('M400',120000);
          if(session.stopped||session.read()!==frame)continue;
          if(!atFocus){
            await this.refresh();
            if(distance(this.pos,start)>.2)throw Error('Trace start position mismatch');
            await this.moveZ(focus);atFocus=true;
          }
          active=frame;bedCursor=frame.bed[index];
          this.progress.frame=frame;this.progress.sync();
          continue;
        }
        if(!armed){
          await this.send('M3 I S0');armed=true;
          continue;
        }
        index=(index+1)%frame.wrist.length;
        const next=frame.wrist[index];
        await this.send('G1 '+xyz(next)+' F'+traceFeed+' S'+pwm(1));
        this.progress.segment(bedCursor,frame.bed[index],traceFeed);
        cursor=next;bedCursor=frame.bed[index];
    }
  }
  async job(plan,project,{dry=false,park=false}={}){
    const progress=this.progress=new MotionProgress(dry?'Dry run':'Engraving',plan);this.notify();
    for(const l of plan.lines)for(const pt of l.wrist)this.checkLimits(pt);
    const {focus,clear}=await this.heights(project);
    for(const line of plan.lines)this.checkLimits([...line.wrist[0],focus+(line.zOffset||0)]);
    this.checkLimits([...plan.lines[0].wrist[0],focus]);await this.moveZ(clear);
    const start=plan.lines[0].wrist[0];await this.send('G0 '+xyz(start)+' F600 S0');await this.send('M400',60000);
    await this.refresh();if(distance(this.pos,start)>.2)throw Error('Drawing start mismatch');
    if(!dry)await this.moveZ(focus);
    progress.begin();this.status(dry?'Dry run in progress':'Engraving');this.cue('start');
    for(const cmd of commands(dry?{lines:plan.lines.map(l=>({...l,power:0,zOffset:0}))}:plan,progress)){
      if(this.cancelled)throw Error('Stopped');
      await this.send(cmd,cmd==='M400'?120000:30000);
      if(cmd==='M400')progress.sync();
    }
    progress.sync();progress.phase=park?'Finishing and parking':'Finishing';
    await this.refresh();await this.moveZ(clear);if(park)await this.park();
    progress.finish('Complete');this.notify();this.cue('complete');
  }
}
