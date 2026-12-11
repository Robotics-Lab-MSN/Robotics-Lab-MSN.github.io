import * as THREE from './twin-assets/three.module.js';
import {toCreasedNormals} from './twin-assets/geometry.js';
import {RoomEnvironment} from './twin-assets/room.js';
import {OrbitControls} from './twin-assets/orbit.js';
import {W,H,correction,target,rad,framePolygon,bedMatrix} from './core.js';
import {timelineFor} from './timeline.js';

const FLOOR=0;
const UPPER_REACH=228.15, LOWER_REACH=136.2;
const ELBOW_DROP=52, NOZZLE_DROP=111;
const CARRIAGE=FLOOR+8+ELBOW_DROP+NOZZLE_DROP;
const material=(color,metalness=.18,roughness=.52)=>new THREE.MeshStandardMaterial({color,metalness,roughness});
const v3=(x,y,z)=>new THREE.Vector3(x,y,z);
function group(parent,x=0,y=0,z=0){
  const g=new THREE.Group();g.position.set(x,y,z);parent.add(g);return g;
}
function solid(parent,geometry,mat,x,y,z){
  const m=new THREE.Mesh(geometry,mat);m.position.set(x,y,z);
  m.castShadow=true;m.receiveShadow=true;parent.add(m);return m;
}
function post(parent,r,h,mat,x,y,z){return solid(parent,new THREE.CylinderGeometry(r,r,h,40),mat,x,y,z)}
function stroke(parent,points,color,opacity=1){
  const geometry=new THREE.BufferGeometry().setFromPoints(points);
  const obj=new THREE.Line(geometry,new THREE.LineBasicMaterial({color,transparent:opacity<1,opacity}));
  parent.add(obj);return obj;
}

// Outlines lie flat in plan view. The shallow rolled rim catches light at each edge.
function roundedOutline(length,width,radius){
  const x=length/2, y=width/2, r=Math.min(radius,x,y);
  const s=new THREE.Shape();
  s.moveTo(-x+r,-y);
  s.lineTo(x-r,-y);s.absarc(x-r,-y+r,r,-Math.PI/2,0,false);
  s.lineTo(x,y-r);s.absarc(x-r,y-r,r,0,Math.PI/2,false);
  s.lineTo(-x+r,y);s.absarc(-x+r,y-r,r,Math.PI/2,Math.PI,false);
  s.lineTo(-x,-y+r);s.absarc(-x+r,-y+r,r,Math.PI,1.5*Math.PI,false);
  return s;
}

// One continuous casting. Round the footprint and rims first, then loft the roof
// upward behind the column. All faces share the same longitudinal height profile.
function baseCasting(){
  const geometry=new THREE.BoxGeometry(140,45,215,26,14,64);
  const points=geometry.attributes.position;
  const clamp=THREE.MathUtils.clamp, core=new THREE.Vector3(), offset=new THREE.Vector3();
  const radius=new THREE.Vector3(25,5,29);
  for(let i=0;i<points.count;i++){
    const x=points.getX(i), y=points.getY(i), z=points.getZ(i);
    core.set(clamp(x,-45,45),clamp(y,-17.5,17.5),clamp(z,-78.5,78.5));
    offset.set(x,y,z).sub(core).divide(radius).normalize().multiply(radius);
    core.add(offset);
    const along=core.z+42.5, t=clamp((along-54)/53,0,1);
    const roof=45+50*t*t*(3-2*t);
    points.setXYZ(i,core.x,(core.y+22.5)*roof/45,along);
  }
  return toCreasedNormals(geometry,Math.PI/3);
}

function upperOutline(){
  const root=57, end=36;
  const s=new THREE.Shape();
  s.moveTo(0,root);
  s.bezierCurveTo(38,root,50,end,94,end);
  s.lineTo(UPPER_REACH,end);
  s.absarc(UPPER_REACH,0,end,Math.PI/2,-Math.PI/2,true);
  s.lineTo(94,-end);
  s.bezierCurveTo(50,-end,38,-root,0,-root);
  s.absarc(0,0,root,-Math.PI/2,-1.5*Math.PI,true);
  return s;
}

function housing(parent,outline,height,rim,mat,x,y,z){
  const body=new THREE.ExtrudeGeometry(outline,{
    depth:height-2*rim,bevelEnabled:true,bevelThickness:rim,bevelSize:rim,
    bevelSegments:3,curveSegments:10,steps:1
  });
  body.translate(0,0,rim-height/2);
  body.rotateX(-Math.PI/2);
  const skin=toCreasedNormals(body,Math.PI/3);
  return solid(parent,skin,mat,x,y,z);
}

// A single turned profile keeps the round column plates and elbow collar smooth.
function drum(parent,radius,height,rim,mat,x,y,z){
  const half=height/2, outline=[new THREE.Vector2(0,-half)];
  function quarter(centerY,firstAngle){
    for(let i=0;i<=5;i++){
      const a=firstAngle+i*Math.PI/10;
      outline.push(new THREE.Vector2(radius-rim+rim*Math.cos(a),centerY+rim*Math.sin(a)));
    }
  }
  quarter(-half+rim,-Math.PI/2);
  quarter(half-rim,0);
  outline.push(new THREE.Vector2(0,half));
  return solid(parent,new THREE.LatheGeometry(outline,48),mat,x,y,z);
}

export async function openTwin(container,onFailure) {
  const renderer=new THREE.WebGLRenderer({antialias:true,alpha:false,powerPreference:'low-power'});
  const canvas=renderer.domElement;
  canvas.tabIndex=0;canvas.setAttribute('aria-label','3D arm. Drag to orbit and scroll to zoom.');
  container.prepend(canvas);
  renderer.setPixelRatio(Math.min(devicePixelRatio||1,2));
  renderer.setClearColor(0x262c34);
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.16;
  const scene=new THREE.Scene();scene.fog=new THREE.FogExp2(0x29303a,.00055);
  const environment=new RoomEnvironment();
  const pmrem=new THREE.PMREMGenerator(renderer);
  const studioLight=pmrem.fromScene(environment,.04);
  scene.environment=studioLight.texture;pmrem.dispose();environment.dispose();
  const camera=new THREE.OrthographicCamera(-1,1,1,-1,1,2800);
  const controls=new OrbitControls(camera,canvas);
  controls.enablePan=true;controls.minZoom=.6;controls.maxZoom=5;controls.maxPolarAngle=Math.PI*.48;
  controls.rotateSpeed=.65;controls.zoomSpeed=.8;
  let visible=false, raf=0,failed=false;
  function redraw(){
    if(!visible||raf||document.hidden||failed)return;
    raf=requestAnimationFrame(()=>{raf=0;if(visible&&!failed)renderer.render(scene,camera)});
  }
  function resize(){
    const w=container.clientWidth,h=container.clientHeight;
    if(!w||!h)return;
    const half=Math.max(335,350*h/w);
    camera.left=-half*w/h;camera.right=-camera.left;camera.top=half;camera.bottom=-half;
    camera.updateProjectionMatrix();renderer.setSize(w,h,false);redraw();
  }
  let cameraFrame=0;
  const cameraOffset=v3(630,270,-328);
  function moveCamera(target,offset,zoom,animate=true){
    cancelAnimationFrame(cameraFrame);
    const from=controls.target.clone(),eye=camera.position.clone(),fromZoom=camera.zoom;
    const to=target.clone().add(offset),start=performance.now();
    const smooth=animate&&visible&&!matchMedia('(prefers-reduced-motion: reduce)').matches;
    function step(now){
      const t=smooth?Math.min(1,Math.max(0,(now-start)/360)):1;
      const f=t*t*(3-2*t);
      controls.target.lerpVectors(from,target,f);camera.position.lerpVectors(eye,to,f);
      camera.zoom=fromZoom+(zoom-fromZoom)*f;camera.updateProjectionMatrix();controls.update();redraw();
      if(t<1&&visible)cameraFrame=requestAnimationFrame(step);
    }
    step(start);
  }
  function reset(){moveCamera(v3(140,249,46),cameraOffset,1)}
  function frameWork(){
    const g=pathMesh?.geometry;
    if(!g)return;
    g.computeBoundingBox();const box=g.boundingBox,center=box.getCenter(new THREE.Vector3());
    coords.localToWorld(center);
    const size=box.getSize(new THREE.Vector3()),span=Math.max(48,size.x,size.z);
    const spanY=camera.top-camera.bottom,spanX=camera.right-camera.left;
    moveCamera(center,v3(-170,625,-245),Math.max(1,Math.min(5,.78*Math.min(spanX,spanY)/span)));
  }
  reset();
  controls.addEventListener('start',()=>cancelAnimationFrame(cameraFrame));
  controls.addEventListener('change',redraw);
  canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();failed=true;onFailure('Graphics paused. The 2D plate is available. Reopen Studio to restart 3D.')});
  scene.add(new THREE.HemisphereLight(0xe4f2ff,0x8893a3,1.65));
  const key=new THREE.DirectionalLight(0xffe0bd,3.3);key.position.set(-75,780,-105);key.target.position.set(140,80,0);
  key.castShadow=true;key.shadow.mapSize.set(1024,1024);Object.assign(key.shadow.camera,{left:-370,right:370,top:380,bottom:-380,near:1,far:1100});key.shadow.normalBias=.65;
  scene.add(key,key.target);
  const rim=new THREE.DirectionalLight(0xafdbff,2.25);rim.position.set(320,365,430);scene.add(rim);
  const graphite=material(0x34383e,.1,.56), charcoal=material(0x272b30,.12,.58);
  const rail=material(0xb9c2cb,.65,.32), joint=material(0x454b51,.28,.45);
  const ground=solid(scene,new THREE.PlaneGeometry(9000,9000),material(0x373f49,0,.9),140,FLOOR-.4,0);ground.rotation.x=-Math.PI/2;ground.castShadow=false;
  const pedestal=group(scene,140,0,130);
  const shoulder=group(pedestal,0,53,0);
  const lift=group(shoulder,0,CARRIAGE-53,0);
  const elbow=group(lift,UPPER_REACH,-ELBOW_DROP,0);
  const coords=group(scene);
  // Keep nominal bed drawings and the calibrated physical arm in the same reference.
  function place(x,y,height=FLOOR+0.25){return v3(x,height,-y)}
  solid(pedestal,baseCasting(),charcoal,0,FLOOR,0);
  drum(shoulder,59,22,2.5,graphite,0,4,0);
  for(const x of [-33.6,33.6])for(const z of [-33.6,33.6])
    post(shoulder,5,390,rail,x,206,z);
  drum(shoulder,60,41,3,graphite,0,417,0);
  housing(shoulder,roundedOutline(40,40,4),42,2,charcoal,26,458,0);

  // A broad shoulder blends into the long link. The shorter link hangs below the elbow.
  housing(lift,upperOutline(),45,2.6,graphite,0,0,0);
  housing(lift,roundedOutline(38,38,4),37,2,charcoal,4,40,0);
  drum(elbow,34,16,1.6,joint,0,23,0);
  const forearm=roundedOutline(LOWER_REACH+72,72,36);
  housing(elbow,forearm,34,2.3,graphite,LOWER_REACH/2,0,0);
  housing(elbow,roundedOutline(37,34,4),17,1.8,joint,LOWER_REACH,-24,0);
  housing(elbow,roundedOutline(30,29,3),65,2,charcoal,LOWER_REACH,-64,0);
  drum(elbow,10,5,1,material(0xb6754c,.35,.45),LOWER_REACH,-98.5,0);
  solid(elbow,new THREE.CylinderGeometry(9,4,10,24),joint,LOWER_REACH,-106,0);
  const cursor=new THREE.Mesh(new THREE.RingGeometry(2.1,3.6,32),new THREE.MeshBasicMaterial({color:0xb6f9de,side:THREE.DoubleSide,depthTest:false}));
  cursor.rotation.x=-Math.PI/2;cursor.renderOrder=4;scene.add(cursor);
  const guide=stroke(scene,[v3(0,0,0),v3(0,1,0)],0xffb977,.8);guide.frustumCulled=false;guide.visible=false;
  let pathMesh=null,progressMesh=null,stockLine=null,pathPlan=null,settings=null;
  let traceBoundary=null,lastFrame=null;
  function setFrame(frame){
    if(frame===lastFrame)return;
    lastFrame=frame;
    if(traceBoundary){
      coords.remove(traceBoundary);traceBoundary.geometry.dispose();traceBoundary.material.dispose();traceBoundary=null;
    }
    if(frame?.path?.length)traceBoundary=stroke(coords,frame.path.map(p=>place(...p,FLOOR+1.1)),0x9ce6cc);
    redraw();
  }
  function clearPaths(){
    for(const m of [pathMesh,progressMesh])if(m){coords.remove(m);m.material.dispose()}
    pathMesh?.geometry.dispose();progressMesh?.geometry.dispose();pathMesh=progressMesh=null;
  }
  let reachLine=null,reachKey=null;
  function setPlan(plan,project){
    const [a,b,c,d]=bedMatrix(project.cal);
    const tx=140-a*140-b*90,ty=90-c*140-d*90;
    coords.matrixAutoUpdate=false;coords.matrix.set(a,0,-b,tx, 0,1,0,0, -c,0,d,-ty, 0,0,0,1);
    coords.matrixWorldNeedsUpdate=true;settings=project;
    const s=project.stock;
    if(stockLine){coords.remove(stockLine);stockLine.geometry.dispose();stockLine.material.dispose()}
    stockLine=null;
    if(s.x!==0||s.y!==0||s.w!==W||s.h!==H){
      const stock=[[s.x,s.y],[s.x+s.w,s.y],[s.x+s.w,s.y+s.h],[s.x,s.y+s.h],[s.x,s.y]];
      stockLine=stroke(coords,stock.map(p=>place(...p)),0xc1b6a0,.65);
    }
    if(pathPlan!==plan){
      clearPaths();pathPlan=plan;
      if(plan){
        const timeline=timelineFor(plan),positions=new Float32Array(timeline.edges*6);
        let i=0;
        for(const l of timeline.lines)for(let j=1;j<l.points.length;j++)
          for(const p of [l.points[j-1],l.points[j]]){positions[i++]=p[0];positions[i++]=FLOOR+0.65;positions[i++]=-p[1]}
        const attribute=new THREE.BufferAttribute(positions,3);
        function track(color,opacity){
          const g=new THREE.BufferGeometry();g.setAttribute('position',attribute);
          const m=new THREE.LineSegments(g,new THREE.LineBasicMaterial({color,transparent:opacity<1,opacity,depthWrite:false}));
          coords.add(m);return m;
        }
        pathMesh=track(0xf7b88e,.7);progressMesh=track(0xff873c,1);
        progressMesh.renderOrder=2;progressMesh.geometry.setDrawRange(0,0);
      }
    }
    redraw();
  }
  function updatePerimeter(profile){
    const c=settings.cal;
    const key=[c.angle,c.sx,c.sy,c.shear??0,profile.revision].join('/');
    if(key!==reachKey){
      if(reachLine){coords.remove(reachLine);reachLine.geometry.dispose();reachLine.material.dispose();reachLine=null}
      try{
        const edge=framePolygon(profile,{x:0,y:0,w:W,h:H},c);
        reachLine=stroke(coords,edge.map(p=>place(...p)),0xf4b981,.95);
      }catch{
        // A calibration without a continuous reachable perimeter cannot draw one.
      }
      reachKey=key;
    }
  }
  function pose({xy,joints,deltaZ=0,edges=0,marking=false},profile){
    updatePerimeter(profile);
    let theta,bend;
    if(joints){theta=joints[0]-profile.straight[0]+90;bend=joints[1]-profile.straight[1]}
    else{
      try{const t=target(correction(xy,settings.cal),profile.beam,profile);theta=t.a-profile.straight[0]+90;bend=t.b-profile.straight[1]}
      catch{cursor.visible=guide.visible=false;redraw();return}
    }
    shoulder.rotation.y=theta*rad;elbow.rotation.y=bend*rad;
    lift.position.y=Math.min(335,CARRIAGE-53+Math.max(-40,deltaZ));
    const tool=elbow.localToWorld(v3(LOWER_REACH,-NOZZLE_DROP,0));
    cursor.visible=!!xy;cursor.position.set(tool.x,FLOOR+0.85,tool.z);guide.visible=marking&&!!xy;
    if(guide.visible){
      const p=guide.geometry.attributes.position;p.setXYZ(0,tool.x,tool.y,tool.z);p.setXYZ(1,tool.x,FLOOR+0.85,tool.z);p.needsUpdate=true;
    }
    progressMesh?.geometry.setDrawRange(0,Math.max(0,edges)*2);redraw();
  }
  const observer=new ResizeObserver(resize);observer.observe(container);
  return {setPlan,setFrame,pose,reset,frameWork,show(active){visible=active;if(!active)cancelAnimationFrame(cameraFrame);controls.enabled=active;if(active){resize();redraw()}}};
}

