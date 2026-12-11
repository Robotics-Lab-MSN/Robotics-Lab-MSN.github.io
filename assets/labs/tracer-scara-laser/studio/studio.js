import {skewSizes,skewMarks,fitSkew,supportedCal} from './skew.js';
import {W,H,center,bedMatrix,identity,localFit,rect,coords,correction,target,inside,bounds,validatePlan,framePolygon} from './core.js';
import {artwork,importSVG,importImage,operations,fromBedPaths,primitive} from './art.js';
import {timelineFor,poseAt} from './timeline.js';
import {Device,commands} from './device.js?v=power-limit-1';
import {effectivePower, powerLimit, lockPower, unlockPower} from './power-access.js';
import {framePath,surfaceKey,traceFrame,traceFeed} from './trace.js';
import {shapeNames,libraryShape,loadLettering,textArtwork} from './creation.js';
import {soundsEnabled, toggleSounds, unlockSounds, playCue} from './studio-sounds.js';
const icon=name=>'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="ui-icon" aria-hidden="true" focusable="false"><use href="studio-icons.svg#'+name+'"></use></svg>';
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const rounded=n=>Number(n.toFixed(3));
const field=(title,key,v,extra='')=>'<label>'+title+'<input type="number" step="any" data-field="'+key+'" value="'+rounded(v)+'" '+extra+'></label>';
const select=(title,key,items,v)=>'<label>'+title+'<select data-field="'+key+'">'+items.map(x=>'<option '+(x===v?'selected':'')+'>'+esc(x)+'</option>').join('')+'</select></label>';
const button=(id,title,cl='')=>'<button type="button" data-action="'+id+'" class="'+cl+'">'+title+'</button>';
const viewChoice={Prepare:false,Preview:true,Run:false};
let twin=null,twinLoad=null,twinError='',scenePlan,sceneSetup='',viewRequest=0;
let playing=false,playFrame=0,previewSeconds=0,knownPlan=null;
function in3D(){return viewChoice[mode]&&!twinError}
function stopPlayback(){
  playing=false;cancelAnimationFrame(playFrame);$('playTwin').textContent='Play';$('playTwin').setAttribute('aria-pressed','false');
}
function syncTwin(){
  if(!in3D()||!twin||!profile)return;
  const motion=device?.progress;
  const run=(mode==='Run'||(mode==='Prepare'&&motion?.kind==='Trace'&&motion.ended===undefined))?motion:null;
  const plan=run?.plan||cache;
  const setup=surfaceKey(project);
  if(scenePlan!==plan||sceneSetup!==setup){twin.setPlan(plan,project);scenePlan=plan;sceneSetup=setup}
  twin.setFrame(run?.kind==='Trace'&&run.ended===undefined?run.frame:null);
  if(knownPlan!==plan){knownPlan=plan;previewSeconds=plan&&mode==='Preview'?timelineFor(plan).seconds*Number($('scrub').value)/1000:0;stopPlayback()}
  const tl=plan?timelineFor(plan):null, sample=run?.sample();
  let pose={xy:[140,90]},label='Model view';
  if(sample?.position&&run.ended===undefined&&['Tracing','Running'].includes(run.phase)){
    const mark=sample.mark;
    pose={xy:sample.position,edges:mark&&run.plan&&tl?tl.lines[mark.line].firstEdge+mark.point:0,
      deltaZ:device.surface&&device.pos?device.pos[2]-device.surface.z-profile.focus_shift:0,
      marking:run.kind==='Trace'||run.kind==='Engraving'&&sample.active?.line>=0&&plan.lines[sample.active.line].power>0};
    label='Estimated live position';
  }else if(mode==='Run'&&device?.ready&&device.homed&&device.pos){
    const [,,z,a,b]=device.pos, focus=device.surface?device.surface.z+profile.focus_shift:null;
    pose={joints:[a/177.78,b/134],deltaZ:focus===null?0:z-focus,edges:run?.phase==='Complete'&&tl?tl.edges:0};label='Last controller position';
  }else if(tl&&mode==='Preview'){
    const p=poseAt(tl,previewSeconds);pose={...p,marking:playing&&p.power>0};label='Toolpath rehearsal';
  }
  twin.pose(pose,profile);
  $('twinStatus').textContent=label;
  $('twinClock').textContent=mode==='Preview'&&tl?duration(previewSeconds)+' / '+duration(tl.seconds):'';
  $('playTwin').disabled=!tl;$('cameraWork').disabled=!tl;
}
function updateViewChrome(){
  const three=in3D();
  $('stage').classList.toggle('is-twin',three);$('twinViewport').hidden=!three;
  $('plateView').setAttribute('aria-pressed',String(!three));$('armView').setAttribute('aria-pressed',String(three));
  $('twinPlayback').hidden=!(three&&mode==='Preview');
  $('cameraReset').hidden=!three;
  const overlay=$('armOverlay');if(overlay)overlay.closest('label').hidden=three;
  const pathHint=$('pathHint');if(pathHint)pathHint.textContent=three?'Play or scrub to rehearse the toolpath. The machine stays still.':'Orange shows engraving. Dashed lines show travel.';
  $('snap').hidden=three||mode!=='Prepare';for(const id of ['fit','zoomIn','zoomOut','zoomText'])$(id).hidden=three;
  $('stage').setAttribute('aria-label',three?'3D arm view':'2D build plate');
  $('pointer').hidden=three;$('plateKey').hidden=three;
  if(twin)twin.show(three);
}
async function setViewport(three){
  const token=++viewRequest;
  viewChoice[mode]=three;stopPlayback();updateViewChrome();
  if(!three||twinError){plate();return}
  try{
    if(!twin){
      $('twinStatus').textContent='Loading the arm…';
      twinLoad??=import('./twin.js').then(m=>m.openTwin($('twinViewport'),fallbackTwin));
      twin=await twinLoad;
    }
  }catch(err){fallbackTwin('3D is unavailable on this device. Showing the 2D plate.');console.warn(err);return}
  if(token!==viewRequest||!in3D())return;
  updateViewChrome();
  if(!cache&&project.objects.some(o=>o.enabled))try{await getPlan()}catch(e){if(token===viewRequest)message(e.message)}
  if(token===viewRequest){syncTwin();usbUI()}
}
function fallbackTwin(msg){
  twinError=msg;
  if(mode==='Preview'&&!previewSeconds)$('scrub').value=1000;
  stopPlayback();updateViewChrome();$('armView').disabled=true;$('armView').title=msg;plate();message(msg);
}
$('plateView').onclick=()=>setViewport(false);$('armView').onclick=()=>setViewport(true);
$('cameraWork').onclick=()=>twin?.frameWork();
$('cameraReset').onclick=()=>twin?.reset();
$('playTwin').onclick=()=>{
  if(playing){stopPlayback();syncTwin();return}
  if(!cache||!in3D()||mode!=='Preview')return;
  const tl=timelineFor(cache);
  if(previewSeconds>=tl.seconds)previewSeconds=0;
  playing=true;$('playTwin').textContent='Pause';$('playTwin').setAttribute('aria-pressed','true');
  let last=performance.now();
  function tick(now){
    if(!playing||document.hidden||mode!=='Preview'||!in3D()){stopPlayback();return}
    previewSeconds=Math.min(tl.seconds,previewSeconds+(now-last)/1000*Number($('twinSpeed').value));last=now;
    $('scrub').value=Math.round(1000*previewSeconds/(tl.seconds||1));
    if(previewSeconds>=tl.seconds)stopPlayback();
    syncTwin();if(playing)playFrame=requestAnimationFrame(tick);
  }
  playFrame=requestAnimationFrame(tick);
};
document.addEventListener('visibilitychange',()=>{if(document.hidden)stopPlayback();else if(in3D()){twin?.show(true);syncTwin()}});


function empty(){return {version:1,name:'Untitled project',objects:[],stock:{x:0,y:0,w:W,h:H},probe:[140,90],cal:{...localFit},revision:'',park:false};}
let project=empty(), selected='',mode='Prepare',tool='Select',snap=true,zoom=1,drag=null,draft=[],cache=null,generation=0,history=[],future=[],profile=null,device;
let connecting=false,hoverPoint=null;
let trace=null,frameRevision=0,setupKey=surfaceKey(project);
const object=()=>project.objects.find(o=>o.id===selected);
const presets=Object.assign({'Cardboard · test':{power:15,speed:600,spacing:.3,passes:1},'Plywood · test':{power:15,speed:600,spacing:.25,passes:1}},readLocal('tracer.materials',{}));
function readLocal(key,fallback){try{return JSON.parse(localStorage.getItem(key))??fallback}catch{return fallback}}
function message(s){$('message').textContent=s;$('message').title=s}
function remember(){pushHistory(JSON.stringify(project))}
function pushHistory(snapshot){history.push(snapshot);if(history.length>25)history.shift();future=[]}
function persistProject(){try{localStorage.setItem('tracer.project',JSON.stringify(project))}catch{message('Browser storage is full. Save a project file.')}}
function save(){stopPlayback();cache=null;generation++;frameRevision++;
  const key=surfaceKey(project);
  if(key!==setupKey){changedStock();setupKey=key;reachLayer=reach()}
  if(device?.progress?.ended!==undefined)device.progress=null;
  persistProject();render();
  if(in3D()||mode!=='Prepare'){
    const g=generation;
    getPlan().then(()=>{if(g===generation){plate();usbUI()}}).catch(e=>{if(g===generation){message(e.message);$('estimate').textContent=e.message}});
  }
}
function edit(fn){remember();fn();save()}
function changedStock(){
  if(trace)stopTrace('Stock setup changed');
  device?.newStock();
}
function undo(back=true){const src=back?history:future,dst=back?future:history;if(!src.length)return;dst.push(JSON.stringify(project));project=JSON.parse(src.pop());selected=project.objects.at(-1)?.id||'';save()}
function add(list){viewChoice.Prepare=false;edit(()=>{project.objects.push(...list);selected=list.at(-1).id});setMode('Prepare')}
function pathD(paths){return paths.map(line=>line.map(([x,y],i)=>(i?'L':'M')+x.toFixed(2)+' '+(H-y).toFixed(2)).join(' ')).join(' ')}
function bg(){
  let labels='';
  for(let x=0;x<=W;x+=20)labels+='<text x="'+x+'" y="-3" text-anchor="middle">'+x+'</text>';
  for(let y=0;y<=H;y+=20)labels+='<text x="-3" y="'+(H-y+1)+'" text-anchor="end">'+y+'</text>';
  return '<defs><pattern id="unreachable" width="2" height="2" patternUnits="userSpaceOnUse"><rect width="2" height="2" fill="#282b33" opacity=".58"/><path d="M0 2L2 0" stroke="#777b85" stroke-width=".15" opacity=".43"/></pattern><pattern id="minor" width="5" height="5" patternUnits="userSpaceOnUse"><path d="M5 0H0V5" fill="none" stroke="#55565d" stroke-width=".22"/></pattern><pattern id="major" width="20" height="20" patternUnits="userSpaceOnUse"><rect width="20" height="20" fill="url(#minor)"/><path d="M20 0H0V20" fill="none" stroke="#686970" stroke-width=".36"/></pattern></defs><rect width="280" height="180" fill="#404147" stroke="#81828b" stroke-width=".5"/><rect width="280" height="180" fill="url(#major)"/><g font-size="3.3" fill="#b4b3bc" font-family="Consolas, monospace">'+labels+'<text x="140" y="187" text-anchor="middle" letter-spacing="1.4">FRONT</text></g>';
}
let reachLayer='';
function reach(){if(!profile)return '';let tiles='';for(let x=2.5;x<W;x+=5)for(let y=2.5;y<H;y+=5){try{target(correction([x,y],project.cal),profile.beam,profile)}catch{tiles+='<rect x="'+(x-2.5)+'" y="'+(H-y-2.5)+'" width="5" height="5"/>'}}return '<g fill="url(#unreachable)">'+tiles+'</g>'}
function plate(){
  if(in3D()){drawLive();return}
  const s=project.stock,p=project.probe;let markup=bg()+reachLayer;
  markup+='<rect x="'+s.x+'" y="'+(H-s.y-s.h)+'" width="'+s.w+'" height="'+s.h+'" stroke="#c1b9a0" fill="none" stroke-dasharray="2 2" stroke-width=".45"/>';
  for(const o of project.objects){
    const color=selected===o.id?'#ff9758':'#d5d3c7';const op=o.enabled?1:.25;
    markup+='<g data-object="'+esc(o.id)+'" opacity="'+op+'">';
    if(mode==='Prepare'||!cache){
      if(o.image){
        const [cx,cy,cw,ch]=o.crop||[0,0,100,100];
        markup+='<g transform="translate('+o.x+','+(H-o.y)+') rotate('+(-o.angle)+') scale('+(o.mirror?-1:1)+' 1)"><svg x="'+(-o.w/2)+'" y="'+(-o.h/2)+'" width="'+o.w+'" height="'+o.h+'" viewBox="'+[cx,cy,cw,ch].join(' ')+'" preserveAspectRatio="none"><image href="'+esc(o.image)+'" width="100" height="100" preserveAspectRatio="none"/></svg></g>';
      }else markup+='<path d="'+pathD(o.paths.map(l=>l.map(p=>coords(o,p))))+'" stroke="'+color+'" stroke-width=".42" fill="'+(o.mode==='Fill'?color:'none')+'" fill-rule="evenodd" fill-opacity=".42" stroke-linejoin="round"/>';
    }
    if(mode==='Prepare'){
      const outline=pathD([rect(0,0,1,1).map(p=>coords(o,p))]);
      markup+='<path d="'+outline+'" fill="transparent" stroke="'+(selected===o.id?'#ffa469':'none')+'" stroke-width=".35" stroke-dasharray="1.6 1.1"/>';
      if(o.id===selected)for(const pt of [[0,0],[0,1],[1,0],[1,1]]){const [x,y]=coords(o,pt);markup+='<rect x="'+(x-.75)+'" y="'+(H-y-.75)+'" width="1.5" height="1.5" fill="#ff9a60"/>'}
    }markup+='</g>';
  }
  const livePlan=mode==='Run'?device?.progress?.plan:null;
  if(mode!=='Prepare'&&(livePlan||cache)){
    const plan=livePlan||cache,lines=plan.lines,tl=timelineFor(plan);
    const partial=!livePlan&&mode==='Preview'&&Number($('scrub').value)<1000?poseAt(tl,Number($('scrub').value)/1000*tl.seconds):null;
    let last=null,end=null,draw=Array.from({length:16},()=>[]),maxPower=Math.max(1,...lines.slice(0,10000).map(l=>l.power)),moves=[],step=[];
    for(let i=0;i<lines.length;i++){if(partial&&i>partial.line)break;const l=lines[i];
      if(partial&&i===partial.line&&partial.travel){if(last)moves.push([last,partial.xy]);end=partial.xy;break}
      const part=partial&&i===partial.line?[...l.bed.slice(0,partial.point),partial.xy]:l.points;if(last)moves.push([last,part[0]]);if(l.power>0)draw[Math.max(1,Math.min(15,Math.round(l.power/maxPower*15)))].push(part);else step.push(part);end=last=part.at(-1)}
    markup+='<g fill="none" opacity="'+(livePlan?.lines?'.32':'1')+'"><path stroke="#9fb8c8" stroke-width=".25" stroke-dasharray="1.5 1" d="'+pathD(moves)+'"/>'+draw.map((runs,i)=>'<path stroke="#ffa062" opacity="'+(i/15)+'" stroke-width=".45" d="'+pathD(runs)+'"/>').join('')+'<path stroke="#9fb8c8" stroke-width=".4" d="'+pathD(step)+'"/></g>';
    if(end&&$('armOverlay')?.checked){
      const {a,b}=target(correction(end,project.cal),profile.beam,profile);
      const theta=(a-profile.straight[0]+90)*Math.PI/180,elbow=[140+228.15*Math.cos(theta),-130+228.15*Math.sin(theta)];
      markup+='<path d="'+pathD([[[140,-130],elbow,end]])+'" fill="none" stroke="#b7cfcc" stroke-width="2" opacity=".55"/>';
    }
  }
  markup+='<g transform="translate('+p[0]+','+(H-p[1])+')" pointer-events="none" stroke="#9ad9c4" fill="none" stroke-width=".5"><circle r="2"/><path d="M-3 0H3 M0 -3V3"/></g>';
  markup+='<g id="liveLayer" pointer-events="none"></g>';
  if(draft.length){
    const preview=tool==='Polyline'&&hoverPoint?[...draft,hoverPoint]:draft;
    markup+='<path pointer-events="none" d="'+pathD([preview])+'" fill="none" stroke="#ffc59b" stroke-width=".65"/>';
    if(tool==='Polyline')for(const [x,y] of draft)markup+='<circle pointer-events="none" cx="'+x+'" cy="'+(H-y)+'" r=".65" fill="#ffc59b"/>';
  }
  const vw=330/zoom,vh=208/zoom;$('plate').setAttribute('viewBox',[140-vw/2,90-vh/2,vw,vh].join(' '));$('plate').innerHTML=markup;drawLive();$('zoomText').textContent=Math.round(zoom*100)+'%';
}
function render(){
  $('projectName').value=project.name;$('count').textContent=project.objects.length;
  $('objects').innerHTML=project.objects.map(o=>'<button data-id="'+esc(o.id)+'" class="'+(o.id===selected?'active':'')+'"><span>'+ icon(o.lettering?'type':o.image?'image':'shapes')+'</span>'+esc(o.name)+'<small>'+esc(o.mode)+'</small></button>').join('')||'<p class="dim">No artwork</p>';
  $('viewTitle').textContent={Prepare:'Build plate',Preview:'Toolpath preview',Run:'Machine control'}[mode];
  document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===mode));
  $('drawbar').hidden=mode!=='Prepare';$('drawbar').style.display=mode==='Prepare'?'grid':'none';$('previewBar').hidden=mode==='Prepare';
  $('undo').disabled=!history.length;$('redo').disabled=!future.length;
  panel();updateViewChrome();plate();usbUI();
}
const expandedSettings=new Set();
$('panel').addEventListener('toggle',e=>{
  const name=e.target.dataset.disclosure;
  if(!name||!e.target.isConnected)return;
  if(e.target.open)expandedSettings.add(name);else expandedSettings.delete(name);
},true);
function panel(){
  $('panelTitle').textContent={Prepare:'Object settings',Preview:'Job preview',Run:'Machine'}[mode];
  if(mode==='Prepare'){
    const o=object();
    $('panel').innerHTML=(o?'<div class="group"><strong>'+esc(o.name)+'</strong>'+(o.lettering?button('editText','Edit text','edit-text'):'')+'<div class="grid">'+field('X center · mm','x',o.x)+field('Y center · mm','y',o.y)+field('Width · mm','w',o.w)+field('Height · mm','h',o.h)+field('Rotation · °','angle',o.angle)+select('Process','mode',o.image?['Raster']:['Outline','Cut','Fill'],o.mode)+'</div><div class="row">'+button('mirror','Mirror')+button('center','Center')+button('duplicate','Duplicate')+'</div><div class="row">'+button('delete','Delete')+'</div></div><div class="group"><h3>Engraving</h3>'+select('Material settings','preset',['Select preset',...Object.keys(presets)],'Select preset')+'<div class="grid">'+field('Power · %','power',effectivePower(o.power),'min="0" max="'+powerLimit()+'"')+field('Speed · mm/min','speed',o.speed)+'</div>'+powerControls(o)+'<details class="machine-details" data-disclosure="engraving"><summary>More settings</summary><div class="grid">'+field('Passes','passes',o.passes)+field('Line spacing · mm','spacing',o.spacing)+'</div><div class="row">'+button('savePreset','Save preset')+'</div>'+(project.objects.length>1?'<div class="row">'+button('up','Engrave earlier')+button('down','Engrave later')+'</div>':'')+'</details>'+'<label class="check-label"><input type="checkbox" data-field="enabled" '+(o.enabled?'checked':'')+'>Include in job</label></div>':'<p>Select artwork to edit its settings.</p>')+(o?.image?'<div class="group">'+select('Image processing','method',['Grayscale','Threshold','Dither'],o.method)+'<div class="grid">'+field('Contrast','contrast',o.contrast)+field('Threshold · 0–255','threshold',o.threshold)+'</div><h3>Crop · % of image</h3><div class="grid">'+['Left','Top','Width','Height'].map((k,i)=>field(k,'crop'+i,o.crop[i])).join('')+'</div></div>':'')+common();
  }else if(mode==='Preview'){
    $('panel').innerHTML='<div class="group"><h3>Path display</h3><p id="pathHint">Orange shows engraving. Dashed lines show travel.</p><label class="check-label"><input type="checkbox" id="armOverlay">Show SCARA arm</label></div>'+common()+'<div class="row">'+button('export','Export G-code')+'</div>';
    $('armOverlay').onchange=plate;
  }else{
    $('panel').innerHTML='<div class="group"><strong id="phase"></strong><div class="row">'+button('home','Home')+button('park','Tuck away')+button('probe','Probe')+'</div><label class="check-label"><input data-field="park" type="checkbox" '+(project.park?'checked':'')+'>Tuck after Home or job</label></div>'+common()+'<div class="group"><h3>Framing</h3><div class="grid"><label>Boundary<select id="boundary"><option>Artwork</option><option>Stock</option><option>Build area</option></select></label><label>Beam<select id="framePower"><option value="0">Off · dry run</option><option value="1">1% moving trace</option></select></label></div>'+button('frame','Frame boundary')+'</div><div class="row">'+button('dry','Dry run job')+button('stop','Stop machine','danger')+'</div><details class="machine-details" data-disclosure="diagnostics"><summary>Diagnostics</summary><pre id="positions"></pre><div class="row">'+button('jog','Jog head')+button('refresh','Refresh status')+button('repeat','Test probe')+button('zcheck','Check Z travel')+'</div><details data-disclosure="log"><summary>Machine log</summary><pre id="log"></pre></details></details>';
  }
  for(const d of $('panel').querySelectorAll('details[data-disclosure]'))d.open=expandedSettings.has(d.dataset.disclosure);
}
function powerControls(o){
  const note=o.power>powerLimit()?'<small>Saved at '+rounded(o.power)+'%. This tab uses 15%.</small>':'';
  return note+'<div class="row">'+button('powerLimit',powerLimit()===15?'Unlock above 15%':'Restore 15% limit')+'</div>';
}
function limitedJobNote(){
  return project.objects.some(o=>o.enabled && o.power>powerLimit())
    ? '<p class="modal-help">This job is limited to 15%. Unlock higher power in Prepare to use the saved settings.</p>' : '';
}
function common(){return (mode==='Prepare'?'':limitedJobNote())+ '<div class="group"><h3>Bed setup</h3><p class="muted-field">Stock '+project.stock.w+' × '+project.stock.h+' mm<br>Probe X '+project.probe[0]+'　Y '+project.probe[1]+'</p><div class="row">'+button('stock','Stock size')+button('newStock','New stock')+'</div><small id="surfaceNote"></small><details class="machine-details" data-disclosure="bed"><summary>Bed adjustments</summary><div class="row">'+button('pick','Set probe point')+button('skew','Quick skew test')+button('cal','Calibration')+'</div></details></div>'}
function duration(seconds){
  const n=Math.max(0,Math.ceil(seconds)),h=Math.floor(n/3600),m=Math.floor(n/60)%60;
  return (h?h+'h ':'')+(h||m?m+'m ':'')+(n%60)+'s';
}
function drawLive(){
  if(in3D())syncTwin();
  const run=device?.progress,bar=$('motionBar'),layer=$('liveLayer');
  const visible=!!run&&(mode==='Run'||run.kind==='Trace'&&mode==='Prepare');
  bar.hidden=!visible;
  $('previewBar').hidden=mode==='Prepare'||visible;
  if(!visible){if(layer?.childElementCount)layer.replaceChildren();return}
  const sample=run.sample(),loop=run.kind==='Trace',done=run.ended!==undefined;
  $('motionTitle').textContent=run.kind+' · '+run.phase+(loop?'':' · '+sample.percent+'%');
  const remaining=loop?(done?'':'Continuous loop'):done?'':run.phase.startsWith('Finishing')?'Finishing moves':sample.remaining===null?'Estimating after setup':'~'+duration(sample.remaining)+' left';
  $('motionTime').textContent=(remaining?remaining+'　·　':'')+duration(sample.elapsed)+' elapsed'+(!done && sample.position?'　·　Estimated head':'');
  $('motionMeter').hidden=loop;$('motionMeter').value=sample.percent;
  if(!layer)return;
  if(layer.run!==run||!layer.childElementCount){
    layer.run=run;layer.linesDrawn=0;
    layer.innerHTML='<g class="live-drawn"></g><path class="live-current"/><path class="live-travel"/><path class="live-boundary"/><g class="live-head" display="none"><title>Estimated tool position</title><circle r="2.2"/><path d="M-3.8 0h7.6 M0-3.8v7.6"/></g>';
  }
  const [drawn,current,travel,boundary,head]=layer.children;
  if(run.frame&&layer.drawnFrame!==run.frame){boundary.setAttribute('d',pathD([run.frame.path]));layer.drawnFrame=run.frame}
  if(sample.mark&&run.plan){
    const {line,point}=sample.mark,lines=run.plan.lines;
    const complete=done&&run.phase==='Complete'?lines.length:line;
    if(complete>layer.linesDrawn){
      const paths=lines.slice(layer.linesDrawn,complete).map(l=>l.points);
      const node=document.createElementNS('http://www.w3.org/2000/svg','path');
      node.setAttribute('d',pathD(paths));drawn.append(node);layer.linesDrawn=complete;
    }
    const part=complete===lines.length?[]:lines[line].bed.slice(0,point+1);
    if(sample.active?.line===line&&sample.position)part.push(sample.position);
    current.setAttribute('d',part.length?pathD([part]):'');
  }else if(sample.active?.line>=0&&sample.position){
    current.setAttribute('d',pathD([[sample.active.a,sample.position]]));
  }
  travel.setAttribute('d',!loop&&sample.active?.line===-1&&sample.position?pathD([[sample.active.a,sample.position]]):'');
  if(sample.position && !(done && device.parked)){
    head.setAttribute('display','inline');head.setAttribute('transform','translate('+sample.position[0]+' '+(H-sample.position[1])+')');
  }else head.setAttribute('display','none');
}
setInterval(()=>{if(device?.progress&&device.progress.ended===undefined&&(!document.hidden))drawLive()},150);


function usbUI(){
  if(!device)return;const online=device.port&&device.ready;
  const hasArtwork=project.objects.some(o=>o.enabled);
  const next=$('next'), needsConnection=mode==='Run'&&!device.port;
  next.querySelector('span').textContent=mode==='Prepare'?'Preview toolpath':mode==='Preview'?'Continue to Run':needsConnection?'Connect USB':'Start job';
  next.disabled=mode==='Prepare'?!hasArtwork:mode==='Preview'?!cache:device.busy||connecting||!cache||(!needsConnection&&!online);
  $('connect').disabled=connecting||device.busy;
  next.title=next.disabled?(!hasArtwork?'Add artwork to continue':device.busy?'An operation is in progress':!cache?'Check the toolpath in Preview':'Check the USB connection'):'';
  $('connect').title=device.busy?'Stop the active operation before disconnecting':'';
  $('traceToggle').hidden=mode!=='Prepare'&&!trace;
  $('traceToggle').textContent=trace?(trace.stopped?'Stopping trace…':'Stop trace'):'Trace artwork · 1%';
  $('traceToggle').setAttribute('aria-pressed',String(!!trace));
  $('traceToggle').disabled=trace?trace.stopped:device.busy;
  if($('surfaceNote'))$('surfaceNote').textContent=device.surface?'Surface height saved for this stock':'Ready to measure';
  if(profile?.previewOnly){
    $('traceToggle').hidden=true;
    if(mode==='Run'){next.querySelector('span').textContent='Set up local Studio';next.disabled=false;next.title='Open the USB setup guide'}
  }
  const powerButton=$('panel').querySelector('[data-action=powerLimit]');
  if(powerButton)powerButton.disabled=device.busy;
  const frameButton=$('panel').querySelector('[data-action=frame]');
  if(frameButton)frameButton.textContent=trace?'Stop trace':'Frame boundary';
  drawLive();
  $('globalStop').hidden=!device.busy;
  $('state').innerHTML='<i class="'+(online?'online':'')+'"></i>'+esc(device.phase);$('connect').querySelector('span').textContent=connecting?'Connecting…':device.port?'Disconnect':'Connect USB';
  if(profile?.previewOnly){
    $('connect').querySelector('span').textContent='USB setup';
    $('connect').title='Open the local Studio setup guide';
    $('state').textContent='Browser preview';
  }
  if($('phase'))$('phase').textContent=device.phase;
  if($('positions'))$('positions').textContent=device.pos?'X '+device.pos[0].toFixed(1)+'   Y '+device.pos[1].toFixed(1)+'   Z '+device.pos[2].toFixed(1)+'\n'+device.switches.replace(/^.*?(?=x_min:)/s,'').replace(/\bok\s*$/,'').trim():'Connect to read position and switches.';
  if($('log'))$('log').textContent=device.log.slice(-10).join('\n');
}
let buildingPlan=null;
async function getPlan(){
  if(!profile)throw Error('Open Studio with its launcher to load the machine settings.');
  if(cache)return cache;
  const g=generation;
  if(buildingPlan?.generation===g)return buildingPlan.promise;
  // Apply the ceiling before rasterization so grayscale keeps its tonal range.
  const objects=project.objects.map(o=>({...o,power:effectivePower(o.power)}));
  const promise=operations(objects).then(contours=>{
    if(g!==generation)throw Error('Artwork changed. Preview again.');
    cache=validatePlan(contours,project,profile);
    $('estimate').textContent=cache.lines.length+' paths · '+Math.round(cache.length)+' mm engraved · ~'+Math.ceil(cache.seconds/60)+' min motion';
    return cache;
  }).finally(()=>{if(buildingPlan?.generation===g)buildingPlan=null});
  buildingPlan={generation:g,promise};
  return promise;
}
async function setMode(m){
  const changed=mode!==m;
  mode=m;draft=[];activateTool('Select');
  if(changed&&m==='Preview'){previewSeconds=0;$('scrub').value=in3D()?0:1000}
  render();void setViewport(viewChoice[m]);
  if(m!=='Prepare')try{
    await getPlan();if(mode!==m)return;plate();usbUI();message(twinError||'Toolpath ready')
  }catch(e){if(mode!==m)return;$('estimate').textContent=e.message;message(e.message);usbUI()}
}
function activateTool(t){
  tool=t;hoverPoint=null;
  $('plate').dataset.tool=t;
  document.querySelectorAll('[data-tool]').forEach(b=>{
    const active=b.dataset.tool===t;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));
  });
  const text={Probe:'Click the stock to place the probe',Polyline:'Click each point. Press Enter or double-click to finish.',Rectangle:'Drag to size the rectangle',Ellipse:'Drag to size the ellipse',Line:'Drag to draw a line'};
  $('tip').hidden=!text[t];$('tip').textContent=text[t]||'';
}
function point(ev){
  const m=$('plate').getScreenCTM().inverse(),p=new DOMPoint(ev.clientX,ev.clientY).matrixTransform(m);
  const round=v=>snap?Math.round(v):rounded(v);return [round(p.x),round(H-p.y)];
}
$('plate').onpointerdown=e=>{
  if(in3D()||mode!=='Prepare'||e.button!==0)return;
  const p=point(e);if(tool==='Probe'){if(!inside(p,project.stock))return message('Pick a point on the stock');try{target(correction(p,project.cal),profile.probe,profile);edit(()=>project.probe=p);activateTool('Select')}catch(err){message(err.message)}return}
  if(tool==='Polyline'){hoverPoint=p;if(!draft.length||String(draft.at(-1))!==String(p))draft.push(p);plate();return}
  if(tool==='Select'){
    const id=e.target.closest('[data-object]')?.dataset.object;
    if(!id){selected='';render();return}selected=id;render();drag={p,x:object().x,y:object().y,changed:false};
  }else{drag={p,shape:tool};draft=[p,p]}
  $('plate').setPointerCapture(e.pointerId);
};
$('plate').onpointermove=e=>{
 const p=point(e);$('pointer').textContent='X '+p[0]+'　Y '+p[1]+' mm';if(!drag){
   if(tool==='Polyline'&&draft.length){hoverPoint=p;plate()}return;
 }
 if(drag.shape){
   const [x,y]=drag.p,w=p[0]-x,h=p[1]-y;
   if(drag.shape==='Rectangle')draft=rect(x,y,w,h);
   else if(drag.shape==='Ellipse')draft=Array.from({length:65},(_,i)=>{
     const angle=i*Math.PI/32;return [x+w*(1+Math.cos(angle))/2,y+h*(1+Math.sin(angle))/2];
   });
   else draft=[drag.p,p];
 }
 else{if(!drag.changed){drag.before=JSON.stringify(project);drag.changed=true}object().x=rounded(drag.x+p[0]-drag.p[0]);object().y=rounded(drag.y+p[1]-drag.p[1]);frameRevision++}plate();
};
$('plate').onpointerup=e=>{
 if(!drag)return;const p=point(e),a=drag.p,t=drag.shape,dragged=drag.changed;if(dragged)pushHistory(drag.before);drag=null;draft=[];
 if(t){if(Math.hypot(a[0]-p[0],a[1]-p[1])<.1)return plate();let o;
  if(t==='Line')o=fromBedPaths(t,[[a,p]]);
  else{o=primitive(t);o.w=Math.max(.1,Math.abs(a[0]-p[0]));o.h=Math.max(.1,Math.abs(a[1]-p[1]));o.x=(a[0]+p[0])/2;o.y=(a[1]+p[1])/2}add([o])}
 else if(dragged)save();
};
function cancelDrawing(){
  if(drag?.changed&&object()){
    object().x=drag.x;object().y=drag.y;frameRevision++;
  }
  drag=null;draft=[];hoverPoint=null;activateTool('Select');render();
}
$('plate').onpointercancel=cancelDrawing;
$('plate').onpointerleave=()=>{if(tool==='Polyline'&&draft.length&&!drag){hoverPoint=null;plate()}};

function finishPoly(){if(draft.length>1){const pts=draft;draft=[];add([fromBedPaths('Polyline',[pts])])}}
$('plate').ondblclick=capture(async e=>{
  if(tool==='Polyline')return finishPoly();
  if(mode==='Prepare'&&tool==='Select'&&object()?.lettering&&e.target.closest('[data-object]'))await textEditor(object());
});
const drawTools=[
  ['Select','mouse-pointer-2','V'], ['Line','slash','L'], ['Rectangle','rectangle-horizontal','R'],
  ['Ellipse','circle','E'], ['Polyline','waypoints','P']
];
$('drawbar').innerHTML=drawTools.map(([name,symbol,key])=>
  '<button type="button" title="'+name+' ('+key+')" aria-label="'+name+'" aria-keyshortcuts="'+key+'" aria-pressed="false" data-tool="'+name+'">'+icon(symbol)+'<span>'+name+'</span></button>'
).join('');
function chooseTool(name){if(!drag){draft=[];activateTool(name);plate()}}
$('drawbar').onclick=e=>{const b=e.target.closest('[data-tool]');if(b)chooseTool(b.dataset.tool)};
$('objects').onclick=e=>{const id=e.target.closest('[data-id]')?.dataset.id;if(id){selected=id;render()}};
function modal(title,html,actions){
 const d=$('modal');$('modalTitle').textContent=title;$('modalBody').innerHTML=html;$('modalActions').innerHTML=actions.map(([id,text,cl])=>button(id,text,cl||'')).join('');
 d.returnValue='cancel';
 d.showModal();
 return new Promise(resolve=>{
   function finish(){
     if(d.open)return;
     d.removeEventListener('close',finish);
     $('modalActions').onclick=null;
     resolve(d.returnValue);
   }
   d.addEventListener('close',finish);
   $('modalActions').onclick=e=>{
     const choice=e.target.closest('[data-action]');
     if(!choice)return;
     d.close(choice.dataset.action);
     finish();
   };
 });
}
function miniPath(paths) {
  return paths.map(line=>line.map(([x,y],i)=>(i?'L':'M')+(x*100).toFixed(2)+' '+(y*100).toFixed(2)).join('')).join('');
}
async function shapePicker(){
 const shapes=shapeNames.map(libraryShape);
 const options=shapes.map(s=>'<button type="button" data-shape="'+s.name+'"><svg viewBox="-6 -6 112 112" aria-hidden="true"><path d="'+miniPath(s.paths)+'"/></svg><span>'+s.name+'</span></button>').join('');
 const pending=modal('Shape library','<div id="shapeChoices" class="shape-grid">'+options+'</div>',[['cancel','Cancel']]);
 $('shapeChoices').onclick=e=>{const name=e.target.closest('[data-shape]')?.dataset.shape;if(name)$('modal').close(name)};
 const chosen=await pending,shape=shapes.find(s=>s.name===chosen);
 if(shape)add([shape]);
}
async function textEditor(existing=null) {
 const font=await loadLettering();
 if($('modal').open)return;
 const pending=modal(existing?'Edit text':'Add text',
   '<label>Text<textarea id="textValue" maxlength="200" rows="3" placeholder="Type your text" autofocus></textarea></label>'+
   '<label>Letter height (mm)<input id="letterHeight" type="number" min="1" max="80" step="any"></label>'+
   '<svg id="letterPreview" aria-label="Lettering preview"><path fill-rule="evenodd"/></svg>'+
   '<p id="textError" role="status"></p>',[['cancel','Cancel'],['apply',existing?'Save changes':'Add to plate','primary']]);
 const input=$('textValue'),size=$('letterHeight'),preview=$('letterPreview');
 input.value=existing?.lettering.text||'';size.value=existing?.lettering.height||8;
 const apply=$('modalActions').querySelector('[data-action=apply]');
 let shape;
 function update(){
   shape=null;let hint='';
   if(input.value)try{
     const candidate=textArtwork(input.value,size.valueAsNumber,font);
     if(existing){
       candidate.w*=existing.w/existing.lettering.w;
       candidate.h*=existing.h/existing.lettering.h;
       if(candidate.w>1000||candidate.h>1000)throw Error('Reduce the size or shorten the text.');
     }
     shape=candidate;
   }catch(e){hint=e.message}
   apply.disabled=!shape;$('textError').textContent=hint;
   const path=preview.firstElementChild;
   if(!shape){path.removeAttribute('d');return}
   preview.setAttribute('viewBox',[-2,-2,shape.w+4,shape.h+4].join(' '));
   path.setAttribute('transform','scale('+shape.w/100+' '+shape.h/100+')');path.setAttribute('d',miniPath(shape.paths));
 }
 input.oninput=size.oninput=update;update();input.focus();
 if(await pending!=='apply'||!shape)return;
 if(existing){edit(()=>Object.assign(existing,{name:shape.name,lettering:shape.lettering,paths:shape.paths,w:shape.w,h:shape.h}));}
 else add([shape]);
}
$('shapeLibrary').onclick=capture(shapePicker);
$('addText').onclick=capture(()=>textEditor());
async function asset(which){
 const filename=which==='panther'?'panther.svg':'wordmark.svg';const r=await fetch(filename);if(!r.ok)throw Error('Missing artwork');
 return importSVG(await r.text(),which==='panther'?'Panther pin':'TRACER wordmark');
}
function download(name,content,type){const url=URL.createObjectURL(new Blob([content],{type}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
const safeName=()=>project.name.replace(/[^\w. -]/g,'_')||'TRACER';
function numbers(text,x,y){
 const edges=[[[0,1],[.6,1]],[[.6,1],[.6,.5]],[[.6,.5],[.6,0]],[[.6,0],[0,0]],[[0,0],[0,.5]],[[0,.5],[0,1]],[[0,.5],[.6,.5]]];
 const digits=['012345','12','01643','01236','5126','05623','056432','012','0123456','012356'];
 return [...text].flatMap((digit,i)=>[...digits[Number(digit)]].map(k=>edges[Number(k)].map(([px,py])=>[x+i*2.2+2.5*px,y+2.5*py])));
}
async function pattern(which){
 if(which==='Skew')return quickSkew();
 if(which==='Calibration'){
  const p=[rect(100,60,80,60)];for(const [x,y] of [[100,60],[180,60],[100,120],[180,120],[140,90]])p.push([[x-2,y],[x+2,y]],[[x,y-2],[x,y+2]]);
  p.push([[138,63],[142,67]],[[138,67],[142,63]],[[103,92],[105,90],[107,92]],[[105,90],[105,87]]);
  add([fromBedPaths('80 × 60 · five-point calibration',p)]);return;
 }
 if(which==='Artwork'||which==='Material'){
 const v=await modal(which==='Artwork'?'SVG test pattern':'Material test grid','<div class="grid"><label>Artwork<select id="testArt"><option>Panther</option><option>TRACER</option></select></label><label>Process<select id="testOp"><option>Cut</option><option>Fill</option></select></label></div>'+(which==='Material'?'<p class="modal-help">Three columns at 5%, 10% and 15% power. Rows from front to back run at 400, 600 and 800 mm/min.</p>':''),[['cancel','Cancel'],['add','Add to plate','primary']]);if(v!=='add')return;
 const o=await asset($('testArt').value==='Panther'?'panther':'wordmark');o.mode=$('testOp').value;
 if(which==='Artwork'){add([o]);return}
 const list=[];for(let row=0;row<3;row++)for(let col=0;col<3;col++)list.push({...o,id:crypto.randomUUID(),name:o.name+' · '+(5+col*5)+'% / '+(400+200*row),w:14,h:14*o.h/o.w,x:117+23*col,y:67+23*row,speed:400+200*row,power:5+col*5});
 const labels=[];
 for(let i=0;i<3;i++){
   labels.push(...numbers(String(5+i*5),115+i*23,55));
   labels.push(...numbers(String(400+i*200),99,66+i*23));
 }
 list.push(fromBedPaths('Grid labels · power (%) below, feed (mm/min) at left',labels));
 add(list);return;
 }
 if(which==='Kerf'){const o=fromBedPaths('Kerf · 20 mm plug',[rect(130,80,20,20)]);o.mode='Cut';add([o]);return}
 const lines=[];for(let i=0;i<5;i++){const o=fromBedPaths('Focus '+((i-2)*.5).toFixed(1)+' mm',[[[130,84+3*i],[150,84+3*i]]]);o.zOffset=(i-2)*.5;lines.push(o)}add(lines);
}

function validateProject(p){
 if(!p||p.version!==1||!Array.isArray(p.objects)||p.objects.length>500||typeof p.name!=='string')throw Error('Invalid TRACER project');
 const num=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
 function check(test){if(!test)throw Error('Invalid project dimensions or settings')}
 check(p.stock&&['x','y','w','h'].every(k=>num(p.stock[k],0,280))&&p.stock.w>0&&p.stock.h>0&&p.stock.x+p.stock.w<=W&&p.stock.y+p.stock.h<=H);
 check(Array.isArray(p.probe)&&p.probe.length===2&&p.probe.every((v,i)=>num(v,0,[W,H][i])));
 check(supportedCal(p.cal)&&(!p.previousCal||supportedCal(p.previousCal)));
 const ids=new Set();
 for(const o of p.objects){
  check(typeof o.id==='string'&&!ids.has(o.id)&&typeof o.name==='string');ids.add(o.id);
  check(num(o.x,-1000,1000)&&num(o.y,-1000,1000)&&num(o.w,.001,1000)&&num(o.h,.001,1000)&&num(o.angle,-360,360)&&num(o.power,0,100)&&num(o.speed,1,6000)&&num(o.passes,1,20)&&Number.isInteger(o.passes)&&num(o.spacing,.08,10));
  check(Array.isArray(o.paths)&&['Outline','Cut','Fill','Raster'].includes(o.mode)&&o.paths.every(l=>Array.isArray(l)&&l.length>=2&&l.every(pt=>Array.isArray(pt)&&pt.length===2&&pt.every(v=>num(v,-1e4,1e4)))));
  if(o.lettering!==undefined)check(o.lettering && !o.image && typeof o.lettering.text==='string' &&
      o.lettering.text.length>0 && o.lettering.text.length<=200 && num(o.lettering.height,1,80) &&
      num(o.lettering.w,.001,1000) && num(o.lettering.h,.001,1000));
    check(o.zOffset===undefined||num(o.zOffset,-3,3));
  if(o.image)check(/^data:image\/(png|jpeg|webp);base64,/i.test(o.image)&&o.mode==='Raster'&&num(o.contrast,.1,4)&&num(o.threshold,0,255)&&Array.isArray(o.crop)&&o.crop.length===4&&o.crop.every(n=>num(n,0,100))&&o.crop[2]>0&&o.crop[3]>0&&o.crop[0]+o.crop[2]<=100&&o.crop[1]+o.crop[3]<=100);
 }return p;
}
function numAt(id){const input=$(id),v=input.valueAsNumber;if(!Number.isFinite(v)||!input.reportValidity())throw Error('Check '+(input.labels?.[0]?.textContent.trim()||'the value')+'.');return v}
const input=(title,id,v,min,max)=>'<label>'+title+'<input id="'+id+'" type="number" step="any" required min="'+min+'" max="'+max+'" value="'+v+'"></label>';
const skewDiagram='<svg viewBox="0 0 300 122" width="100%" height="114" role="img" aria-label="Front row A left and B right, back row C left and D right, fifth cross in the center"><g fill="none" stroke="#848793" stroke-width="1" stroke-dasharray="3 4"><path d="M60 82L240 20 M60 20L240 82"/></g><g fill="none" stroke="#ffa05b" stroke-width="2">'+[[60,82],[240,82],[60,20],[240,20],[150,51]].map(([x,y])=>'<path d="M'+(x-5)+' '+y+'h10 M'+x+' '+(y-5)+'v10"/>').join('')+'</g><g fill="currentColor" font-family="system-ui" font-size="13" text-anchor="middle"><text x="43" y="87">A</text><text x="257" y="87">B</text><text x="43" y="25">C</text><text x="257" y="25">D</text><text x="150" y="111">Machine front</text></g></svg>';

function sameTrialCal(trial){
  const current=bedMatrix(project.cal);
  return trial && trial.revision===profile?.revision && supportedCal(trial.cal) &&
    skewSizes.some(([w,h])=>trial.w===w&&trial.h===h) &&
    bedMatrix(trial.cal).every((v,i)=>Math.abs(v-current[i])<1e-9);
}
async function quickSkew(){
  if(device?.busy)throw Error('Wait for the current move to finish.');
  const last=project.skewTrial, measured=sameTrialCal(last);
  const pending=modal('Quick skew test',skewDiagram+
    '<p class="modal-help">Secure flat scrap with a straight reference parallel to the machine front. Only the five crosses will be marked. Use a setting that leaves a fine line.</p>'+
    '<label>Test span<select id="skSize"><option value="0">100 × 75 mm · calipers</option><option value="1">180 × 100 mm · wide stock</option></select></label>'+
    '<div class="grid">'+input('Mark power (%)','skPower',15,1,powerLimit())+input('Speed (mm/min)','skSpeed',600,1,6000)+'</div>'+(powerLimit()===15?button('skUnlock','Unlock above 15%'):'')+'<p id="skInfo" class="modal-help" role="status"></p>',
    [['cancel','Close'],...(measured?[['measure','Enter measurements']]:[]),...(device?.ready?[['dry','Dry run'],['mark','Mark five crosses','primary']]:[['connect','Connect USB','primary']])]);
  if(measured)$('skSize').value=last.w===180?'1':'0';
  const prepare=()=>{
    const [w,h]=skewSizes[Number($('skSize').value)];
    const power=$('skPower').valueAsNumber,speed=$('skSpeed').valueAsNumber;
    if(!Number.isFinite(power)||power<1||power>powerLimit())throw Error('Enter a mark power between 1% and '+powerLimit()+'%.');
    const contours=skewMarks(project.stock,w,h,power,speed);
    const plan=validatePlan(contours,project,profile);
    if(!inside(project.probe,project.stock))throw Error('Set a probe point on the stock.');
    target(correction(project.probe,project.cal),profile.probe,profile);
    return {w,h,plan,power,speed};
  };
  function update(){
    let valid=false;
    try{
      const {w,h,plan}=prepare();valid=true;
      $('skInfo').textContent='Ideal diagonal '+Math.hypot(w,h).toFixed(2)+' mm · '+Math.round(plan.length)+' mm marked. Allow room around all four corners.';
    }catch(e){$('skInfo').textContent='Check the test size, stock and reachable area. '+e.message}
    for(const id of ['dry','mark']){const b=$('modalActions').querySelector('[data-action='+id+']');if(b)b.disabled=!valid}
  }
  const unlock=$('modalBody').querySelector('[data-action=skUnlock]');
  if(unlock)unlock.onclick=capture(async()=>{
    if(!await unlockPower())return;
    save();
    $('skPower').max=powerLimit();unlock.hidden=true;update();
  });
  for(const id of ['skSize','skPower','skSpeed'])$(id).oninput=update;
  update();
  const pick=await pending;
  if(pick==='measure')return measureSkew(last);
  if(pick==='connect'){await connectUSB();if(device?.ready)return quickSkew();return}
  if(pick!=='dry'&&pick!=='mark')return;
  const {w,h,plan,power,speed}=prepare(), dry=pick==='dry';
  const owner=project, setup=structuredClone({stock:project.stock,cal:project.cal,probe:project.probe});
  const trial={w,h,cal:setup.cal,revision:profile.revision};
  const detail=w+' × '+h+' mm centered on your stock. '+(dry?'Follow the five crosses with the beam off.':'Engrave five crosses at '+power+'% and '+speed+' mm/min in one pass.')+' Studio uses the usual homing and stock probe.';
  if(!await confirmMove(dry?'Dry-run skew test':'Mark five crosses',detail,!dry,dry?'Start dry run':'Mark five crosses'))return;
  await setMode('Run');
  let testProgress;
  try{
    await device.perform(async()=>{
      if(!dry && project===owner && project.skewTrial){delete project.skewTrial;persistProject()}
      const job=device.job(plan,setup,{dry,park:owner.park});
      testProgress=device.progress;
      plate();await job;
    });
  }finally{
    if(testProgress && device.progress===testProgress){device.progress=null;plate();usbUI()}
  }
  if(dry){message('Skew test dry run complete.');return}
  if(project!==owner)return;
  project.skewTrial=trial;persistProject();
  if(sameTrialCal(trial))await measureSkew(trial);
}

async function measureSkew(trial){
  if(!sameTrialCal(trial))throw Error('Make a new set of crosses with the current calibration.');
  const {w,h}=trial;
  const fields=[
    ['front','A–B · front width'],['left','A–C · left depth'],
    ['rising','A–D · front left to back right'],['falling','B–C · front right to back left'],
    ['gap','B front gap minus A front gap']
  ];
  const extra=[['back','C–D · back width'],['right','B–D · right depth']];
  const allFields=[...fields,...extra];
  const values={...trial.readings},diagonal=Math.hypot(w,h).toFixed(2);
  let aligned=trial.closureChecked===true,problem='';
  function saveDraft(){
    if(project.skewTrial!==trial)return;
    for(const [k] of allFields)values[k]=$('sk_'+k).value;
    aligned=$('skClosure').checked;
    trial.readings={...values};
    trial.closureChecked=aligned;
    persistProject();
  }
  for(;;){
    const prompt=skewDiagram+'<p class="modal-help">'+w+' × '+h+' mm · ideal diagonals '+diagonal+' mm. Measure cross centers in millimeters. Use the same fixed front reference for both gaps. Enter a positive difference if B is farther back.</p>'+
      '<div class="grid">'+fields.map(([k,label])=>input(label,'sk_'+k,esc(values[k]??''),k==='gap'?-400:.01,400)).join('')+'</div>'+
      '<details '+(values.back||values.right?'open':'')+'><summary>Opposite sides (optional)</summary><div class="grid">'+extra.map(([k,label])=>input(label,'sk_'+k,esc(values[k]??''),.01,400)).join('')+'</div></details>'+
      '<label class="check-label"><input type="checkbox" id="skClosure" '+(aligned?'checked':'')+'>Opposite sides match within 1 mm and a straightedge through either diagonal crosses the center mark.</label>'+
      '<p class="modal-help">If that check fails, record the top and right spans and the center offset. A single skew correction cannot fit that variation.</p>'+
      (problem?'<p role="alert">'+esc(problem)+'</p>':'');
    const pending=modal('Measure the five crosses',prompt,[['cancel','Close'],['save','Save readings'],['review','Review fit','primary']]);
    for(const [k] of allFields)$('sk_'+k).onchange=saveDraft;
    $('skClosure').onchange=saveDraft;
    const action=await pending;
    saveDraft();
    if(action==='save'){
      const rows=allFields.map(([k,label])=>label+'    '+(values[k]||'—'));
      const report=['TRACER skew test',project.name,w+' × '+h+' mm','Measurements in mm','',...rows,'',
        'Opposite sides and center check confirmed    '+(aligned?'Yes':'Unconfirmed')].join('\n');
      download(safeName()+'-skew-readings.txt',report+'\n','text/plain;charset=utf-8');
      return;
    }
    if(action!=='review')return;
    try{
      if(!aligned)throw Error('Check opposite sides and the center before applying a whole-area correction.');
      if(fields.some(([k])=>!values[k].trim()))throw Error('Enter all five readings. Use 0 for a level front edge.');
      const data=Object.fromEntries(fields.map(([k])=>[k,Number(values[k])]));
      if((values.back && Math.abs(Number(values.back)-data.front)>1) ||
         (values.right && Math.abs(Number(values.right)-data.left)>1)){
        throw Error('Opposite sides differ by more than 1 mm. Save these readings to investigate the taper.');
      }
      const {next,tilt,corner}=fitSkew(trial.cal,w,h,data);
      const candidate={...project,cal:next};
      validatePlan(skewMarks(project.stock,w,h,0,600),candidate,profile);
      target(correction(project.probe,next),profile.probe,profile);
      const choice=await modal('Review skew correction','<p>Measured corner at A <strong>'+corner.toFixed(2)+'°</strong> (target 90°). Front edge tilt <strong>'+tilt.toFixed(2)+'°</strong> (target 0°).</p><p class="modal-help">Apply scale, rotation and shear around the bed center for this project. Verify on fresh, secured scrap before using the fit for artwork.</p>',[['cancel','Cancel'],['edit','Edit readings'],['apply','Apply to project','primary']]);
      if(choice==='edit'){problem='';continue}
      if(choice==='apply'){
        if(device?.busy || !sameTrialCal(trial))throw Error('Machine or calibration changed. Close this form and repeat the test.');
        edit(()=>{project.previousCal={...project.cal};project.cal=next;project.measured={...data,w,h,tilt,corner};delete project.skewTrial});
        message('Correction applied. Repeat the five crosses on fresh scrap to verify.');
      }
      return;
    }catch(e){problem=e.message}
  }
}


async function calib(){
 const c=project.cal;
 const choice=await modal('Bed calibration','<p class="modal-help">Current scales　X '+c.sx.toFixed(4)+'　Y '+c.sy.toFixed(4)+'<br>Rotation　'+c.angle.toFixed(2)+'°</p><p class="modal-help">Measure the 80 × 60 pattern on fixed stock. Enter center-to-center spans and the two front-edge distances. Keep both diagonals for the squareness check.</p><div class="grid">'+[['X span · mm','mx',80,40,120],['Y span · mm','my',60,30,90],['Left front gap · mm','fl',0,0,400],['Right front gap · mm','fr',0,0,400],['Diagonal A · mm','d1',100,40,160],['Diagonal B · mm','d2',100,40,160]].map(a=>input(...a)).join('')+'</div><p class="modal-help">Center trial loads the correction from the 20 mm square tests. Validate a saved correction at additional positions before using it across the plate.</p>',[['reset','Reset'],['local','Center trial'],['rollback','Roll back'],['review','Review fit','primary']]);
 if(choice==='cancel')return;
 if(choice==='review'){
  const x=numAt('mx'),y=numAt('my'),left=numAt('fl'),right=numAt('fr'),d1=numAt('d1'),d2=numAt('d2');
  if(Math.abs(left-right)>=x)throw Error('Check the front gap measurements');
  const next={...c,shear:(c.shear??0)*60/y,sx:c.sx*80/x,sy:c.sy*60/y,angle:c.angle+Math.asin((left-right)/x)*180/Math.PI};
  if(!supportedCal(next))throw Error('Fit is outside the supported correction range');
  const done=await modal('Review calibration','<p class="modal-help">X scale '+next.sx.toFixed(5)+'　Y scale '+next.sy.toFixed(5)+'<br>Front alignment '+next.angle.toFixed(2)+'°<br>Diagonal difference '+Math.abs(d1-d2).toFixed(2)+' mm, ideal diagonal 100 mm. A scale and rotation fit cannot remove shear.</p>',[['cancel','Cancel'],['apply','Use for this project','primary']]);if(done!=='apply')return;
  edit(()=>{project.previousCal={...c};project.cal=next;project.measured={x,y,left,right,d1,d2}});reachLayer=reach();plate();return;
 }
 if(choice==='rollback'&&!project.previousCal)throw Error('No previous correction in this project');
 edit(()=>{const old={...c};project.cal={...(choice==='local'?localFit:choice==='reset'?identity:project.previousCal)};project.previousCal=old});reachLayer=reach();plate();
}
async function stock(){
 const s=project.stock;const ok=await modal('Stock on the plate','<div class="grid">'+input('Left · mm','stockX',s.x,0,W)+input('Front · mm','stockY',s.y,0,H)+input('Width · mm','stockW',s.w,.1,W)+input('Depth · mm','stockH',s.h,.1,H)+'</div>',[['cancel','Cancel'],['apply','Apply','primary']]);if(ok!=='apply')return;
 const n={x:numAt('stockX'),y:numAt('stockY'),w:numAt('stockW'),h:numAt('stockH')};if(n.x+n.w>W||n.y+n.h>H)throw Error('Stock extends beyond the bed');
 changedStock();edit(()=>{project.stock=n;if(!inside(project.probe,n))project.probe=[n.x+n.w/2,n.y+n.h/2]});
}
async function confirmMove(title,detail,powered=false,verb=title){
 return await modal(title,'<p class="modal-help">'+esc(detail)+'</p><p class="modal-help">'+(powered?'Secure the stock under the probe and beam path. Remove the gauge, close the enclosure, start extraction, and stay with the machine.':'Remove the gauge, clear the arm path, and close the enclosure.')+'</p>',[['cancel','Cancel'],['confirm',verb,'primary']])==='confirm';
}
function stopTrace(reason='Trace stopped'){
  if(!trace||trace.stopped)return;
  trace.stopped=true;trace.reason=reason;
  message('Stopping trace');usbUI();
}
async function startTrace(boundary='Artwork'){
  if(trace){stopTrace();return}
  if(!device?.ready)throw Error('Connect USB to trace the artwork.');
  if(device.busy)throw Error('Wait for the current operation to finish.');
  traceFrame(boundary,project,profile);
  if(!await confirmMove('Trace '+boundary.toLowerCase(), 'The laser follows the boundary at 1% until you stop it.',true,'Start trace'))return;
  if(document.hidden)return;
  const setup=structuredClone({stock:project.stock,cal:project.cal,probe:project.probe});
  let revision=-1,last=null;
  const session={stopped:false,reason:'Trace stopped',read(){
    if(this.stopped)return null;
    if(frameRevision!==revision){
      try{
        const frame=traceFrame(boundary,project,profile);
        if(!last||JSON.stringify(last.path)!==JSON.stringify(frame.path))last=frame;
        revision=frameRevision;
      }catch(e){stopTrace(e.message);return null}
    }
    return last;
  }};
  trace=session;usbUI();
  try{await device.perform(()=>device.trace(setup,session));message(session.reason)}
  finally{trace=null;usbUI()}
}
async function action(k){
 const o=object();
 if(k==='powerLimit'){
   if(device?.busy)return;
   if(powerLimit()>15)lockPower();
   else if(!await unlockPower())return;
   save();return;
 }
 if(k==='editText'&&o?.lettering)return textEditor(o);
 if(['center','mirror','duplicate','delete','up','down'].includes(k)&&o){
 edit(()=>{const i=project.objects.indexOf(o);
   if(k==='center'){o.x=140;o.y=90}else if(k==='mirror')o.mirror=!o.mirror;
   else if(k==='duplicate'){const n=structuredClone(o);n.id=crypto.randomUUID();n.x+=3;n.y+=3;project.objects.push(n);selected=n.id}
   else if(k==='delete'){project.objects.splice(i,1);selected=project.objects.at(-1)?.id||''}
   else{const j=Math.min(project.objects.length-1,Math.max(0,i+(k==='up'?-1:1)));project.objects.splice(i,1);project.objects.splice(j,0,o)}
 });return}
 if(k==='newStock'){changedStock();message('Stock changed. The next run will measure its height.');return}
 if(k==='skew')return quickSkew();
 if(k==='stock')return stock();if(k==='cal')return calib();
 if(k==='pick'){viewChoice.Prepare=false;await setMode('Prepare');activateTool('Probe');return}
 if(k==='savePreset'){
  const kind=await modal('Save material preset','<label>Preset name<input id="presetName" maxlength="60" placeholder="e.g. Birch ply · 3 mm"></label>',[['cancel','Cancel'],['save','Save','primary']]);if(kind!=='save')return;
  const name=$('presetName').value.trim();if(!name||['__proto__','constructor','prototype'].includes(name))return;
  presets[name]={power:o.power,speed:o.speed,passes:o.passes,spacing:o.spacing};localStorage.setItem('tracer.materials',JSON.stringify(presets));render();return;
 }
 if(k==='export'){const plan=await getPlan();download(safeName()+'.gcode','; TRACER Marlin XY job body. Operator must establish homing, mm/absolute mode, calibrated start and focus before streaming.\n; Profile: '+profile.revision+'\nG21\nG90\nM5 I\n'+Array.from(commands(plan)).join('\n')+'\n','text/plain');return}
 if(k==='stop'){await device.stop();return}
 if(!device?.ready)throw Error('Connect USB to control the machine.');
 if(k==='refresh')return device.perform(()=>device.refresh());
 if(k==='home'||k==='park'){
   const park=k==='park'||project.park;
   if(await confirmMove(park?'Home and tuck':'Home machine',park?'Z rises first. Both arms home together, then fold away.':'Z rises first, then both arms home together.'))await device.perform(()=>park?device.park():device.home());return;
 }
 if(k==='jog'){
  const r=await modal('Jog at top clearance','<p class="modal-help">Move the beam center to a bed coordinate at the upper Z reference.</p><div class="grid">'+input('X · mm','jx',project.probe[0],0,W)+input('Y · mm','jy',project.probe[1],0,H)+'</div>',[['cancel','Cancel'],['move','Review move','primary']]);if(r!=='move')return;
  const p=[numAt('jx'),numAt('jy')];if(await confirmMove('Jog beam','Position the beam at '+p.join(', ')+' mm with laser off.'))await device.perform(()=>device.working(correction(p,project.cal),profile.beam));return;
 }
 if(k==='zcheck'){
   const where=correction(project.probe,project.cal);
   if(!await confirmMove('Check Z travel','With laser power isolated, clear the region below the nozzle. The head will move to the chosen point at top clearance.'))return;
   await device.perform(async()=>{
     await device.working(where,profile.beam);
     const start=device.pos[2];
     if(await modal('Measure the starting gap','<p>Measure the nozzle-to-stock gap at rest. Provide at least 30 mm of clearance and remove the calipers before moving.</p>'+input('Starting gap · mm','zGap',40,30,1000),[['cancel','Cancel'],['move','Lower Z by 10 mm','primary']])!=='move')return;
     const gap=numAt('zGap');
     if(!(await device.send('M1100')).includes('TRACER trusted:1'))throw Error('Motors released. Home and repeat the check.');
     await device.moveZ(start-10);
     if(await modal('Measure the final gap',input('Final gap · mm','zEnd',Math.max(0,gap-10),0,gap),[['cancel','Finish here'],['return','Record and return to top','primary']])!=='return')return;
     const actual=gap-numAt('zEnd');
     if(!await confirmMove('Return Z to top','Remove the calipers before raising Z.'))return;
     await device.top();
     const result='Z check · 10 mm commanded, '+actual.toFixed(2)+' mm measured.';device.note(result);message(result);
   });return;
 }
 if(k==='repeat'){
   if(await confirmMove('Check probe repeatability','Three touches at the selected point, laser off, with flat stock held in place.'))await device.perform(async()=>{
     const readings=[];
     for(let i=0;i<3;i++)readings.push(await device.probe(correction(project.probe,project.cal),surfaceKey(project),i>0));
     const spread=Math.max(...readings)-Math.min(...readings);
     const result='Probe Z: '+readings.map(n=>n.toFixed(2)).join(', ')+' mm · spread '+spread.toFixed(2)+' mm';
     device.note(result);message(result);
   });return;
 }
 if(k==='probe'){
  if(await confirmMove('Probe stock','Measure the stock surface at X '+project.probe[0]+', Y '+project.probe[1]+' mm.'))await device.perform(()=>device.probe(correction(project.probe,project.cal),surfaceKey(project)));return;
 }
 let plan,dry=k==='dry',description;
 if(k==='frame'){
  if(trace){stopTrace();return}
  const which=$('boundary').value;
  if($('framePower').value==='1')return startTrace(which);
  const path=framePath(which,project,profile);
  const checked={...project,stock:{x:0,y:0,w:W,h:H}};
  plan=validatePlan([{points:path,power:0,speed:600}],checked,profile);
  if(!await confirmMove('Frame '+which.toLowerCase(),which+' perimeter at upper clearance with the beam off.'))return;
  return device.perform(async()=>{await device.working(correction(path[0],project.cal),profile.beam);for(const cmd of commands(plan))await device.send(cmd,120000)});
 }else{
  plan=await getPlan();description=dry?'The arm follows the toolpath with the beam off.':'Engrave the artwork using the settings in Preview.';
  if(!await confirmMove(dry?'Dry run':'Start job',description,!dry,dry?'Start dry run':'Start job'))return;
 }
 await device.perform(()=>device.job(plan,project,{dry,park:project.park}));
}
function capture(fn){return (...args)=>Promise.resolve().then(()=>fn(...args)).catch(e=>{if(e.name!=='NotFoundError')message(e.message||String(e))})}
$('panel').onclick=capture(async e=>{const k=e.target.closest('[data-action]')?.dataset.action;if(k)await action(k)});
$('panel').onchange=capture(async e=>{
 const el=e.target,k=el.dataset.field,o=object();if(!k)return;if(k==='park'){edit(()=>project.park=el.checked);return}
 if(!o)return;const n=structuredClone(o);
 if(k==='preset'){if(!presets[el.value])return;Object.assign(n,presets[el.value])}
 else if(k.startsWith('crop'))n.crop[Number(k.at(-1))]=el.valueAsNumber;
 else n[k]=el.type==='number'?el.valueAsNumber:el.type==='checkbox'?el.checked:el.value;
 try{validateProject({...project,objects:[n]})}catch(err){render();throw err}
 if((k==='power'||k==='preset') && n.power>powerLimit()){
   el.value=k==='power'?effectivePower(o.power):'Select preset';
   if(device?.busy || !await unlockPower())return;
   if(object()!==o){save();return}
 }
 edit(()=>Object.assign(o,n));
});
document.querySelector('nav').onclick=capture(e=>{if(e.target.dataset.view)return setMode(e.target.dataset.view)});
$('next').onclick=capture(()=>mode==='Prepare'?setMode('Preview'):mode==='Preview'?setMode('Run'):!device?.port?connectUSB():action('run'));
$('traceToggle').onclick=capture(()=>trace?stopTrace():startTrace());
document.addEventListener('visibilitychange',()=>{if(document.hidden)stopTrace('Trace stopped when the tab was hidden')});
window.addEventListener('pagehide',()=>{
  lockPower();cache=null;generation++;stopTrace('Trace stopped');
});
window.addEventListener('pageshow',e=>{if(e.persisted && device)save()});
$('globalStop').onclick=capture(()=>device.stop());
async function connectUSB(){
 if(profile?.previewOnly){location.assign('../setup.html');return}
 if(!device||connecting||device.busy)return;
 connecting=true;usbUI();
 try{if(device.port)await device.disconnect();else await device.connect()}
 finally{connecting=false;usbUI()}
}
$('connect').onclick=capture(connectUSB);
function soundButton(){
 const b=$('sounds'),on=soundsEnabled();b.setAttribute('aria-pressed',String(on));
 b.title=on?'Mute computer sounds':'Turn on computer sounds';b.innerHTML=icon(on?'volume-2':'volume-x');
}
$('sounds').onclick=()=>{toggleSounds();soundButton()};
document.addEventListener('pointerdown',unlockSounds,{capture:true});
document.addEventListener('keydown',unlockSounds,{capture:true});
soundButton();
document.querySelector('.library').addEventListener('click',capture(async e=>{
 const a=e.target.closest('[data-asset]')?.dataset.asset,p=e.target.closest('[data-pattern]')?.dataset.pattern;if(a)add([await asset(a)]);if(p)await pattern(p);
}));
$('projectName').onchange=()=>edit(()=>project.name=$('projectName').value.trim()||'Untitled project');
$('undo').onclick=()=>undo();$('redo').onclick=()=>undo(false);
$('snap').onclick=()=>{snap=!snap;$('snap').setAttribute('aria-pressed',snap)};
$('fit').onclick=()=>{zoom=1;plate()};$('zoomIn').onclick=()=>{zoom=Math.min(4,zoom*1.25);plate()};$('zoomOut').onclick=()=>{zoom=Math.max(.5,zoom/1.25);plate()};$('scrub').oninput=()=>{
  stopPlayback();if(cache)previewSeconds=Number($('scrub').value)/1000*timelineFor(cache).seconds;
  plate();
};
$('import').onclick=()=>$('artFile').click();
async function importFiles(files){
 const objects=[];for(const file of files){if(file.size>20*1024*1024)throw Error('Use files under 20 MB');const o=file.name.toLowerCase().endsWith('.svg')?importSVG(await file.text(),file.name):await importImage(file);objects.push(o)}
 if(objects.length)add(objects);
}
$('artFile').onchange=capture(async e=>{const files=[...e.target.files];e.target.value='';await importFiles(files)});
$('stage').ondragover=e=>e.preventDefault();$('stage').ondrop=capture(async e=>{e.preventDefault();await importFiles(e.dataTransfer.files)});
$('projectFile').onchange=capture(async e=>{const file=e.target.files[0];e.target.value='';if(!file)return;const p=validateProject(JSON.parse(await file.text()));changedStock();edit(()=>{project=p;selected=p.objects.at(-1)?.id||''});reachLayer=reach();await setMode('Prepare');if(p.revision!==profile.revision)message('Saved project uses a different machine calibration. Review before running.')});
$('projectMenu').onclick=capture(async()=>{
 const k=await modal('Project files','<p class="modal-help">'+esc(project.name)+' · '+project.objects.length+' objects</p>',[['new','New'],['open','Open'],['export','Export G-code'],['save','Save project','primary']]);
 if(k==='save')download(safeName()+'.tracer',JSON.stringify({...project,revision:profile.revision},null,2),'application/json');
 if(k==='open')$('projectFile').click();if(k==='export')await action('export');
 if(k==='new'){changedStock();edit(()=>{project=empty();project.name='Untitled project';project.revision=profile.revision;selected=''});reachLayer=reach();await setMode('Prepare')}
});
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&trace)stopTrace();
 if(e.target.matches('input,select,textarea')||$('modal').open||$('powerDialog').open)return;
 if(e.key==='Escape'){cancelDrawing();return}
 if(drag)return;
 const isTyping=e.target.isContentEditable;
 if(isTyping)return;
 const shortcut=!in3D()&&mode==='Prepare'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&drawTools.find(([, ,k])=>k===e.key.toUpperCase());
 if(shortcut){e.preventDefault();chooseTool(shortcut[0]);return}
 if(e.key==='Enter'&&tool==='Polyline')finishPoly();
 if(e.key==='Delete'&&mode==='Prepare')void action('delete').catch(err=>message(err.message));
 if((e.ctrlKey||e.metaKey)&&['z','y'].includes(e.key.toLowerCase())){e.preventDefault();undo(e.key.toLowerCase()==='z'&&!e.shiftKey)}
});
async function init(){
 const res=await fetch('machine.json',{cache:'no-store'});if(!res.ok)throw Error('Cannot read machine profile');profile=await res.json();device=new Device(profile,usbUI,playCue);
 const saved=readLocal('tracer.project',null);if(saved){try{
   project=validateProject(saved);
   if(project.name==='Panther study')project.name='Untitled project';
 }catch(e){message('Saved project could not be restored')}}
 if(!saved){const panther=await asset('panther');panther.mode='Fill';project.objects=[panther];project.revision=profile.revision}
 setupKey=surfaceKey(project);selected=project.objects.at(-1)?.id||'';reachLayer=reach();activateTool('Select');render();
 if(project.revision!==profile.revision)message('Machine calibration changed. Review this project before running.');
}
init().catch(e=>{message(e.message);console.error(e)});
