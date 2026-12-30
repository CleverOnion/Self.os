import * as T from 'three'
import {RoundedBoxGeometry} from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import {bindInbox} from './inbox-view.js'
import {createInbox} from './inbox.js'
import {resolveObjectBinding, getBindingApp, createObjectNotesStore, createExperimentStore} from './object-bindings.js'
import {bindObjectNotesView, bindExperimentView} from './object-app-view.js'
import {createWorld, indexWorld, applyLayout} from './world.js'
import {listAssets, isCatalogAsset, validateCatalogObject} from './asset-catalog.js'
import {renderCatalogObject} from './asset-renderer.js'
import {resolveRoomPosition, validateWorldLayout} from './world-geometry.js'
import {captureLayout} from './layout-snapshot.js'
import {createLayoutStore, relocateUnplacedCustomRooms} from './layout-store.js'
import {createBuildSession} from './world-builder.js'
import {createCustomWorldStore} from './custom-world-store.js'
import {studioLight, roomFabricFor, paintWood, paintRug, paintWindow} from './studio-finish.js'
import {roomLayoutSpec, bridgeRenderPlan} from './room-builder.js'
import {AGENT_STATES, createAgentDirector} from './agent-navigation.js'
import {isRuntimeEnabled, createSparkView} from './spark-view.js'
import {YAYA_AGENT_ID, PUDDING_AGENT_ID, getActiveConflictCount, createMemoryView} from './memory-view.js'
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)]
const scene=new T.Scene(), camera=new T.OrthographicCamera(-10,10,6,-6,.1,130)
const render=new T.WebGLRenderer({canvas:$('#map'),alpha:true,antialias:true,powerPreference:'high-performance'})
render.shadowMap.enabled=true;render.shadowMap.autoUpdate=false;render.shadowMap.needsUpdate=true;render.shadowMap.type=T.PCFSoftShadowMap
const hemi=new T.HemisphereLight(0xfff8ed,0xffdecb,1.85),sun=new T.DirectionalLight(0xffefd9,2.08),fill=new T.DirectionalLight(0xddeaff,.8)
scene.add(hemi,sun,sun.target,fill)
sun.position.set(-5,12,6);fill.position.set(5,5,-2)
sun.castShadow=true;sun.shadow.mapSize.set(2048,2048)
Object.assign(sun.shadow.camera,{top:13,bottom:-13,left:-13,right:13,near:.1,far:43});sun.shadow.normalBias=.018;sun.shadow.bias=-.00024
const V=(x=0,y=0,z=0)=>new T.Vector3(x,y,z),pi=Math.PI,tau=pi*2,{sin,cos}=Math
const cream=0xfff4dd,white=0xfffdf7,oak=0xd99352,light=0xf3ba76,wood=0xab6037,dark=0x473438,black=0x202931,gold=0xffb51b,red=0xff6240,mint=0x49bc94,blue=0x508ef8,lilac=0xae8aff,pink=0xf085a8
const DEFAULT_ROOM_WALL=0xf4d4bd, DEFAULT_ROOM_ACCENT=0xc97b52
const PREVIEW_NOTICE='预览模式不保存布局到本地存储'
const EDIT_NOTICE='拖动工位岛自由布置 · 自动避让碰撞并连接木桥'
const COLLISION_NOTICE='与其他房间或会议室太近，已保持安全间距'
const BUILD_BUSY_NOTICE='请先让成员回到工位，再建造或编辑空间'
const CUSTOM_PROTECTED_NOTICE='自定义世界存档处于保护状态，本次无法保存'
const BUILT_IN_ROOM_IDS=new Set(['room-research','room-design','room-dev','room-lab','room-meeting'])
const hasCustomRooms=w=>w.rooms.some(r=>!BUILT_IN_ROOM_IDS.has(r.id))
const initialViewportMode=()=>window.innerWidth<760&&window.innerHeight>window.innerWidth?'portrait':'desktop'
const roomWall=model=>Number.isFinite(model?.wall)?model.wall:DEFAULT_ROOM_WALL
const roomAccent=model=>Number.isFinite(model?.accent)?model.accent:DEFAULT_ROOM_ACCENT
const roomName=model=>typeof model?.name==='string'&&model.name.length>0?model.name:(model?.id??'')
function loadStudioWorld(){
 const base=createWorld()
 const extra=typeof window!=='undefined'?window.__SELF_OS_EXTRA_WORLD__:undefined
 if(extra==null)return {world:base,preview:false,extraRoomIds:new Set(),previewInitialCoords:new Map()}
 try{
  const candidate=structuredClone(base)
  const hubModel=candidate.rooms.find(r=>r.theme==='meeting')
  if(!hubModel)return {world:base,preview:false,extraRoomIds:new Set(),previewInitialCoords:new Map()}
  const baseRoomIds=new Set(base.rooms.map(r=>r.id))
  let added=false
  if(Array.isArray(extra)){
   for(const item of extra){
    if(!item||typeof item!=='object'||Array.isArray(item))throw new Error('Invalid preview room')
    const {bridge,objects:roomObjs,...roomData}=item
    const roomCopy=structuredClone(roomData)
    candidate.rooms.push(roomCopy)
    if(roomObjs!==undefined){
     if(!Array.isArray(roomObjs))throw new Error('Invalid preview objects')
     for(const obj of roomObjs){
      if(!obj||typeof obj!=='object'||Array.isArray(obj))throw new Error('Invalid preview object')
      const objCopy=structuredClone(obj)
      if(objCopy.roomId===undefined)objCopy.roomId=roomCopy.id
      candidate.objects.push(objCopy)
     }
    }
    if(bridge!==undefined){
     candidate.bridges.push(structuredClone(bridge))
    }else{
     const plan=bridgeRenderPlan(roomCopy,hubModel)
     candidate.bridges.push({
      id:'bridge-'+roomCopy.id,
      fromId:roomCopy.id,
      toId:hubModel.id,
      gate:{x:plan.gate.x,z:plan.gate.z},
      approach:{x:plan.approach.x,z:plan.approach.z}
     })
    }
    added=true
   }
  }else if(typeof extra==='object'){
   for(const key of ['rooms','bridges','stations','objects','agents']){
    const list=extra[key]
    if(list===undefined)continue
    if(!Array.isArray(list))throw new Error('Invalid preview '+key)
    for(const item of list){
     candidate[key].push(structuredClone(item))
     added=true
    }
   }
  }else{
   throw new Error('Invalid preview payload')
  }
  if(!added)return {world:base,preview:false,extraRoomIds:new Set(),previewInitialCoords:new Map()}
  indexWorld(candidate)
  const extraRoomIds=new Set(candidate.rooms.filter(r=>!baseRoomIds.has(r.id)).map(r=>r.id))
  const previewInitialCoords=new Map()
  for(const r of candidate.rooms){
   if(extraRoomIds.has(r.id))previewInitialCoords.set(r.id,{x:r.x,z:r.z})
  }
  return {world:candidate,preview:true,extraRoomIds,previewInitialCoords}
 }catch{
  return {world:base,preview:false,extraRoomIds:new Set(),previewInitialCoords:new Map()}
 }
}
const {world:previewWorld,preview:previewMode,extraRoomIds,previewInitialCoords}=loadStudioWorld()
function createMemoryStorage(){
 const map=new Map()
 return {
  getItem:key=>map.has(key)?map.get(key):null,
  setItem:(key,value)=>{map.set(key,String(value))},
  removeItem:key=>{map.delete(key)}
 }
}
const previewAppStorage=previewMode?createMemoryStorage():null
const getAppStorage=()=>previewMode?previewAppStorage:window.localStorage
const objectNotesStore=createObjectNotesStore(getAppStorage)
const experimentStore=createExperimentStore(getAppStorage)
const layoutStore=createLayoutStore(()=>window.localStorage)
const customWorldStore=createCustomWorldStore(()=>window.localStorage)
const modeStates={desktop:null,portrait:null}
let activeMode=null,collisionBannerActive=false
let customCanSave=false,customStatusMessage='',lastBuildRoomId=null
let studio=previewWorld
if(!previewMode){
 const initMode=initialViewportMode()
 const customLoaded=customWorldStore.load(createWorld(),{validateLayout:false})
 const layoutLoaded=layoutStore.load(initMode,customLoaded.world)
 customCanSave=customLoaded.canSave
 customStatusMessage=customLoaded.message
 if(customLoaded.source==='storage'&&layoutLoaded.protected){
  customCanSave=false
  customStatusMessage='自定义世界与当前视口布局冲突或存档异常，已保护原数据且本次无法保存'
 }
 studio=layoutLoaded.world
 modeStates[initMode]={
  snapshot:layoutLoaded.snapshot,
  canSave:layoutLoaded.canSave,
  dirty:layoutLoaded.needsSave,
  statusMessage:layoutLoaded.message
 }
 activeMode=initMode
}
let index=indexWorld(studio)
const hubId=index.hub.id
const buildSession=createBuildSession(studio)
const agentDirector=createAgentDirector(studio)
const labels=$('#labels'), hex=n=>'#'+((Number.isFinite(n)?n:DEFAULT_ROOM_ACCENT)&0xffffff).toString(16).padStart(6,'0')
const sparkAgentRecord=index.agents.get('agent-spark')??null
const sparkStationId=sparkAgentRecord?.stationId??''
const runtimeEnabled=isRuntimeEnabled({doc:document,preview:previewMode,search:typeof location!=='undefined'?location.search:''})
const sparkView=createSparkView({
 enabled:runtimeEnabled,
 stationId:sparkStationId,
 doc:document,
 labelsContainer:labels,
 onSelectSpark:()=>inspect('agent-spark',true)
})
sparkView.start()
const yayaStationId=index.agents.get(YAYA_AGENT_ID)?.stationId??''
const puddingStationId=index.agents.get(PUDDING_AGENT_ID)?.stationId??''
const memoryStations={}
if(yayaStationId)memoryStations[YAYA_AGENT_ID]=yayaStationId
if(puddingStationId)memoryStations[PUDDING_AGENT_ID]=puddingStationId
const memoryAgentByStation=new Map(Object.entries(memoryStations).map(([agentId,sid])=>[sid,agentId]))
const memoryView=createMemoryView({
 enabled:runtimeEnabled,
 stations:memoryStations,
 doc:document,
 labelsContainer:labels,
 getStorage:getAppStorage,
 onSelectAgent:id=>inspect(id,true)
})
memoryView.start()
const sparkIndicators=new Map()
const memoryIndicators=new Map()
function attachSparkIndicator(g,station,deskItem){
 if(!sparkView.enabled||!sparkStationId||station.id!==sparkStationId)return
 const mat=new T.MeshBasicMaterial({color:0x9a958d})
 const bar=put(g,new T.Mesh(geo('spark-ind',()=>new RoundedBoxGeometry(.46,.075,.07,1,.02)),mat),station.x+deskItem.width/2-.38,1.03,station.z+.32)
 bar.castShadow=bar.receiveShadow=false
 bar.userData.sparkIndicator=station.id
 sparkIndicators.set(station.id,{mesh:bar,material:mat})
}
function attachMemoryIndicator(g,station,deskItem){
 if(!memoryView.enabled)return
 const agentId=memoryAgentByStation.get(station.id)
 if(!agentId)return
 const mat=new T.MeshBasicMaterial({color:0x9a958d})
 const bar=put(g,new T.Mesh(geo('memory-ind',()=>new RoundedBoxGeometry(.42,.07,.068,1,.02)),mat),station.x-deskItem.width/2+.38,1.03,station.z+.32)
 bar.castShadow=bar.receiveShadow=false
 bar.userData.memoryIndicator=station.id
 memoryIndicators.set(station.id,{mesh:bar,material:mat,agentId})
}
function updateMemoryIndicators(t){
 if(!memoryView.enabled||!memoryIndicators.size)return
 const state=memoryView.getState()
 const snap=state.snapshot
 const eventCount=Number.isInteger(snap?.stats?.eventCount)?snap.stats.eventCount:(snap?.events?.length??0)
 const conflicts=getActiveConflictCount(snap)
 for(const ind of memoryIndicators.values()){
  let color=0x9a958d,scaleY=1
  if(!state.online||snap?.storageBlocked)color=0xc4442b
  else if(ind.agentId===PUDDING_AGENT_ID&&conflicts>0){
   color=0xd99a1e
   scaleY=.82+.32*Math.abs(sin(t*3.8))
  }else if(eventCount>0){
   color=ind.agentId===PUDDING_AGENT_ID?0x32a87b:0x49bc94
  }
  ind.material.color.setHex(color)
  ind.mesh.scale.y=scaleY
 }
}
function updateSparkIndicators(t){
 if(!sparkView.enabled||!sparkIndicators.size)return
 const state=sparkView.getState()
 const snap=state.snapshot
 let color=0x9a958d,scaleY=1
 if(!state.online||snap?.storageBlocked||snap?.status==='failed')color=0xc4442b
 else if(snap?.status==='running'){
  color=0xf36324
  scaleY=.78+.38*Math.abs(sin(t*4.5))
 }else if(snap?.status==='paused')color=0xd99a1e
 else if(snap?.status==='completed')color=0x32a87b
 else if(snap?.status==='cancelled')color=0x8b8a84
 for(const ind of sparkIndicators.values()){
  ind.material.color.setHex(color)
  ind.mesh.scale.y=scaleY
 }
}
const roomViews=new Map(), roomLights=new Map(), botViews=new Map(), objectViews=new Map()
const rooms=[],bots=[],glows=[],screens=[],leaves=[0x468844,0x629e42,0x88be43,0x377759]
let night=false
let seed=329;const rnd=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296)
function put(p,o,x=0,y=0,z=0){p.add(o);o.position.set(x,y,z);return o}
function group(p,x,y,z,yaw=0){const o=put(p,new T.Group(),x,y,z);o.rotation.y=yaw;return o}
const geos=new Map(),mats=new Map()
function geo(k,make){if(!geos.has(k))geos.set(k,make());return geos.get(k)}
function mat(c){if(c.isMaterial)return c;if(!mats.has(c))mats.set(c,new T.MeshLambertMaterial({color:c}));return mats.get(c)}
function mesh(p,g,c,x,y,z){const o=put(p,new T.Mesh(g,mat(c)),x,y,z);o.castShadow=o.receiveShadow=true;return o}
function box(p,c,x,y,z,w,h,d,r=.025){
 let o=mesh(p,geo(['b',w,h,d,r].join(','),()=>r>.013?new RoundedBoxGeometry(w,h,d,r>.12?2:1,r):new T.BoxGeometry(w,h,d)),c,x,y,z);return o
}
function ball(p,c,x,y,z,w,h=w,d=w){
 const o=mesh(p,geo('s',()=>new T.SphereGeometry(1,12,8)),c,x,y,z);o.scale.set(w,h,d);return o
}
function cy(p,c,x,y,z,r,h,b=r,n=18){return mesh(p,geo([r,h,b,n].join(','),()=>new T.CylinderGeometry(r,b,h,n)),c,x,y,z)}
function ring(p,c,x,y,z,r,t){const o=mesh(p,geo('ring'+r+','+t,()=>new T.TorusGeometry(r,t,6,32)),c,x,y,z);o.rotation.x=pi/2;return o}
function rod(p,c,a,b,r=.025){let v=b.clone().sub(a),d=a.clone().lerp(b,.5),o=cy(p,c,d.x,d.y,d.z,r,v.length(),r,12);o.quaternion.setFromUnitVectors(V(0,1),v.normalize());return o}
const standard=new T.MeshPhongMaterial({vertexColors:true,specular:0x16120f,shininess:18})
const ceramic=teamColor=>new T.MeshPhongMaterial({color:teamColor,specular:0x78726a,shininess:44})
const visor=new T.MeshPhongMaterial({color:0x122130,specular:0x57718c,shininess:70})
function batch(p,lights=false){
 // Bake the static painted furniture into one mesh per island.
 p.updateWorldMatrix(true,true);let inv=p.matrixWorld.clone().invert(),list=[],count=0
 p.traverse(o=>{
  if(!o.isMesh)return
  const use=lights ? o.material===bulbs : mats.get(o.material.color?.getHex())===o.material
  if(use){list.push(o);count+=o.geometry.index?.count||o.geometry.attributes.position.count}
 })
 if(!list.length)return
 let geo=new T.BufferGeometry(),pos=new Float32Array(count*3),nor=new Float32Array(count*3),col=new Float32Array(count*3),k=0,v=V()
 for(let o of list){
 let g=o.geometry,m=new T.Matrix4().multiplyMatrices(inv,o.matrixWorld),n=new T.Matrix3().getNormalMatrix(m),c=o.material.color
 let total=g.index?.count||g.attributes.position.count
 for(let i=0;i<total;i++){
 let j=g.index?g.index.getX(i):i
 v.fromBufferAttribute(g.attributes.position,j).applyMatrix4(m).toArray(pos,k)
 v.fromBufferAttribute(g.attributes.normal,j).applyNormalMatrix(n).toArray(nor,k);c.toArray(col,k);k+=3}
 o.removeFromParent()
 }
 for(let [a,d] of [['position',pos],['normal',nor],['color',col]])geo.setAttribute(a,new T.BufferAttribute(d,3))
 const merged=mesh(p,geo,lights?bulbs:standard,0,0,0)
 if(lights)merged.castShadow=merged.receiveShadow=false
 else batch(p,true)
}
function texture(draw,w=512,h=320){
 let canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;let c=canvas.getContext('2d');draw(c,w,h)
 const t=new T.CanvasTexture(canvas);t.colorSpace=T.SRGBColorSpace;t.anisotropy=4;return t
}
const soft=texture((c,w)=>{let g=c.createRadialGradient(128,128,0,128,128,128);g.addColorStop(0,'#fff');g.addColorStop(.48,'#ffffff97');g.addColorStop(1,'#fff0');c.fillStyle=g;c.fillRect(0,0,w,w)},256,256)
function shadow(p,x,y,z,w,d,opacity=.32){
 let m=new T.MeshBasicMaterial({map:soft,color:0x652b0d,transparent:true,opacity,depthWrite:false})
 let o=put(p,new T.Mesh(new T.PlaneGeometry(w,d),m),x,y,z);o.rotation.x=-pi/2;return o
}
function panel(p,x,y,z,w,h,t){
 const m=new T.MeshBasicMaterial({map:t})
 let o=put(p,new T.Mesh(new T.PlaneGeometry(w,h),m),x,y,z);screens.push(m);return o
}
const windowSkies = {
 day:texture((c,w,h)=>paintWindow(c,w,h,false)),
 night:texture((c,w,h)=>paintWindow(c,w,h,true))
}
const windows=[]
const boards=texture(paintWood,1024,720)
const bulbs=new T.MeshBasicMaterial({color:0xffedaa})
function surface(g,map,x,y,z,w,d,cutout=false){
 const material=new T.MeshLambertMaterial({map,alphaTest:cutout?.45:0})
 const plane=put(g,new T.Mesh(new T.PlaneGeometry(w,d),material),x,y,z)
 plane.rotation.x=-pi/2
 plane.receiveShadow=true
}
// Wall-mounted halos are painted together to avoid a point light per bulb.
const halos=[]
function bunting(g){
 const cable=0x675253
 const position=k=>V(-2.35+k*.47,2.94-.26*Math.abs(sin(k*pi/5)),-1.44)
 for(let k=0;k<=10;k++){
  const a=position(k)
  if(k)rod(g,cable,position(k-1),a,.012)
  cy(g,cable,a.x,a.y-.032,a.z,.032,.06)
  ball(g,bulbs,a.x,a.y-.106,a.z,.058,.075,.058)
 }
 const warmth=texture((ctx,w,h)=>{
  for(let k=0;k<=10;k++){
   const a=position(k),x=(a.x+2.7)*w/5.4,y=(2.85-a.y+.106)*h/1.2
   const gradient=ctx.createRadialGradient(x,y,0,x,y,85)
   gradient.addColorStop(0,'#ffda75dc')
   gradient.addColorStop(.36,'#ffab465f')
   gradient.addColorStop(1,'#ff9c3100')
   ctx.fillStyle=gradient
   ctx.fillRect(x-85,y-85,170,170)
  }
 },1024,228)
 const material=new T.MeshBasicMaterial({map:warmth,transparent:true,depthWrite:false,blending:T.AdditiveBlending})
 const halo=put(g,new T.Mesh(new T.PlaneGeometry(5.4,1.2),material),0,2.25,-1.705)
 halos.push(halo)
}
function equipment(g,i){
 // Accessories sit outside the walking lanes and move with their parent island.
 if(i===0){
  const pile=group(g,2.22,.007,.1,-.14)
  for(let n=0;n<3;n++){
   const book=group(pile,0,n*.119,0,[.06,-.13,.1][n])
   box(book,[mint,red,gold][n],0,.07,0,.55,.118,.45,.018)
   box(book,cream,.012,.07,.012,.54,.082,.445,.012)
  }
  plant(pile,0,.364,0,.51,white)
 }else if(i===1){
  const cup=group(g,1.9,.965,1.03)
  cy(cup,lilac,0,.135,0,.112,.27,.089)
  for(let k=0;k<4;k++){
   const a=V((k-1.5)*.072,.47+.058*(k%2),0)
   rod(cup,[gold,red,blue,mint][k],V(0,.1,0),a,.022)
   ball(cup,wood,a.x,a.y,a.z,.023,.05,.023)
  }
 }else if(i===2){
  const arcade=group(g,2.02,-.01,-.87,-.26)
  box(arcade,black,0,1.632,.015,.88,.17,.8,.04)
  for(let k=-2;k<=2;k++)box(arcade,[red,gold,cream,mint,blue][k+2],k*.135,1.632,.42,.1,.073,.02,.009)
  box(arcade,dark,0,.434,.354,.36,.24,.03,.03)
  box(arcade,gold,0,.44,.375,.05,.136,.025,.01)
  for(let k=0;k<2;k++)cy(arcade,k?red:blue,.08+.13*k,.931,.48,.052,.042)
 }else{
  const stand=group(g,1.49,.965,-.76)
  for(let k=0;k<3;k++){
   const a=k*2.094
   const end=V(.28*cos(a),.68+.19*sin(a),.23*sin(a))
   rod(stand,cream,V(0,.68,0),end,.024)
   ball(stand,[red,blue,gold][k],end.x,end.y,end.z,.091)
  }
  cy(stand,wood,0,.027,0,.127,.054)
  cy(stand,cream,0,.36,0,.022,.65)
  ball(stand,dark,0,.68,0,.116)
 }
}
const art=Array.from({length:9},(_,i)=>texture((c,w,h)=>{
 const C=['#f46a38','#ffc745','#a393fa','#4abca0','#488aea','#fff1cd','#f8a3bd']
 function rect(x,y,a,b,f){c.fillStyle=f;c.fillRect(x,y,a,b)}
 function circ(x,y,a,f){c.fillStyle=f;c.beginPath();c.arc(x,y,a,0,tau);c.fill()}
 rect(0,0,w,h,i===4?'#1e2d43':i===5?'#182750':'#fff5db')
 if(i===0||i===1){rect(0,0,w,h,i?'#95dbff':'#ffdf9c');circ(348,95,56,i?'#fffad0':C[0])
 for(let j=0;j<5;j++){c.beginPath();c.moveTo(0,h);for(let a=0;a<=w;a+=2)c.lineTo(a,154+35*j+32*sin(a*.012+j*1.3)+11*sin(a*.033+j));c.lineTo(w,h);c.fillStyle=(i?['#cae28d','#8cca65','#77af42','#569641','#437236']:['#aadaca','#58b3b2','#2e90a6','#276493','#1c436d'])[j];c.fill()}
 }else if(i===2){for(let y=0;y<3;y++)for(let x=0;x<5;x++){let l=x*103,b=y*107;rect(l,b,103,107,C[(x*2+y*3)%7]);circ(l+51,b+53,46,C[(x*3+2+y)%7])}}
 else if(i===3){rect(0,0,w,h,'#f2d6d5');circ(205,152,120,'#ff6534');circ(290,154,116,'#ffd048');rect(48,253,408,25,'#2e3049');rect(230,38,30,190,'#875de0')}
 else if(i===4){rect(0,0,120,h,'#172131');for(let l=0;l<12;l++){rect(20,20+24*l,30+rnd()*54,9,'#7092b8');let n=143+(l%4)*19;for(let j=0;j<3;j++){let k=32+rnd()*48;rect(n,21+24*l,k,10,['#5ed9cb','#fa967b','#9dbafa','#ffca6f'][(l+j)%4]);n+=k+14}}}
 else if(i===5){for(let k=0;k<70;k++)circ(rnd()*512,rnd()*320,rnd()*3,'white');for(let j=0;j<4;j++){c.beginPath();c.strokeStyle=C[j];c.lineWidth=5;c.ellipse(256,160,81+30*j,53,j*.5,0,tau);c.stroke()}circ(256,160,40,'#ffb852')}
 else if(i===6){rect(0,0,w,h,'#ddf7ec');for(let j=0;j<9;j++)rect(30+j*52,270-26*(j%4+2)-j*9,34,26*(j%4+2)+j*9,C[(j%2)+3]);rect(40,22,118,24,'#344d4a')}
 else if(i===7){rect(0,0,w,h,'#ead8ff');for(let j=0;j<7;j++){circ(250+85*cos(j*.9),153+83*sin(j*.9),58,'#f8faf1')}circ(250,152,66,'#ffa919')}
 else{rect(0,0,w,h,'#faf2dd');for(let j=0;j<5;j++){rect(37,42+j*52,30,30,C[j]);rect(88,48+j*52,180+rnd()*180,14,'#535969')}}
}))
const sharedTextures=new Set([soft,boards,windowSkies.day,windowSkies.night,...art])
function plant(p,x,y,z,s=1,c=cream){
 const g=group(p,x,y,z);g.scale.setScalar(s)
 shadow(g,0,.01,0,.82,.73)
 cy(g,c,0,.2,0,.24,.39,.18);cy(g,wood,0,.4,0,.203,.02)
 ring(g,c,0,.37,0,.226,.03)
 for(let i=0;i<10;i++){
 let a=i*2.4,w=i%2===0?.21:.13,h=.62+rnd()*.37
 let b=ball(g,leaves[i%4],cos(a)*w,h,sin(a)*w,.117,h*.52,.08)
 b.rotation.order='YXZ';b.rotation.y=-a+pi/2;b.rotation.x=(i%2?.31:.91)
 }
}
function poster(p,x,y,z,w,h,i){
 box(p,wood,x,y,z,w+.13,h+.13,.077,.02);box(p,white,x,y,z+.04,w+.075,h+.075,.03,.012)
 panel(p,x,y,z+.059,w,h,art[i])
}
function books(p,x,y,z,n){
 for(let i=0;i<n;i++){let h=.29+rnd()*.21,c=[mint,red,cream,blue,gold,pink][i%6]
 box(p,c,x+i*.124,y+h/2,z,.114,h,.26,.012);box(p,cream,x+i*.124,y+h*.68,z+.131,.088,.036,.01,.002)}
}
function mug(p,x,y,z,c){
 cy(p,c,x,y+.114,z,.11,.22);cy(p,wood,x,y+.225,z,.087,.01);ring(p,c,x+.1,y+.12,z,.065,.026).rotation.x=0
}
function lamp(p,x,y,z,c=gold){
 const g=group(p,x,y,z)
 cy(g,c,0,.035,0,.155,.07)
 rod(g,wood,V(0,0,0),V(-.15,.45,0),.035);rod(g,wood,V(-.15,.45,0),V(.13,.79,0),.035)
 ball(g,c,-.15,.45,0,.062)
 const head=group(g,.18,.74,0);head.rotation.z=.48
 cy(head,c,0,0,0,.11,.24,.22);cy(head,new T.MeshBasicMaterial({color:0xfffeb3}),0,-.122,0,.19,.025)
 let l=put(g,new T.PointLight(0xffb448,0,2.7),.28,.48,.05);l.visible=false;glows.push(l)
}
function monitor(p,x,y,z,j,w=1.12,angle=0){
 let h=w*.64,g=group(p,x,y,z,angle)
 box(g,dark,0,.025,0,.47,.05,.25);box(g,black,0,.23,0,.11,.42,.08)
 box(g,black,0,h/2+.2,0,w+.09,h+.09,.105,.047)
 panel(g,0,h/2+.2,.056,w,h,art[j]);ball(g,white,0,.181,.055,.013)
}
function keyboard(p,x,y,z){
 box(p,white,x,y+.023,z,.74,.046,.256)
 for(let i=-4;i<=4;i++)for(let j=-1;j<=1;j++)box(p,j===1&&i===4?red:0xd3cdc8,x+.074*i,y+.054,z+.07*j,.06,.02,.05,0)
 ball(p,white,x+.56,y+.05,z,.079,.056,.11)
}
function desk(p,x,z,w,j,c){
 shadow(p,x,.012,z,w*1.3,1.8)
 for(let k of [-1,1]){
 box(p,light,x+k*(w/2-.18),.4,z,.19,.8,.77)
 box(p,wood,x+k*(w/2-.18),.08,z,.21,.12,.79)}
 box(p,oak,x,.8,z,w,.15,1,.055);box(p,0xffd294,x,.88,z,w,.07,1,.035)
 if(j===4){for(let k of [-1,1])monitor(p,x+k*.62,.92,z-.17,k<0?4:5,1.08,-k*.23)}
 else monitor(p,x,.92,z-.17,j,1.05)
 keyboard(p,x,.92,z+.25)
 if(w>2.28)lamp(p,x-w/2+.25,.92,z-.15,c)
 else mug(p,x+.75,.92,z+.1,c)
}
function stool(p,x,z,c,y=.48,r=.36){
 shadow(p,x,.019,z,1,.86)
 for(let i=0;i<4;i++){let a=pi*(.25+i/2);rod(p,wood,V(cos(a)*r*.85+x,0,sin(a)*r*.85+z),V(cos(a)*r*.62+x,y,sin(a)*r*.62+z),.05)}
 cy(p,oak,x,y-.083,z,r,.12);cy(p,c,x,y,z,r+.01,.11)
 ring(p,c,x,y,z,r-.028,.055)
}
// Theme selects a decoration recipe only. Entity relationships use stable IDs.
function floor(g,model,spec,fabric){
 const {plinthLower:pl,plinthUpper:pu,trim:tr,floorSurface:fs,planks,plate,backWall:bw,backBase:bb,backTrim:bt,sideWall:sw,lowWall:lw,sideCap:sc,sideTrim:st,sideBase:sb,wallShadow:ws,groundShadows:gs}=spec
 box(g,0xc37940,pl.x,pl.y,pl.z,pl.w,pl.h,pl.d,pl.r)
 box(g,0xf2b872,pu.x,pu.y,pu.z,pu.w,pu.h,pu.d,pu.r)
 for(let k=0;k<planks.length;k++){
  const pk=planks[k]
  box(g,[0xffd49a,0xf5bd80,0xffca88,0xf9c88d][k%4],pk.x,pk.y,pk.z,pk.w,pk.h,pk.d,pk.r)
  // Keep the original decoration seed when using the textured floor.
  rnd();rnd()
 }
 surface(g,boards,fs.x,fs.y,fs.z,fs.w,fs.d)
 surface(g,texture((c,w,h)=>paintRug(c,w,h,fabric),768,352),fabric.x,.011,spec.rugZ,fabric.width,fabric.depth,true)
 // Recessed trim around each miniature plinth.
 box(g,wood,tr.x,tr.y,tr.z,tr.w,tr.h,tr.d,tr.r)
 box(g,roomAccent(model),plate.x,plate.y,plate.z,plate.w,plate.h,plate.d,plate.r)
 for(let j=-1;j<=1;j++)ball(g,cream,j*.13,plate.y-.001,plate.studZ,.029)
 box(g,roomWall(model),bw.x,bw.y,bw.z,bw.w,bw.h,bw.d,bw.r)
 box(g,white,bb.x,bb.y,bb.z,bb.w,bb.h,bb.d,bb.r)
 box(g,roomWall(model),sw.x,sw.y,sw.z,sw.w,sw.h,sw.d,sw.r)
 box(g,roomWall(model),lw.x,lw.y,lw.z,lw.w,lw.h,lw.d,lw.r)
 box(g,light,sc.x,sc.y,sc.z,sc.w,sc.h,sc.d)
 box(g,cream,bt.x,bt.y,bt.z,bt.w,bt.h,bt.d,bt.r)
 box(g,cream,st.x,st.y,st.z,st.w,st.h,st.d,st.r)
 box(g,white,sb.x,sb.y,sb.z,sb.w,sb.h,sb.d,sb.r)
 if(model.theme==='research'||model.theme==='lab')bunting(g)
 shadow(g,ws.x,ws.y,ws.z,ws.w,ws.d,ws.opacity)
 for(const s of gs)shadow(g,s.x,s.y,s.z,s.w,s.d,s.opacity)
}
function windowArt(g,x,y,z,w,h){
 box(g,cream,x,y,z,w+.18,h+.18,.155,.065)
 const pane=panel(g,x,y,z+.08,w,h,windowSkies.day)
 windows.push(pane.material)
 box(g,white,x,y,z+.09,.055,h,.045);box(g,white,x,y+.13,z+.09,w,.046,.045)
 box(g,light,x,y-h/2-.07,z+.09,w+.31,.106,.32)
}
function cabinet(g,x,z,w){
 box(g,oak,x,.45,z,w,.83,.7,.044);box(g,light,x,.9,z,w+.04,.12,.73)
 for(let j of [-1,1]){box(g,cream,x,.47+j*.198,z+.36,w-.1,.356,.065);box(g,oak,x,.48+j*.198,z+.41,.25,.065,.06)}
}
function shelf(g,x,z,w){
 box(g,wood,x,1.17,z,w,2.34,.33);for(let k of [-1,1])box(g,light,x+k*(w/2-.049),1.2,z+.11,.104,2.4,.51)
 for(let j=0;j<4;j++){let y=.07+j*.565;box(g,light,x,y,z+.099,w,.075,.48)
 books(g,x-w/2+.16,y+.04,z+.19,Math.floor((w-.21)/.124))}
 box(g,light,x,2.38,z+.11,w+.05,.115,.53)
}
function board(g,x,y,w){
 box(g,cream,x,y,-1.67,w+.14,1.24,.106,.04)
 box(g,0xcb8651,x,y,-1.603,w,1.1,.05)
 for(let j=0;j<6;j++){let l=x+(j%3-1)*w*.302,h=y+(j<3?.225:-.234)
 let note=group(g,l,h,-1.55);note.rotation.z=rnd()*.36-.18
 box(note,[0xffe66b,white,0xff9392,0xacf2bf][j%4],0,0,0,w*.25,.355,.02,.006);ball(note,red,0,.132,.03,.029)
 for(let b=0;b<2;b++)box(note,0x966f59,0,.024-b*.08,.014,w*(.12+.07*rnd()),.024,.01,0)}
}
function clocks(g,x,y){
 cy(g,red,x,y,-1.65,.35,.08).rotation.x=pi/2;cy(g,white,x,y,-1.60,.31,.05).rotation.x=pi/2
 for(let i=0;i<12;i++)ball(g,black,x+.252*cos(i*pi/6),y+.252*sin(i*pi/6),-1.566,.016)
 rod(g,black,V(x,y,-1.55),V(x-.11,y+.086,-1.55));rod(g,black,V(x,y,-1.55),V(x+.092,y+.19,-1.55),.016)
}
function workshopProps(g,model,spec){
 const halfW=spec.width/2, halfD=spec.depth/2, s=spec.sideSign
 const benchW=Math.min(2.1,Math.max(1.2,spec.width-1.6))
 const benchD=Math.min(.86,Math.max(.62,spec.depth*.24))
 const benchX=s*Math.min(.45,Math.max(0,halfW-1.35))
 const benchZ=-halfD+.34+benchD/2
 shadow(g,benchX,.012,benchZ,benchW*1.18,benchD*1.55)
 for(const k of [-1,1]){
  const lx=benchX+k*(benchW/2-.15)
  box(g,light,lx,.39,benchZ,.14,.78,benchD*.84)
  box(g,wood,lx,.075,benchZ,.17,.11,benchD*.88)
 }
 box(g,oak,benchX,.79,benchZ,benchW,.12,benchD,.045)
 box(g,0xffd294,benchX,.865,benchZ,benchW,.06,benchD,.03)
 lamp(g,benchX-s*(benchW/2-.26),.9,benchZ-.12,roomAccent(model))
 box(g,0xc97b52,benchX,.98,benchZ-.08,.32,.16,.24,.025)
 mug(g,benchX+s*(benchW/2-.22),.9,benchZ+.12,mint)
 if(spec.width>=3.6){
  const shelfW=Math.min(1.05,spec.width*.24)
  const shelfX=s*(halfW-shelfW/2-.36)
  box(g,light,shelfX,1.88,-halfD+.4,shelfW,.09,.36)
  books(g,shelfX-shelfW/2+.12,1.93,-halfD+.42,Math.max(2,Math.floor((shelfW-.2)/.124)))
  const posterW=Math.min(1.38,spec.width*.31)
  const posterH=Math.min(.92,posterW*.62)
  const posterX=-s*Math.min(halfW-posterW/2-.32,Math.max(0,halfW*.32))
  poster(g,posterX,1.94,-halfD+.27,posterW,posterH,6)
 }else{
  const posterW=Math.min(1.38,spec.width*.46)
  const posterH=Math.min(.86,posterW*.62)
  poster(g,0,1.94,-halfD+.27,posterW,posterH,6)
 }
 const plantScale=Math.min(.92,Math.max(.46,spec.width/5.2))
 const plantX=s*(halfW-.62)
 const plantZ=Math.min(halfD-.68,Math.max(benchZ+benchD/2+.45,.2))
 plant(g,plantX,0,plantZ,plantScale,cream)
}
function populateRoomProps(g,model,spec){
 switch(model.theme){
 case 'research':
  windowArt(g,-.9,2.08,-1.66,2.18,1.04)
  shelf(g,-2.19,-1.36,.79);plant(g,-2.19,2.445,-1.27,.41)
  box(g,light,1.31,2.04,-1.51,2.35,.099,.42)
  books(g,.77,2.096,-1.5,8);plant(g,2.13,2.091,-1.45,.48,red)
  ball(g,0x47afda,.414,2.35,-1.4,.24)
  ring(g,gold,.414,2.35,-1.4,.289,.025).rotation.x=1.22
  plant(g,-2.14,0,1.14,1.28,cream)
  equipment(g,0)
  break
 case 'design':
  poster(g,-1.91,2.02,-1.676,.85,1.05,3);poster(g,-.75,2.1,-1.67,1.13,.83,2)
  board(g,1.22,1.994,2.13)
  cabinet(g,2.13,.85,.87);plant(g,2.26,.975,.75,.69,white)
  for(let j=0;j<5;j++)box(g,[red,blue,mint,gold,pink][j],-2.25,.074+j*.115,-.52,.62,.11,.58)
  box(g,white,-2.24,.615,-.52,.61,.04,.59)
  lamp(g,.08,.924,-.83,gold)
  equipment(g,1)
  break
 case 'dev':
  mug(g,1.55,.93,-.65,mint)
  cabinet(g,-2.034,-.96,.86);box(g,black,-2,1.4,-.99,.69,.87,.49,.05)
  for(let j=0;j<2;j++){ring(g,0x59e3e6,-2,1.22+.36*j,-.735,.147,.021).rotation.x=pi/2;cy(g,blue,-2,1.22+.36*j,-.73,.1,.03).rotation.x=pi/2}
  poster(g,-1.87,2.287,-1.68,.86,.58,5)
  box(g,light,.1,2.08,-1.48,2.56,.11,.42);books(g,-.9,2.142,-1.45,6)
  plant(g,.84,2.142,-1.4,.44)
  clocks(g,2.03,2.15)
  plant(g,-2.17,0,.84,1.26,gold)
  // little arcade cabinet
  {const a=group(g,2.02,-.01,-.87,-.26);box(a,red,0,.63,0,.77,1.26,.7,.07);box(a,blue,0,1.23,0,.8,.76,.73)
  panel(a,0,1.27,.38,.68,.49,art[2]);box(a,gold,0,.86,.36,.84,.1,.43)
  cy(a,dark,-.2,.963,.414,.03,.19);ball(a,red,-.2,1.06,.42,.075)}
  equipment(g,2)
  break
 case 'lab':
  windowArt(g,1.16,2,-1.666,2.24,1.11)
  poster(g,-1.3,2.07,-1.67,1.48,.91,7)
  cabinet(g,1.81,-.78,1.25)
  for(let k=0;k<2;k++)plant(g,1.92+k*.33,.973,-.74,.54-.1*k,[red,gold][k])
  for(let k=0;k<3;k++){let x=-1.48+.19*k;cy(g,[blue,pink,mint][k],x,1.055,-.5,.073,.27);cy(g,white,x,1.24,-.5,.057,.12)}
  plant(g,2,0,1.1,1.11,white)
  {const a=group(g,-2.27,0,-.98);cy(a,cream,0,.45,0,.321,.89)
  cy(a,0x50acb7,0,.97,0,.299,.21);ball(a,0x98ecde,0,1.16,0,.28,.29,.28)
  ring(a,cream,0,1.39,0,.19,.056);plant(a,0,1.38,0,.71,gold)}
  equipment(g,3)
  break
 default:
  workshopProps(g,model,spec)
  break
 }
}
function attachRoomTag(view){
 if(view.tag)return view.tag
 const {id}=view.model
 const tag=document.createElement('button')
 tag.className='badge'+(id===hubId?' hub':'')
 tag.style.setProperty('--color',hex(roomAccent(view.model)))
 tag.textContent=roomName(view.model)
 tag.dataset.action='room:'+id
 labels.append(tag)
 view.tag=tag
 return tag
}
function attachRoomLight(view){
 const {id}=view.model
 if(roomLights.has(id))return roomLights.get(id)
 const pos=view.spec?.light??{x:0,y:1.97,z:.34,distance:5.1}
 const l=put(view.g,new T.PointLight(0xffb859,0,pos.distance),pos.x,pos.y,pos.z)
 const state=studioLight(night)
 l.visible=night
 l.intensity=state.lamp
 glows.push(l)
 roomLights.set(id,l)
 return l
}
const assetPalette={cream,white,oak,light,wood,dark,black,gold,red,mint,blue,lilac,pink}
const assetCtx={group,box,ball,cy,ring,rod,shadow,panel,art,plant,poster,books,mug,lamp,monitor,keyboard,cabinet,shelf,board,palette:assetPalette}
function isSharedGeo(g){
 for(const v of geos.values())if(v===g)return true
 return false
}
function isSharedMat(m){
 if(m===standard||m===bulbs||m===eyeMat)return true
 for(const v of mats.values())if(v===m)return true
 return false
}
function disposeSubtree(root){
 const lightsToRemove=new Set()
 const matsToRemove=new Set()
 const geosToDispose=new Set()
 const matsToDispose=new Set()
 const texToDispose=new Set()
 root.traverse(o=>{
  if(o.isPointLight){lightsToRemove.add(o);return}
  if(!o.isMesh)return
  if(o.geometry&&!isSharedGeo(o.geometry))geosToDispose.add(o.geometry)
  const list=Array.isArray(o.material)?o.material:[o.material]
  for(const m of list){
   if(!m)continue
   matsToRemove.add(m)
   if(!isSharedMat(m)){
    matsToDispose.add(m)
    if(m.map&&!sharedTextures.has(m.map))texToDispose.add(m.map)
   }
  }
 })
 if(lightsToRemove.size){
  for(let i=glows.length-1;i>=0;i--){
   if(lightsToRemove.has(glows[i]))glows.splice(i,1)
  }
 }
 if(matsToRemove.size){
  for(let i=screens.length-1;i>=0;i--){
   if(matsToRemove.has(screens[i]))screens.splice(i,1)
  }
  for(let i=windows.length-1;i>=0;i--){
   if(matsToRemove.has(windows[i]))windows.splice(i,1)
  }
 }
 for(const t of texToDispose)t.dispose()
 for(const m of matsToDispose)m.dispose()
 for(const g of geosToDispose)g.dispose()
}
function unmountObject(objectId){
 const ov=objectViews.get(objectId)
 if(!ov)return
 disposeSubtree(ov.g)
 ov.g.removeFromParent()
 objectViews.delete(objectId)
}
function unmountRoom(id){
 if(id===hubId)return
 const view=roomViews.get(id)
 if(!view)return
 for(const [sid,ind] of [...sparkIndicators.entries()]){
  if(index.stations.get(sid)?.roomId===id||!ind.mesh.parent){
   sparkIndicators.delete(sid)
  }
 }
 for(const [sid,ind] of [...memoryIndicators.entries()]){
  if(index.stations.get(sid)?.roomId===id||!ind.mesh.parent){
   memoryIndicators.delete(sid)
  }
 }
 for(const [objId,ov] of [...objectViews.entries()]){
  if(ov.roomId===id)unmountObject(objId)
 }
 disposeSubtree(view.g)
 view.g.removeFromParent()
 const light=roomLights.get(id)
 if(light){
  const li=glows.indexOf(light)
  if(li>=0)glows.splice(li,1)
  roomLights.delete(id)
 }
 if(view.tag){
  view.tag.remove()
  view.tag=null
 }
 roomViews.delete(id)
 const ri=rooms.indexOf(view)
 if(ri>=0)rooms.splice(ri,1)
}
function rebuildRoomObjects(roomId){
 const view=roomViews.get(roomId)
 if(!view)return
 const desired=index.roomObjects.get(roomId)||[]
 const desiredById=new Map(desired.map(item=>[item.id,item]))
 for(const [objId,ov] of [...objectViews.entries()]){
  if(ov.roomId!==roomId)continue
  const nextItem=desiredById.get(objId)
  if(!nextItem||JSON.stringify(ov.item)!==JSON.stringify(nextItem)){
   unmountObject(objId)
  }
 }
 for(const item of desired){
  if(objectViews.has(item.id))continue
  const normalized=validateCatalogObject(item,view.model)
  const objGroup=renderCatalogObject(assetCtx,view.g,normalized)
  objectViews.set(item.id,{item:structuredClone(item),spec:normalized,g:objGroup,roomId})
 }
}
function mountRoom(model){
 if(roomViews.has(model.id))return roomViews.get(model.id)
 const {id,x,z,yaw}=model
 const spec=roomLayoutSpec(model)
 const fabric=roomFabricFor(model)
 const g=group(scene,x,0,z,yaw)
 g.userData.room=id
 floor(g,model,spec,fabric)
 for(const station of studio.stations){
  if(station.roomId!==id)continue
  const item=index.desks.get(station.id)
  desk(g,station.x,station.z,item.width,item.screen,item.accent)
  attachSparkIndicator(g,station,item)
  attachMemoryIndicator(g,station,item)
 }
 populateRoomProps(g,model,spec)
 batch(g)
 const roomObjList=index.roomObjects.get(id)||[]
 for(const item of roomObjList){
  const normalized=validateCatalogObject(item,model)
  const objGroup=renderCatalogObject(assetCtx,g,normalized)
  objectViews.set(item.id,{item:structuredClone(item),spec:normalized,g:objGroup,roomId:id})
 }
 const view={model,g,spec,fabric,tag:null}
 roomViews.set(id,view)
 rooms.push(view)
 attachRoomLight(view)
 attachRoomTag(view)
 if(roomObjList.length>0)applyLighting()
 return view
}
for(const model of studio.rooms)if(model.id!==hubId&&!extraRoomIds.has(model.id))mountRoom(model)
const hub=group(scene);hub.userData.room=hubId
shadow(hub,0,-.671,.03,7.2,7,.4)
cy(hub,oak,0,-.251,0,2.67,.43,2.58,64)
cy(hub,0xffd195,0,-.056,0,2.67,.12,2.67,64)
ring(hub,light,0,-.04,0,2.614,.077)
cy(hub,0xff8141,0,.025,0,2.01,.036,2,64);ring(hub,0xffcf7b,0,.049,0,1.91,.017)
shadow(hub,0,.056,0,3.73,3.36)
cy(hub,wood,0,.354,0,.45,.61,.61)
cy(hub,light,0,.72,0,1.12,.14,1.11,48);cy(hub,0xffe7b4,0,.807,0,1.123,.052,1.124,48)
plant(hub,0,.835,0,.52,cream)
for(const agent of studio.agents){
 const seat=group(hub,0,0,0,agent.seat)
 stool(seat,0,1.531,agent.color,.4,.29)
 box(seat,white,0,.847,.833,.32,.03,.226,.01)
 box(seat,agent.color,0,.868,.907,.22,.014,.035,0)
}
const whiteboard=group(hub,index.board.x,0,index.board.z)
for(let x of [-.89,.89])rod(whiteboard,wood,V(x,0,.12),V(x,2,-.06),.055)
box(whiteboard,oak,0,1.428,0,2.133,1.196,.108,.077)
panel(whiteboard,0,1.43,.058,2,1.09,art[0])
plant(hub,1.51,.02,-1.68,.72,white);plant(hub,-1.51,.02,-1.68,.73,red)
batch(hub)
const hubView={g:hub,model:index.hub,spec:null,fabric:null,tag:null}
roomViews.set(hubId,hubView)
rooms.push(hubView)
attachRoomLight(hubView)
attachRoomTag(hubView)
for(const model of studio.rooms)if(extraRoomIds.has(model.id))mountRoom(model)
let bridgeLayer=group(scene),meeting=false,edit=false,selected=null,selectedObject=null,clock=0,arrivalKind=null,lastDispatchAgentId=null
const eyeMat=new T.MeshBasicMaterial({color:0xd1ffff})
function buildBot(agent,i){
 const {id,color:c}=agent,station=index.stations.get(agent.stationId)
 const g=group(scene),torso=group(g),head=group(torso,0,1.075,0)
 const arms=[],legs=[],eyes=[]
 g.userData.bot=id
 // Satin ceramic shells, inset glass, antenna and mechanics.
 const shell=ceramic(c)
 box(head,shell,0,0,0,.924,.745,.729,.209)
 box(head,0x2b343b,0,-.009,.311,.809,.57,.166,.153)
 box(head,visor,0,-.006,.363,.743,.506,.106,.115)
 box(head,0x4b6676,-.136,.187,.415,.261,.012,.006,.003)
 box(head,0x688395,.033,.187,.415,.035,.012,.006,.003)
 for(let j of [-1,1]){
  let eye=ball(head,eyeMat,.168*j,.014,.427,.047,.105,.024);eyes.push(eye)
  ball(head,0xffab7f,.253,-.085,.424,.056,.023,.019)
  cy(head,c,j*.466,-.02,0,.14,.075).rotation.z=pi/2
  cy(head,white,j*.504,-.02,0,.084,.024).rotation.z=pi/2
  let a=group(torso,.304*j,.566,0);arms.push(a)
  ball(a,white,.02*j,-.083,0,.107,.183,.108)
  ball(a,shell,j*.036,-.233,.04,.097,.094,.091)
  let f=group(g,.135*j,.31,0);legs.push(f)
  cy(f,0x474754,0,-.098,0,.076,.17)
  box(f,shell,0,-.21,.038,.213,.173,.296,.078)
  box(f,white,0,-.286,.038,.21,.042,.294,.018)
 }
 for(let k=-3;k<=3;k++)ball(head,eyeMat,k*.018,-.077+k*k*.003,.425,.014)
 for(let n of (id==='agent-yaya'?[-1,1]:[0])){
  rod(head,dark,V(.139*n,.33,0),V(.248*n,.512,0),.018)
  ball(head,id==='agent-whale'?gold:c,.248*n,.524,0,.064)
 }
 if(id==='agent-grape'||id==='agent-whale'){
  ring(head,dark,0,.006,0,.476,.038).rotation.x=0
  for(let j of [-1,1]){cy(head,black,j*.508,-.01,0,.203,.11).rotation.z=pi/2
  cy(head,c,j*.566,-.01,0,.163,.038).rotation.z=pi/2}
 }
 if(id==='agent-spark'){for(let j of [-1,1]){let ear=ball(head,c,.266*j,.413,0,.103,.216,.093);ear.rotation.z=-j*.26}}
 box(torso,cream,0,.487,0,.541,.47,.423,.121)
 cy(torso,c,0,.698,0,.206,.058);box(torso,c,0,.491,.216,.25,.115,.052,.023)
 ball(torso,white,0,.496,.244,.034)
 const shade=shadow(g,0,.018,.04,1.12,.78,.7)
 g.traverse(o=>{if(o.isMesh)o.castShadow=false})
 const initPose=agentDirector.getAgent(id)
 if(initPose){g.position.set(initPose.x,0,initPose.z);g.rotation.y=initPose.yaw}
 const robot={agent,station,i,g,head,torso,arms,legs,eyes,shade}
 botViews.set(id,robot)
 bots.push(robot)
}
studio.agents.forEach(buildBot)
function syncDirector(){
 try{
  if(validateWorldLayout(studio).valid)agentDirector.syncWorld(studio)
 }catch{}
}
const isAgentsBusy=()=>agentDirector.isMeeting()||!agentDirector.isSettled()
function rebuild(){
 render.shadowMap.needsUpdate=true;
 bridgeLayer.traverse(o=>{if(o.isMesh&&(o.material===standard||o.material===bulbs))o.geometry.dispose()})
 scene.remove(bridgeLayer);bridgeLayer=group(scene)
 for(const bridge of studio.bridges){
  const {fromId}=bridge
  const roomModel=index.rooms.get(fromId)
  const plan=bridgeRenderPlan(roomModel,index.hub)
  const {len,angle,mid,plankCount}=plan
  const p=group(bridgeLayer,mid.x,0,mid.z,angle)
  for(let k=0;k<plankCount;k++){
   let z=(len+.16)*((k+.5)/plankCount-.5)
   box(p,k%2?light:0xffcf8d,0,-.074,z,1.075,.129,(len+.16)/plankCount-.01,.016)
  }
  for(let v of [-1,1]){
   box(p,wood,v*.413,-.197,0,.127,.15,len)
   for(let k=0;k<3;k++){
    let z=(len-.31)*(k/2-.5)
    box(p,wood,.493*v,.063,z,.092,.39,.095,.015)
    ball(p,bulbs,.493*v,.27,z,.065)
   }
   box(p,light,v*.493,.211,0,.075,.075,Math.max(.2,len-.12))
  }
 }
 batch(bridgeLayer)
 syncDirector()
}

function animateBots(t,dt){
 const arrivals=agentDirector.step(dt)
 if(selected&&arrivals.includes(selected))refreshOpenInspector()
 updateSparkIndicators(t)
 updateMemoryIndicators(t)
 const sparkState=sparkView.enabled?sparkView.getState():null
 const sparkComputing=Boolean(sparkState?.online&&sparkState?.snapshot?.status==='running')
 const snapshots=agentDirector.listAgents()
 const byId=new Map(snapshots.map(s=>[s.agentId,s]))
 for(let b of bots){
  const {i,g,head,arms,legs,torso,eyes}=b
  const snap=byId.get(b.agent.id)
  if(!snap)continue
  const walk=snap.state===AGENT_STATES.WALKING
  const seated=snap.state===AGENT_STATES.MEETING
  const inspecting=snap.state===AGENT_STATES.INSPECTING
  const sparkIdle=sparkView.enabled&&b.agent.id==='agent-spark'&&!walk&&!seated&&!inspecting&&!sparkComputing
  const wave=sparkIdle?0:sin(t*2.45+i*2.1),stride=sin(t*12+i),inspectPhase=sin(t*1.85+i*1.7)
  // Move the camera target by the same delta, preserving manual pan and panel offsets.
  if(selected===b.agent.id){
   goal.x+=snap.x-g.position.x
   goal.z+=snap.z-g.position.z
  }
  g.position.set(snap.x,0,snap.z)
  let yaw=snap.yaw+(walk?0:inspecting?.05*inspectPhase:.11*wave)
  if(selected===b.agent.id&&!walk)yaw=angle
  g.rotation.y+=Math.atan2(sin(yaw-g.rotation.y),cos(yaw-g.rotation.y))*Math.min(1,dt*12)
  torso.position.y=seated?.184:walk?.068*Math.abs(stride):inspecting?.028+.018*Math.abs(inspectPhase):.016*wave
  torso.rotation.x=inspecting?.14+.045*sin(t*2.1+i):walk?.06:0
  head.rotation.z=walk?stride*.072:inspecting?.085*sin(t*1.4+i):wave*.056
  head.rotation.y=inspecting?.42*inspectPhase:sparkIdle?0:.19*sin(t*1.25+i*2.9)
  head.rotation.x=inspecting?-.09+.14*sin(t*3.1+i):sparkIdle?0:.071*sin(t*1.64+i*.73)
  for(let j=0;j<2;j++){
   eyes[j].scale.y=(t+i*.73)%3.745<.108?.011:.105
   let sign=j?1:-1,hand=selected===b.agent.id&&j===0
   if(hand){
    arms[j].rotation.z=sign*(2.46+.33*sin(8*t))
    arms[j].rotation.x=0
   }else if(walk){
    arms[j].rotation.z=sign*(.21+.16*wave)
    arms[j].rotation.x=.67*sign*stride
   }else if(seated){
    arms[j].rotation.z=sign*(.21+.16*wave)
    arms[j].rotation.x=-1.15
   }else if(inspecting){
    arms[j].rotation.z=j===1?sign*(.48+.12*sin(t*2.6+i)):sign*(.18+.08*wave)
    arms[j].rotation.x=j===1?-.95+.18*sin(t*2.4+i):-.22-.08*cos(t*1.8+i)
   }else if(sparkIdle){
    arms[j].rotation.z=sign*.14
    arms[j].rotation.x=-.08
   }else{
    arms[j].rotation.z=sign*(.21+.16*wave)
    arms[j].rotation.x=-.35-.26*cos(t*2+i+j)
   }
   legs[j].rotation.x=walk?-.73*sign*stride:seated?-1.27:0
   legs[j].position.y=seated?.54:.31
  }
  b.shade.visible=!seated
 }
 return agentDirector.isSettled()
}
rebuild()
const icons={orbit:'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20 M2 12h20M12 2c-6 7-6 13 0 20 6-7 6-13 0-20',move:'M12 2v20M2 12h20M9 5l3-3 3 3M5 9l-3 3 3 3M9 19l3 3 3-3M19 9l3 3-3 3',sun:'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4',moon:'M20 15a9 9 0 0 1-11-11A9 9 0 1 0 20 15Z',team:'M12 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0M1 20a7 6 0 0 1 14 0M16 4a4 4 0 0 1 0 8m2 3q4 0 4 5',minus:'M5 12h14',plus:'M5 12h14M12 5v14',focus:'M3 9V4h6m6 0h6v5M3 15v5h6m6 0h6v-5',help:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M9 9a3 3 0 1 1 4 3q-1 .5-1 2m0 3v.2',bell:'M4 17q2-3 2-8a6 6 0 0 1 12 0q0 5 2 8zM10 20q2 3 4 0M12 1v2M2 9l1-4M22 9l-1-4'}
const icon=k=>'<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"><path d="'+icons[k]+'"/></svg>'
$$('[data-i]').forEach(e=>e.insertAdjacentHTML('afterbegin',icon(e.dataset.i)))
const map=$('#map'),dialog=$('dialog')
let tip=document.createElement('span');tip.id='tip';tip.hidden=true;labels.append(tip)
let W,H,scale=1,zoom=1,targetZoom=1,angle=0,aGoal=0,elev=.56,eGoal=.56,centre=V(0,1.03,0),goal=centre.clone(),hover=null,focus=null,now=0,settled=true,drag=null,notice,modeTimer
let mobile=()=>W<760&&H>W
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n))
function layout(){
 let portraitStart=mobile(),first=!W
 W=window.innerWidth;H=window.innerHeight
 render.setPixelRatio(Math.min(devicePixelRatio,1.65));render.setSize(W,H,false);scale=Math.min(W/18.5,(H-(H<550?92:171))/10.89)
 if(mobile())scale=Math.min(W/14.6,(H-208)/17.5);if(scale<6)scale=6
 if(first||mobile()!==portraitStart){
  if(!first)cancelDrag()
  readLayout();fit();if(edit){targetZoom*=.8;eGoal=.78}
 }
 updateCamera(1)
}
function updateCamera(d){
 let k=1-Math.exp(-d*11)
 angle+=(aGoal-angle)*k;elev+=(eGoal-elev)*k;zoom+=(targetZoom-zoom)*k;centre.lerp(goal,k)
 let w=W/(scale*zoom)/2,h=H/(scale*zoom)/2,off=mobile()?25/(scale*zoom):0
 Object.assign(camera,{left:-w,right:w,top:h+off,bottom:-h+off})
 camera.updateProjectionMatrix()
 camera.position.copy(centre).add(V(sin(angle)*cos(elev),sin(elev),cos(angle)*cos(elev)).multiplyScalar(40))
 camera.lookAt(centre);camera.updateMatrixWorld()
 $('#pct').textContent=Math.round(100*zoom)+'%'
}
function projected(p){p.project(camera);return [(p.x+1)*W/2,(1-p.y)*H/2]}
function rectsOverlap(a,b){
 return Math.abs(a.x-b.x)<(a.w+b.w)/2+4&&Math.abs(a.y-b.y)<(a.h+b.h)/2+4
}
function projectStationAnchor(agentId,height=2.08){
 const bot=botViews.get(agentId)
 const anchor=bot?.station??null
 const room=anchor?roomViews.get(anchor.roomId):null
 if(!room||!anchor)return null
 const wx=room.g.position.x+anchor.x*cos(room.model.yaw)+anchor.z*sin(room.model.yaw)
 const wz=room.g.position.z-anchor.x*sin(room.model.yaw)+anchor.z*cos(room.model.yaw)
 return projected(V(wx,height,wz))
}
function resolveBadgeRect(x,y,w,h,used,topMin,bottomMax){
 const clampX=cx=>clamp(cx,w/2+8,W-w/2-8)
 const clampY=cy=>clamp(cy,topMin+h,bottomMax)
 const candidates=[
  [0,0],[0,-(h+6)],[-w*.62,-(h+6)],[w*.62,-(h+6)],
  [0,h+6],[-w*.68,0],[w*.68,0],
  [0,-2*(h+6)],[-w*.62,h+6],[w*.62,h+6]
 ]
 for(const [dx,dy] of candidates){
  const rect={x:clampX(x+dx),y:clampY(y+dy)-h/2,w,h}
  if(used.every(u=>!rectsOverlap(rect,u))){
   return {x:rect.x,y:rect.y+h/2,rect}
  }
 }
 const fallback={x:clampX(x),y:clampY(y)-h/2,w,h}
 return {x:fallback.x,y:fallback.y+h/2,rect:fallback}
}
function placeTags(){
 let used=[]
 const isMob=mobile(),compact=W<760
 const topMin=isMob?115:80,bottomMax=H-82
 for(let r of rooms){
  let [x,y]=projected(r.g.position.clone());const labelSpec=r.spec?.label
  if(r.model.id!==hubId&&cos(angle)*r.g.position.z+sin(angle)*r.g.position.x<-.25){
   y-=scale*zoom*((labelSpec?.backOffset??2.865)*cos(elev)+2.04*sin(elev))+(isMob?17:24)
  }else y+=scale*zoom*(r.model.id===hubId?2.7:(labelSpec?.frontOffset??2.28))*sin(elev)+11
  const rw=isMob?64:84,rh=isMob?26:30
  const rect={x,y:y+rh/2,w:rw,h:rh}
  let visible=zoom<1.68&&!selected&&!selectedObject&&!focus&&x>28&&x<W-28&&y>topMin&&y<H-73&&used.every(u=>!rectsOverlap(rect,u))
  if(visible)used.push(rect)
  r.tag.hidden=!visible;r.tag.style.transform='translate3d('+Math.round(x)+'px,'+Math.round(y)+'px,0) translate(-50%,0)'
 }
 tip.hidden=!hover||!!drag||edit||!$('#inspector').hidden
 if(!tip.hidden){
  const {agent,g}=botViews.get(hover)
  const [x,y]=projected(g.position.clone().add(V(0,1.9,0)))
  tip.style.left=x+'px';tip.style.top=y+'px';tip.textContent=agent.name+' · '+agent.role
 }
 const badgeBaseVisible=!edit&&zoom<1.68&&!selected&&!selectedObject&&!focus
 if(sparkView.enabled){
  const pt=projectStationAnchor('agent-spark',2.08)
  if(pt&&badgeBaseVisible&&pt[0]>44&&pt[0]<W-44&&pt[1]>topMin&&pt[1]<bottomMax){
   const placed=resolveBadgeRect(pt[0],pt[1],compact?76:96,compact?22:24,used,topMin,bottomMax)
   used.push(placed.rect)
   sparkView.updateBadgePosition({x:placed.x,y:placed.y,visible:true})
  }else{
   sparkView.updateBadgePosition({x:0,y:0,visible:false})
  }
 }
 if(memoryView.enabled){
  for(const agentId of [YAYA_AGENT_ID,PUDDING_AGENT_ID]){
   const pt=projectStationAnchor(agentId,2.08)
   if(pt&&badgeBaseVisible&&pt[0]>32&&pt[0]<W-32&&pt[1]>topMin&&pt[1]<bottomMax){
    const badgeEl=memoryView.getBadge(agentId)
    const fallbackW=Math.max(compact?60:74,(badgeEl?.textContent?.length??4)*(compact?9:11)+26)
    const estW=(badgeEl?.offsetWidth>0)?badgeEl.offsetWidth:fallbackW
    const placed=resolveBadgeRect(pt[0],pt[1],estW,compact?22:24,used,topMin,bottomMax)
    used.push(placed.rect)
    memoryView.updateBadgePosition(agentId,{x:placed.x,y:placed.y,visible:true,compact})
   }else{
    memoryView.updateBadgePosition(agentId,{x:0,y:0,visible:false,compact})
   }
  }
 }
}
function banner(text='',timeout=0){clearTimeout(notice);$('#banner').textContent=text;$('#banner').hidden=!text;if(timeout)notice=setTimeout(()=>banner(),timeout)}
function closePanel(){sparkView.unmount();memoryView.unmount();$('#inspector').classList.remove('spark-open','memory-open');dialog.close();$('#inspector').hidden=true;selected=null;selectedObject=null;focus=null}
function fit(reset=true){
 closePanel()
 if(reset){aGoal=Math.round(aGoal/tau)*tau;eGoal=mobile()?.81:.56}
 const xs=rooms.map(r=>r.g.position.x),zs=rooms.map(r=>r.g.position.z)
 const w=Math.max(...xs)-Math.min(...xs)+7.54,d=Math.max(...zs)-Math.min(...zs)+5.12
 goal.set((Math.max(...xs)+Math.min(...xs))/2,1.04,(Math.max(...zs)+Math.min(...zs))/2-.12)
 targetZoom=Math.min(1,(mobile()?14.6:18.5)/w,(mobile()?20.4:14.1)/d)
 if(!reset)targetZoom*=Math.min(1,10/((Math.abs(cos(aGoal))*d+Math.abs(sin(aGoal))*w)*sin(eGoal)+3*cos(eGoal)))
}
const currentMode=()=>mobile()?'portrait':'desktop'
function sameRoomLayout(a,b){
 if(a.length!==b.length)return false
 const map=new Map(a.map(r=>[r.id,r]))
 return b.every(r=>{
  const prev=map.get(r.id)
  return !!prev&&prev.x===r.x&&prev.z===r.z
 })
}
function updateBuildControls(){
 const state=buildSession.getState()
 const undoBtn=$('#undoBuild'),redoBtn=$('#redoBuild')
 if(undoBtn)undoBtn.disabled=!state.canUndo
 if(redoBtn)redoBtn.disabled=!state.canRedo
}
function syncWorldViews(nextWorld){
 const nextIndex=indexWorld(nextWorld)
 const prevRoomIds=new Set(roomViews.keys())
 const nextRoomIds=new Set(nextIndex.rooms.keys())
 studio=nextWorld
 index=nextIndex
 for(const id of prevRoomIds){
  if(id===hubId)continue
  if(!nextRoomIds.has(id))unmountRoom(id)
 }
 for(const model of studio.rooms){
  if(model.id===hubId)continue
  const existing=roomViews.get(model.id)
  if(!existing){
   mountRoom(model)
  }else{
   existing.model=model
   existing.g.position.set(model.x,0,model.z)
   existing.g.rotation.y=model.yaw
   if(existing.tag){
    existing.tag.textContent=roomName(model)
    existing.tag.style.setProperty('--color',hex(roomAccent(model)))
   }
   rebuildRoomObjects(model.id)
  }
 }
 const hv=roomViews.get(hubId)
 if(hv)hv.model=index.hub
 if(selectedObject&&!objectViews.has(selectedObject))closePanel()
 if(focus&&!roomViews.has(focus))closePanel()
 rebuild()
 settled=agentDirector.isSettled()
 applyLighting()
 updateBuildControls()
}
function restoreModeBanner(){
 collisionBannerActive=false
 const state=modeStates[activeMode]
 if(state?.statusMessage)banner(state.statusMessage)
 else if(customStatusMessage&&!previewMode)banner(customStatusMessage)
 else if(edit)banner(EDIT_NOTICE)
 else banner('')
}
function updateDragCollisionBanner(blocked){
 const state=modeStates[activeMode]
 if(state?.statusMessage||(!previewMode&&customStatusMessage)){
  collisionBannerActive=false
  return
 }
 if(blocked){
  if(!collisionBannerActive){
   collisionBannerActive=true
   banner(COLLISION_NOTICE)
  }
 }else if(collisionBannerActive){
  restoreModeBanner()
 }
}
function defaultSnapshot(mode){
 const next=createWorld()
 applyLayout(indexWorld(next),mode==='portrait')
 return captureLayout(next)
}
function capturePreviewCoords(){
 const coords=new Map()
 for(const id of index.bridges.keys()){
  const model=index.rooms.get(id)
  if(model)coords.set(id,{x:model.x,z:model.z})
 }
 return coords
}
function applySnapshotToScene(snapshot,extraCoords=null){
 const candidate=structuredClone(studio)
 const candIndex=indexWorld(candidate)
 const coords=new Map()
 if(Array.isArray(snapshot?.rooms)){
  for(const r of snapshot.rooms){
   if(candIndex.bridges.has(r.id)&&Number.isFinite(r.x)&&Number.isFinite(r.z)){
    coords.set(r.id,{x:r.x,z:r.z})
   }
  }
 }
 if(extraCoords){
  for(const [id,pt] of extraCoords){
   if(candIndex.bridges.has(id)&&Number.isFinite(pt?.x)&&Number.isFinite(pt?.z)){
    coords.set(id,{x:pt.x,z:pt.z})
   }
  }
 }
 const placedIds=new Set([hubId])
 for(const room of candidate.rooms){
  const target=coords.get(room.id)
  if(!target)continue
  room.x=target.x
  room.z=target.z
  placedIds.add(room.id)
 }
 let resolved=relocateUnplacedCustomRooms(candidate,placedIds)
 if(!resolved){
  const fallbackIds=new Set([hubId,...['room-research','room-design','room-dev','room-lab'].filter(id=>candIndex.rooms.has(id))])
  resolved=relocateUnplacedCustomRooms(candidate,fallbackIds)
 }
 if(!resolved||!validateWorldLayout(resolved).valid)return false
 studio=resolved
 index=indexWorld(studio)
 for(const model of studio.rooms){
  const view=roomViews.get(model.id)
  if(!view)continue
  view.model=model
  if(model.id!==hubId)view.g.position.set(model.x,0,model.z)
 }
 rebuild()
 buildSession.syncWorld(studio)
 const state=modeStates[activeMode]
 if(state&&!previewMode)state.snapshot=captureLayout(studio)
 return true
}
function readLayout(){
 const mode=currentMode()
 activeMode=mode
 let state=modeStates[mode]
 if(!state){
  if(previewMode){
   state=modeStates[mode]={
    snapshot:defaultSnapshot(mode),
    previewCoords:null,
    canSave:false,
    dirty:false,
    statusMessage:PREVIEW_NOTICE
   }
  }else{
   const loaded=layoutStore.load(mode,studio)
   if(loaded.protected&&hasCustomRooms(studio)){
    state=modeStates[mode]={
     snapshot:captureLayout(studio),
     canSave:false,
     dirty:false,
     statusMessage:loaded.message
    }
   }else{
    state=modeStates[mode]={
     snapshot:loaded.snapshot,
     canSave:loaded.canSave,
     dirty:loaded.needsSave,
     statusMessage:loaded.message
    }
   }
  }
 }
 applySnapshotToScene(state.snapshot,previewMode?(state.previewCoords??previewInitialCoords):null)
 restoreModeBanner()
}
function persistBuildChange({roomsChanged=false}={}){
 if(previewMode){
  const state=modeStates[activeMode]
  if(state)state.previewCoords=capturePreviewCoords()
  banner(PREVIEW_NOTICE)
  return false
 }
 let customOk=true
 if(!customCanSave){
  banner(customStatusMessage||CUSTOM_PROTECTED_NOTICE)
  customOk=false
 }else{
  let res
  try{
   res=customWorldStore.save(studio)
  }catch{
   res={ok:false,saved:false,protected:false,reason:'write-failed',message:'自定义世界尚未保存，请检查浏览器存储后重试'}
  }
  if(res.ok){
   customStatusMessage=''
  }else{
   if(res.protected)customCanSave=false
   customStatusMessage=res.message||'自定义世界尚未保存，请检查浏览器存储后重试'
   banner(customStatusMessage)
   customOk=false
  }
 }
 if(roomsChanged){
  const state=modeStates[activeMode]
  if(state){
   state.snapshot=captureLayout(studio)
   if(state.canSave)persist({force:true})
   else if(customOk&&state.statusMessage)banner(state.statusMessage)
  }
 }
 return customOk
}
function persist({force=false}={}){
 const state=modeStates[activeMode]
 if(previewMode){
  if(state)state.previewCoords=capturePreviewCoords()
  banner(PREVIEW_NOTICE)
  return false
 }
 if(!state)return false
 state.snapshot=captureLayout(studio)
 if(!state.canSave){
  banner(state.statusMessage||'布局存档异常，本次无法保存')
  return false
 }
 if(!force&&!state.dirty)return true
 const hadNotice=!!state.statusMessage
 let result
 try{
  result=layoutStore.save(activeMode,studio)
 }catch{
  result={ok:false,saved:false,protected:false,reason:'write-failed',message:'布局尚未保存，请检查浏览器存储后重试'}
 }
 if(result.ok){
  state.dirty=false
  state.statusMessage=''
  if(hadNotice)banner('布局已保存',2200)
  return true
 }
 if(result.protected){
  state.canSave=false
  state.dirty=false
  state.statusMessage=result.message||'布局存档异常，本次无法保存'
  banner(state.statusMessage)
  return false
 }
 state.dirty=true
 state.statusMessage=result.message||'布局尚未保存，请检查浏览器存储后重试'
 banner(state.statusMessage)
 return false
}
function setMode(v){
 if(v&&isAgentsBusy()){banner(BUILD_BUSY_NOTICE,2600);return}
 cancelDrag()
 edit=v;document.body.classList.toggle('edit',v)
 if(!v)map.style.cursor=''
 $('[data-action=look]').classList.toggle('sel',!v);$('[data-action=edit]').classList.toggle('sel',v)
 $('#gather').hidden=v;$('#done').hidden=$('#backLayout').hidden=$('#buildBar').hidden=!v
 $('#hint').textContent=v?'拖动房间 · 滚轮缩放':'拖动旋转 · 滚轮缩放'
 updateBuildControls()
 const state=modeStates[activeMode]
 collisionBannerActive=false
 if(v){
  banner(state?.statusMessage||(!previewMode?customStatusMessage:'')||EDIT_NOTICE)
  fit();targetZoom*=.8;eGoal=.74
 }else{
  if(state&&!state.canSave)banner(state.statusMessage||'布局存档异常，本次无法保存')
  else if(state?.dirty)persist()
  else banner(state?.statusMessage||(!previewMode?customStatusMessage:''))
  fit()
 }
}
function gather(){
 if(edit)return;closePanel();fit()
 if(agentDirector.isMeeting()){
  agentDirector.dismissMeeting()
  arrivalKind='dismiss'
 }else{
  agentDirector.gatherMeeting()
  arrivalKind='meeting'
 }
 meeting=agentDirector.isMeeting()
 settled=agentDirector.isSettled()
 lastDispatchAgentId=null
 $('#gather').innerHTML=icon(meeting?'team':'bell')+(meeting?'返回工位':'召集开会')
 banner(meeting?'正在前往会议室…':'正在返回各自的工位…')
}
function changeLight(){
 night=!night;document.body.classList.toggle('night',night)
 $('#day').innerHTML=icon(night?'moon':'sun');$('#day').ariaLabel=night?'切换到白天':'切换到夜晚'
 applyLighting()
 if(dialog.open&&!$('#object-experiment').hidden)experimentView.redraw(night)
}
function applyLighting(){
 const state=studioLight(night)
 hemi.color.set(state.sky);hemi.groundColor.set(state.ground);hemi.intensity=state.ambient
 sun.color.set(state.sunColor);sun.intensity=state.sun;fill.intensity=state.fill
 for(let l of glows){l.visible=night;l.intensity=state.lamp}
 screens.forEach(m=>m.color.set(state.screen))
 for(const pane of windows)pane.map=windowSkies[state.window]
 for(const halo of halos)halo.visible=night
 bulbs.color.set(night?0xffe595:0xffce66)
}
applyLighting()
const smallBot=agent=>'<i class="mini" style="--m:'+hex(agent.color)+'"></i>'
const htmlText=text=>String(text??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
function buttonList(roomId){
 return bots.filter(b=>!roomId||b.station.roomId===roomId).map(({agent})=>
  '<button class="person" data-action="bot:'+agent.id+'">'+smallBot(agent)+htmlText(agent.name)+'<small>'+htmlText(agent.role)+'</small></button>'
 ).join('')
}
const CATEGORY_LABEL={furniture:'家具',device:'设备',decor:'装饰'}
const MOUNT_LABEL={floor:'地面',wall:'墙面'}
function objectButtonList(roomId){
 const items=index.roomObjects.get(roomId)
 if(!items?.length)return ''
 return '<div style="margin-top:12px"><small>房间物件</small>'+items.map(item=>{
  const spec=objectViews.get(item.id)?.spec??item
  const catLabel=CATEGORY_LABEL[spec.category]??''
  return '<button class="person" data-action="object:'+item.id+'">'+htmlText(spec.label)+'<small>'+htmlText(catLabel)+'</small></button>'
 }).join('')+'</div>'
}
function objectBindingSummary(objectId,binding){
 if(!binding)return null
 const appSpec=getBindingApp(binding.app)
 if(!appSpec)return null
 let detail=''
 if(appSpec.app==='inbox'){
  try{
   const count=createInbox(getAppStorage()).list('pending').length
   detail='待处理想法 '+count+' 条'
  }catch{
   detail='无法读取收件箱状态'
  }
 }else if(appSpec.app==='notes'){
  const summary=objectNotesStore.summary(objectId)
  detail=summary.protected?'便签存储处于保护状态':'已保存便签 '+summary.count+' 条'
 }else if(appSpec.app==='experiment'){
  const loaded=experimentStore.get(objectId)
  if(loaded.protected)detail='实验记录处于保护状态'
  else if(!loaded.entry)detail='尚未运行实验'
  else detail='已运行 '+loaded.entry.runs+' 次 · 成功率 '+(Math.round(loaded.entry.lastSummary.successRate*1000)/10)+'% · '+loaded.entry.lastSummary.strategyLabel
 }
 return {appSpec,detail}
}
function renderObjectInspector(objectId){
 sparkView.unmount();memoryView.unmount();$('#inspector').classList.remove('spark-open','memory-open')
 const view=objectViews.get(objectId)
 if(!view)return null
 const {spec,item,roomId}=view
 const model=index.rooms.get(roomId)
 if(!model)return null
 const catLabel=CATEGORY_LABEL[spec.category]??spec.category
 const desc=spec.description||'可复用的模块化'+catLabel+'，支持随房间一起自由布置。'
 const bindingInfo=objectBindingSummary(objectId,resolveObjectBinding(item))
 const bindingCard=bindingInfo
  ?'<div class="state binding-card"><strong>'+htmlText(bindingInfo.appSpec.label)+'</strong><small>'+htmlText(bindingInfo.detail)+'</small></div>'
  :''
 const openAppBtn=bindingInfo
  ?'<button class="cta" data-action="open-app:'+htmlText(objectId)+'">'+htmlText(bindingInfo.appSpec.cta)+'</button>'
  :''
 const visitBtn=isCatalogAsset(spec.kind)
  ?'<button class="cta'+(openAppBtn?' ghost':'')+'" data-action="visit-object:'+htmlText(objectId)+'">派成员来查看</button>'
  :''
 const removeBtn=isCatalogAsset(spec.kind)?'<button class="cta danger" data-action="remove-object:'+htmlText(objectId)+'">移除物件</button>':''
 const roomBtnCls=openAppBtn||visitBtn?' ghost':''
 $('#details').innerHTML='<h2>'+htmlText(spec.label)+'</h2><small>'+htmlText(catLabel)+' · '+htmlText(roomName(model))+'</small><p>'+htmlText(desc)+'</p>'+bindingCard+'<div class="inspector-actions">'+openAppBtn+visitBtn+'<button class="cta'+roomBtnCls+'" data-action="room:'+roomId+'">查看房间</button>'+removeBtn+'</div>'
 return {view,model}
}
function inspectObject(objectId){
 if(edit)return
 const view=objectViews.get(objectId)
 if(!view)return
 closePanel()
 const {spec,roomId,g}=view
 const model=index.rooms.get(roomId)
 if(!model)return
 selected=null;selectedObject=objectId;focus=roomId
 renderObjectInspector(objectId)
 $('#inspector').hidden=false
 g.updateWorldMatrix(true,false)
 const pos=g.getWorldPosition(V())
 aGoal=Math.round(aGoal/tau)*tau+model.yaw*.67;eGoal=.46
 targetZoom=Math.min(4.5,(W-(mobile()?32:345))/(scale*4.8),(H-(mobile()?375:160))/(scale*3.2))
 targetZoom=Math.max(1.2,targetZoom)
 goal.copy(pos);goal.y=Math.max(.55,pos.y+(spec.mount==='wall'?0:.45))
 let offset=mobile()?0:152/(scale*targetZoom)
 goal.x+=offset*cos(aGoal);goal.z-=offset*sin(aGoal)
 if(mobile())goal.y-=Math.min(2.45,103/(scale*targetZoom))
}
function botCurrentRoomId(botId){
 const view=botViews.get(botId)
 if(!view)return null
 const snap=agentDirector.getAgent(botId)
 if(snap&&index.rooms.has(snap.currentRoomId))return snap.currentRoomId
 return agentDirector.isMeeting()?hubId:view.station.roomId
}
function renderBotInspector(id){
 const view=botViews.get(id)
 if(!view)return null
 const agent=view.agent
 const snap=agentDirector.getAgent(id)
 const roomId=botCurrentRoomId(id)
 const model=index.rooms.get(roomId)
 const isMeetingNow=agentDirector.isMeeting()
 const isSparkRuntime=sparkView.enabled&&id==='agent-spark'
 const isMemoryRuntime=memoryView.enabled&&(id===YAYA_AGENT_ID||id===PUDDING_AGENT_ID)
 const homeRoomModel=index.rooms.get(view.station.roomId)
 const stateText=(isSparkRuntime||isMemoryRuntime)&&snap?.destination?.kind==='home'&&!snap.moving
  ?'在'+roomName(homeRoomModel)+'工位'
  :(snap?.statusText??agent.task)
 const awayFromHome=!!snap&&(snap.destination?.kind!=='home'||snap.currentRoomId!==view.station.roomId||snap.state===AGENT_STATES.INSPECTING||snap.moving)
 const recallBtn=awayFromHome&&!isMeetingNow
  ?'<button class="cta ghost" data-action="recall-bot:'+htmlText(id)+'">回到工位</button>'
  :''
 const targetRooms=studio.rooms.filter(r=>r.id!==hubId&&r.id!==snap?.currentRoomId)
 const dispatchSection=targetRooms.length
  ?'<div class="dispatch-section"><small>派去查看</small><div class="dispatch-row">'+targetRooms.map(r=>
   '<button type="button" data-action="send-bot:'+htmlText(id)+':'+htmlText(r.id)+'"'+(isMeetingNow?' disabled title="会议进行中"':'')+'>'+htmlText(roomName(r))+'</button>'
  ).join('')+'</div></div>'
  :''
 const details=$('#details')
 if(isSparkRuntime){
  memoryView.unmount()
  $('#inspector').classList.remove('memory-open')
  const existingPanel=details.querySelector('#spark-task-panel')
  const stateLabel='<div class="state spatial-state"><strong>位置状态</strong><span>'+htmlText(stateText)+'</span></div>'
  const headerHtml='<h2>'+smallBot(agent)+' '+htmlText(agent.name)+'</h2><small class="bot-meta">'+htmlText(agent.role)+' · '+htmlText(roomName(model))+'</small><p>'+htmlText(agent.desc)+'</p>'+stateLabel
  const footerHtml='<div class="inspector-actions"><button class="cta" data-action="room:'+view.station.roomId+'">查看工位</button>'+recallBtn+'</div>'+dispatchSection
  if(existingPanel&&existingPanel.dataset.agentId===id){
   const stateEl=details.querySelector('.spatial-state span')
   if(stateEl)stateEl.textContent=stateText
   const roleMeta=details.querySelector('.bot-meta')
   if(roleMeta)roleMeta.textContent=agent.role+' · '+roomName(model)
   const actionsEl=details.querySelector('.inspector-actions')
   const recallEl=details.querySelector('[data-action="recall-bot:'+id+'"]')
   if(actionsEl&&Boolean(recallEl)!==Boolean(recallBtn)){
    if(recallEl)recallEl.remove()
    if(recallBtn)actionsEl.insertAdjacentHTML('beforeend',recallBtn)
   }
   const dispatchEl=details.querySelector('.dispatch-section')
   if(dispatchEl)dispatchEl.outerHTML=dispatchSection
   else if(dispatchSection&&actionsEl)actionsEl.insertAdjacentHTML('afterend',dispatchSection)
   sparkView.mount(existingPanel)
  }else{
   details.innerHTML=headerHtml+'<div id="spark-task-panel" data-agent-id="agent-spark" data-station-id="'+htmlText(view.station.id)+'"></div>'+footerHtml
   sparkView.mount(details.querySelector('#spark-task-panel'))
  }
  $('#inspector').classList.add('spark-open')
 }else if(isMemoryRuntime){
  sparkView.unmount()
  $('#inspector').classList.remove('spark-open')
  const existingPanel=details.querySelector('#memory-task-panel')
  const stateLabel='<div class="state spatial-state"><strong>位置状态</strong><span>'+htmlText(stateText)+'</span></div>'
  const headerHtml='<h2>'+smallBot(agent)+' '+htmlText(agent.name)+'</h2><small class="bot-meta">'+htmlText(agent.role)+' · '+htmlText(roomName(model))+'</small><p>'+htmlText(agent.desc)+'</p>'+stateLabel
  const footerHtml='<div class="inspector-actions"><button class="cta" data-action="room:'+view.station.roomId+'">查看工位</button>'+recallBtn+'</div>'+dispatchSection
  if(existingPanel&&existingPanel.dataset.agentId===id){
   const stateEl=details.querySelector('.spatial-state span')
   if(stateEl)stateEl.textContent=stateText
   const roleMeta=details.querySelector('.bot-meta')
   if(roleMeta)roleMeta.textContent=agent.role+' · '+roomName(model)
   const actionsEl=details.querySelector('.inspector-actions')
   const recallEl=details.querySelector('[data-action="recall-bot:'+id+'"]')
   if(actionsEl&&Boolean(recallEl)!==Boolean(recallBtn)){
    if(recallEl)recallEl.remove()
    if(recallBtn)actionsEl.insertAdjacentHTML('beforeend',recallBtn)
   }
   const dispatchEl=details.querySelector('.dispatch-section')
   if(dispatchEl)dispatchEl.outerHTML=dispatchSection
   else if(dispatchSection&&actionsEl)actionsEl.insertAdjacentHTML('afterend',dispatchSection)
   memoryView.mount(existingPanel,id)
  }else{
   details.innerHTML=headerHtml+'<div id="memory-task-panel" data-agent-id="'+htmlText(id)+'" data-station-id="'+htmlText(view.station.id)+'"></div>'+footerHtml
   memoryView.mount(details.querySelector('#memory-task-panel'),id)
  }
  $('#inspector').classList.add('memory-open')
 }else{
  sparkView.unmount()
  memoryView.unmount()
  $('#inspector').classList.remove('spark-open','memory-open')
  details.innerHTML='<h2>'+smallBot(agent)+' '+htmlText(agent.name)+'</h2><small>'+htmlText(agent.role)+' · '+htmlText(roomName(model))+'</small><p>'+htmlText(agent.desc)+'</p><div class="state">'+htmlText(stateText)+'</div><div class="inspector-actions"><button class="cta" data-action="room:'+view.station.roomId+'">查看工位</button>'+recallBtn+'</div>'+dispatchSection
 }
 return {view,model,roomId}
}
function renderRoomInspector(id){
 sparkView.unmount();memoryView.unmount();$('#inspector').classList.remove('spark-open','memory-open')
 const view=roomViews.get(id)
 if(!view)return null
 const model=index.rooms.get(id)
 if(!model)return null
 let html
 if(id===hubId){
  html='<h2>'+htmlText(roomName(model))+'</h2><p>六人共享的圆桌。开会时，成员会从四座岛沿木桥来到自己的座位。</p><button data-action="gather" class="cta">'+(agentDirector.isMeeting()?'返回工位':'召集开会')+'</button>'
 }else{
  const list=buttonList(id)
  const objList=objectButtonList(id)
  const empty=model.theme==='workshop'
   ?'<p>自定义工坊 · 暂无常驻成员</p>'
   :'<p>当前房间暂无常驻成员</p>'
  const removeRoomBtn=!BUILT_IN_ROOM_IDS.has(id)?'<button class="cta danger" data-action="remove-room:'+htmlText(id)+'">移除工坊</button>':''
  const actionRow='<div class="inspector-actions"><button class="cta" data-action="visit-room:'+htmlText(id)+'">派成员来查看</button>'+removeRoomBtn+'</div>'
  html='<h2>'+htmlText(roomName(model))+'</h2>'+(list||empty)+objList+actionRow
 }
 $('#details').innerHTML=html
 return {view,model,roomId:id}
}
function refreshOpenInspector(){
 if($('#inspector').hidden)return
 if(selected)renderBotInspector(selected)
 else if(selectedObject)renderObjectInspector(selectedObject)
 else if(focus)renderRoomInspector(focus)
}
function dispatchMemberToRoom(agentId,roomId){
 const botView=botViews.get(agentId)
 const roomModel=index.rooms.get(roomId)
 if(!botView||!roomModel){banner('未找到指定成员或房间');return}
 const res=agentDirector.dispatchToRoom(agentId,roomId)
 if(!res.ok){banner(res.message,2600);return}
 settled=false;arrivalKind='dispatch';lastDispatchAgentId=agentId
 banner('正在派 '+botView.agent.name+' 前往「'+roomName(roomModel)+'」…')
 refreshOpenInspector()
}
function dispatchMemberToObject(agentId,objectId){
 const botView=botViews.get(agentId)
 const objView=objectViews.get(objectId)
 if(!botView||!objView){banner('未找到指定成员或物件');return}
 const roomModel=index.rooms.get(objView.roomId)
 const res=agentDirector.dispatchToObject(agentId,objectId)
 if(!res.ok){banner(res.message,2600);return}
 settled=false;arrivalKind='dispatch';lastDispatchAgentId=agentId
 banner('正在派 '+botView.agent.name+' 前往「'+roomName(roomModel)+'」的'+objView.spec.label+'…')
 refreshOpenInspector()
}
function inspect(id,isBot){
 if(edit)return
 const view=isBot?botViews.get(id):roomViews.get(id)
 if(!view)return
 closePanel()
 selected=isBot?id:null;focus=isBot?null:id
 const info=isBot?renderBotInspector(id):renderRoomInspector(id)
 if(!info)return
 const {model}=info
 const target=view.g
 $('#inspector').hidden=false
 aGoal=Math.round(aGoal/tau)*tau+(agentDirector.isMeeting()?0:model.yaw*.67);eGoal=isBot?.41:.53
 targetZoom=Math.min(4.5,(W-(mobile()?32:345))/(scale*(isBot?5.2:7.6)),(H-(mobile()?375:160))/(scale*(isBot?3.2:5.8)))
 targetZoom=Math.max(1,targetZoom)
 goal.copy(target.position);goal.y=isBot?.91:1.09
 let offset=mobile()?0:152/(scale*targetZoom)
 goal.x+=offset*cos(aGoal);goal.z-=offset*sin(aGoal)
 if(mobile())goal.y-=Math.min(2.45,103/(scale*targetZoom))
}
const refreshInbox=bindInbox($('#idea-form'),$('#idea-list'),$('#idea-message'),getAppStorage)
const notesView=bindObjectNotesView({
 title:$('#object-notes-title'),
 form:$('#object-notes-form'),
 input:$('#object-notes-input'),
 submit:$('#object-notes-submit'),
 message:$('#object-notes-message'),
 list:$('#object-notes-list')
},objectNotesStore)
const experimentView=bindExperimentView({
 title:$('#object-experiment-title'),
 canvas:$('#maze-canvas'),
 form:$('#experiment-form'),
 goalReward:$('#exp-goal-reward'),
 stepPenalty:$('#exp-step-penalty'),
 exploreRate:$('#exp-explore-rate'),
 goalRewardValue:$('#exp-goal-value'),
 stepPenaltyValue:$('#exp-step-value'),
 exploreRateValue:$('#exp-explore-value'),
 strategy:$('#exp-strategy'),
 steps:$('#exp-steps'),
 successRate:$('#exp-success'),
 totalReward:$('#exp-reward'),
 runs:$('#exp-runs'),
 message:$('#exp-message'),
 reset:$('#exp-reset')
},experimentStore)
const buildRoomSelect=$('#build-room-select')
const buildBindingSelect=$('#build-binding-select')
const buildAssetList=$('#build-asset-list')
const buildMessage=$('#build-message')
if(buildRoomSelect)buildRoomSelect.addEventListener('change',()=>{lastBuildRoomId=buildRoomSelect.value})
const DIALOG_SECTION_IDS=['popup','inbox','build-panel','object-notes','object-experiment']
function showDialogSection(activeId){
 for(const id of DIALOG_SECTION_IDS){
  const el=$('#'+id)
  if(el)el.hidden=id!==activeId
 }
}
function refreshBuildPanel(){
 const movable=studio.rooms.filter(r=>r.id!==hubId)
 buildRoomSelect.innerHTML=movable.map(r=>'<option value="'+htmlText(r.id)+'">'+htmlText(roomName(r))+'</option>').join('')
 const preferred=movable.find(r=>r.id===lastBuildRoomId)
  ??[...movable].reverse().find(r=>!BUILT_IN_ROOM_IDS.has(r.id))
  ??movable[0]
 if(preferred){buildRoomSelect.value=preferred.id;lastBuildRoomId=preferred.id}
 if(buildBindingSelect)buildBindingSelect.value='default'
 buildMessage.textContent=''
 buildAssetList.innerHTML=listAssets().map(spec=>
  '<button type="button" data-action="place-asset:'+htmlText(spec.kind)+'">'+htmlText(spec.label)+'<small>'+htmlText(MOUNT_LABEL[spec.mount]??'')+' · '+htmlText(CATEGORY_LABEL[spec.category]??'')+'</small></button>'
 ).join('')
}
function popup(kind){
 closePanel()
 const isInbox=kind==='inbox',isBuild=kind==='build'
 showDialogSection(isInbox?'inbox':isBuild?'build-panel':'popup')
 if(isInbox)refreshInbox()
 else if(isBuild)refreshBuildPanel()
 else $('#popup').innerHTML=kind==='team'?'<h2>工作室成员</h2>'+buttonList():'<h2>操作指南</h2><p>拖动旋转镜头，滚轮或双指缩放。按住 Shift 拖动、右键拖动或双指移动可以平移。</p><p>点房间、机器人或成员名单查看细节。点左上角 Self.os 回到全景。</p><p>在「布置空间」中，拖动工位岛自由布置并自动避让碰撞，也可以新建工坊、放置物件并随时撤销或重做。</p><p>「召集开会」会让六位成员走到圆桌。再次点击便会回到工位。</p><small>'+(sparkView.enabled?'本机服务仅监听 127.0.0.1，用于运行火花的迷宫批量实验以及芽芽/布丁的本地记忆库（仅存 .local/）。不扫描本地磁盘、不联网上传、不调用外部模型，支持按来源撤销授权并选择保留策略。其他成员任务仍为示例。':'本版演示三维空间与动作。任务是示例，未接入实际后台。')+'</small>'
 dialog.showModal()
 if(isInbox)$('#idea-form').elements.idea.focus()
}
function openObjectApp(objectId){
 const view=objectViews.get(objectId)
 if(!view)return
 const binding=resolveObjectBinding(view.item)
 const appSpec=binding?getBindingApp(binding.app):null
 if(!appSpec)return
 if(appSpec.app==='inbox'){popup('inbox');return}
 closePanel()
 if(appSpec.app==='notes'){
  showDialogSection('object-notes')
  dialog.showModal()
  notesView.open(objectId,view.spec.label+' · '+appSpec.label)
 }else if(appSpec.app==='experiment'){
  showDialogSection('object-experiment')
  dialog.showModal()
  experimentView.open(objectId,view.spec.label+' · '+appSpec.label,night)
 }
}
function zoomBy(k){targetZoom=clamp(targetZoom*k,.42,5)}
document.addEventListener('click',e=>{
 let cmd=e.target.closest('[data-action]')?.dataset.action
 if(!cmd)return
 if(cmd.startsWith('bot:'))inspect(cmd.slice(4),true)
 if(cmd.startsWith('object:'))inspectObject(cmd.slice(7))
 if(cmd.startsWith('open-app:')){openObjectApp(cmd.slice(9));return}
 if(cmd.startsWith('room:'))inspect(cmd.slice(5),false)
 if(cmd.startsWith('recall-bot:')){
  const agentId=cmd.slice(11)
  const botView=botViews.get(agentId)
  if(!botView){banner('未找到指定成员');return}
  const res=agentDirector.recallAgent(agentId)
  if(!res.ok){banner(res.message,2600);return}
  meeting=agentDirector.isMeeting()
  settled=false;arrivalKind='recall';lastDispatchAgentId=agentId
  $('#gather').innerHTML=icon(meeting?'team':'bell')+(meeting?'返回工位':'召集开会')
  banner('正在召回 '+botView.agent.name+' 返回工位…')
  refreshOpenInspector()
  return
 }
 if(cmd.startsWith('send-bot:')){
  const rest=cmd.slice(9),sep=rest.indexOf(':')
  if(sep<=0){banner('请选择成员和房间');return}
  dispatchMemberToRoom(rest.slice(0,sep),rest.slice(sep+1))
  return
 }
 if(cmd.startsWith('visit-room:')){
  const roomId=cmd.slice(11)
  if(agentDirector.isMeeting()){banner('会议进行中，请先返回工位再派遣成员',2600);return}
  if(!index.rooms.has(roomId)||roomId===hubId){banner('无法访问该房间');return}
  const agentId=agentDirector.pickVisitorAgent(roomId)
  if(!agentId){banner('当前没有空闲成员可派遣',2400);return}
  dispatchMemberToRoom(agentId,roomId)
  return
 }
 if(cmd.startsWith('visit-object:')){
  const objectId=cmd.slice(13)
  const objView=objectViews.get(objectId)
  if(!objView){banner('未找到指定物件');return}
  if(agentDirector.isMeeting()){banner('会议进行中，请先返回工位再派遣成员',2600);return}
  const agentId=agentDirector.pickVisitorAgent(objView.roomId,objectId)
  if(!agentId){banner('当前没有空闲成员可派遣',2400);return}
  dispatchMemberToObject(agentId,objectId)
  return
 }
 if(cmd.startsWith('remove-room:')){
  if(isAgentsBusy()){banner(BUILD_BUSY_NOTICE,2600);return}
  const id=cmd.slice(12)
  const res=buildSession.removeRoom(id)
  if(!res.ok){banner(res.message,2800);return}
  closePanel()
  syncWorldViews(res.world)
  if(persistBuildChange({roomsChanged:true}))banner('已移除工坊，进入布置空间可撤销恢复',2800)
  return
 }
 if(cmd.startsWith('remove-object:')){
  if(isAgentsBusy()){banner(BUILD_BUSY_NOTICE,2600);return}
  const id=cmd.slice(14)
  const res=buildSession.removeObject(id)
  if(!res.ok){banner(res.message,2800);return}
  closePanel()
  syncWorldViews(res.world)
  if(persistBuildChange({roomsChanged:false}))banner('已移除物件，进入布置空间可撤销恢复',2800)
  return
 }
 if(cmd.startsWith('place-asset:')){
  if(isAgentsBusy()){buildMessage.textContent=BUILD_BUSY_NOTICE;return}
  const kind=cmd.slice(12)
  const roomId=buildRoomSelect.value
  const addSpec={roomId,kind}
  const bindingChoice=buildBindingSelect?.value??'default'
  if(bindingChoice==='none')addSpec.binding=null
  else if(bindingChoice==='inbox'||bindingChoice==='notes'||bindingChoice==='experiment')addSpec.binding={app:bindingChoice}
  const res=buildSession.addObject(addSpec)
  if(!res.ok){buildMessage.textContent=res.message;return}
  lastBuildRoomId=roomId
  dialog.close()
  syncWorldViews(res.world)
  const targetRoom=index.rooms.get(roomId)
  const assetSpec=objectViews.get(res.object.id)?.spec
  const resolvedBinding=resolveObjectBinding(res.object)
  const boundApp=resolvedBinding?getBindingApp(resolvedBinding.app):null
  const boundSuffix=boundApp?' · 已绑定「'+boundApp.label+'」':''
  if(persistBuildChange({roomsChanged:false})){
   banner('已向「'+roomName(targetRoom)+'」放置「'+(assetSpec?.label??kind)+'」'+boundSuffix,2800)
  }
  return
 }
 switch(cmd){
 case 'reset':fit();break
 case 'fit':fit(false);break
 case 'in':zoomBy(1.23);break
 case 'out':zoomBy(1/1.23);break
 case 'day':changeLight();break
 case 'look':if(edit)setMode(false);else fit();break
 case 'edit':setMode(true);break
 case 'build-room':{
  if(isAgentsBusy()){banner(BUILD_BUSY_NOTICE,2600);break}
  cancelDrag()
  const res=buildSession.addRoom()
  if(!res.ok){banner(res.message,3200);break}
  lastBuildRoomId=res.room.id
  syncWorldViews(res.world)
  if(persistBuildChange({roomsChanged:true}))banner('已新建「'+res.room.name+'」，可拖动调整位置或放置物件',2800)
  fit();targetZoom*=.8;eGoal=.74
  break
 }
 case 'build-object':{
  if(isAgentsBusy()){banner(BUILD_BUSY_NOTICE,2600);break}
  cancelDrag()
  popup('build')
  break
 }
 case 'undo-build':
 case 'redo-build':{
  if(isAgentsBusy()){banner(BUILD_BUSY_NOTICE,2600);break}
  cancelDrag()
  const prevRooms=studio.rooms
  const isUndo=cmd==='undo-build'
  const res=isUndo?buildSession.undo():buildSession.redo()
  if(!res.ok){updateBuildControls();banner(isUndo?'没有可撤销的操作':'没有可重做的操作',2000);break}
  const roomsChanged=!sameRoomLayout(prevRooms,res.world.rooms)
  syncWorldViews(res.world)
  if(persistBuildChange({roomsChanged}))banner(isUndo?'已撤销上一步建造':'已重做建造操作',2000)
  break
 }
 case 'layout':{
  if(isAgentsBusy()){banner(BUILD_BUSY_NOTICE,2600);break}
  cancelDrag()
  const state=modeStates[activeMode]
  const hadNotice=!!state.statusMessage
  if(hasCustomRooms(studio)){
   const next=structuredClone(studio)
   applyLayout(indexWorld(next),activeMode==='portrait')
   if(!validateWorldLayout(next).valid){
    banner('自定义工坊占用了默认位置，请先移开或移除后再恢复布局',3200)
    break
   }
   syncWorldViews(next)
   buildSession.syncWorld(studio)
   state.snapshot=captureLayout(studio)
   if(previewMode)state.previewCoords=capturePreviewCoords()
  }else{
   const next=defaultSnapshot(activeMode)
   applySnapshotToScene(next,previewMode?previewInitialCoords:null)
   state.snapshot=next
   if(previewMode)state.previewCoords=capturePreviewCoords()
  }
  if(!edit)setMode(true)
  else{fit();targetZoom*=.8;eGoal=.74}
  collisionBannerActive=false
  if(persist({force:true})&&!hadNotice)banner(EDIT_NOTICE)
  break
 }
 case 'gather':gather();break
 case 'inbox':case 'team':case 'help':popup(cmd);break
 case 'close':closePanel();break
 }
})
dialog.onclick=e=>{if(e.target===dialog)dialog.close()}
window.addEventListener('keydown',e=>{if(e.key==='Escape'&&!dialog.open){if(!$('#inspector').hidden)closePanel();else if(edit)setMode(false);else fit()}})
const ray=new T.Raycaster(),ground=new T.Plane(V(0,1,0),0),pointers=new Map()
function cast(x,y){ray.setFromCamera(new T.Vector2(2*x/W-1,1-2*y/H),camera)}
function hit(x,y,onlyBot=false){
 cast(x,y);const pool=edit?rooms:onlyBot?bots:[...bots,...rooms]
 const list=ray.intersectObjects(pool.map(b=>b.g).filter(o=>o.visible),true)
 for(let {object:o} of list){
  if(o.material?.transparent)continue
  if(edit){
   let node=o
   while(node?.parent&&node.parent!==scene)node=node.parent
   if(node?.userData?.room!=null)return {room:node.userData.room}
   continue
  }
  let botId=null,objId=null,roomId=null,node=o
  while(node&&node!==scene){
   if(botId==null&&node.userData?.bot!=null)botId=node.userData.bot
   if(objId==null&&node.userData?.object!=null)objId=node.userData.object
   if(roomId==null&&node.userData?.room!=null)roomId=node.userData.room
   node=node.parent
  }
  if(botId!=null)return {bot:botId}
  if(onlyBot)continue
  if(objId!=null)return {object:objId}
  if(roomId!=null)return {room:roomId}
 }
 return {}
}
function level(x,y){cast(x,y);return ray.ray.intersectPlane(ground,V())}
function move(dx,dy){
 const s=scale*zoom
 goal.x-=dx*cos(angle)/s+dy*sin(angle)/s/sin(elev)
 goal.z+=dx*sin(angle)/s-dy*cos(angle)/s/sin(elev)
 goal.x=clamp(goal.x,-20,20);goal.z=clamp(goal.z,-20,20)
}
map.oncontextmenu=e=>e.preventDefault()
map.onwheel=e=>{e.preventDefault();zoomBy(Math.exp(-e.deltaY*.00145))}
map.onpointerdown=e=>{
 const x=e.clientX,y=e.clientY
 map.setPointerCapture(e.pointerId);pointers.set(e.pointerId,[x,y])
 if(drag||pointers.size>1){
  if(drag?.target){
   const hadCollision=collisionBannerActive
   const changed=recordDraggedState(drag.target,drag.startRoom,true)
   if(hadCollision)restoreModeBanner()
   else if(changed&&modeStates[activeMode]?.statusMessage)banner(modeStates[activeMode].statusMessage)
   drag.target=null
  }
  if(drag){drag.moved=true;return}
 }
 let h=hit(x,y),target=edit&&h.room&&h.room!==hubId?roomViews.get(h.room):null
 drag={x,y,sx:x,sy:y,h,target,origin:target?.g.position.clone(),startRoom:target?{x:target.model.x,z:target.model.z}:null,start:level(x,y),pan:e.shiftKey||e.button!==0,moved:pointers.size>1}
}
map.onpointermove=e=>{
 const x=e.clientX,y=e.clientY
 if(!drag){hover=hit(x,y,true).bot??null;map.style.cursor=edit?'move':hover?'pointer':'grab';return}
 if(!pointers.has(e.pointerId))return
 const [lx,ly]=pointers.get(e.pointerId);pointers.set(e.pointerId,[x,y])
 if(pointers.size>=2){
 let [a,b]=[...pointers.entries()].find(([id])=>id!==e.pointerId)[1]
 zoomBy(Math.hypot(x-a,y-b)/Math.max(5,Math.hypot(lx-a,ly-b)));move((x-lx)*.5,(y-ly)*.5);drag.moved=true
 if(drag.target){
  const hadCollision=collisionBannerActive
  const changed=recordDraggedState(drag.target,drag.startRoom,true)
  if(hadCollision)restoreModeBanner()
  else if(changed&&modeStates[activeMode]?.statusMessage)banner(modeStates[activeMode].statusMessage)
  drag.target=null
 }
 return
 }
 if(!drag.moved&&Math.hypot(x-drag.sx,y-drag.sy)<4)return
 drag.moved=true
 if(focus||selected||selectedObject){closePanel()}if(drag.pan)move(x-lx,y-ly)
 else if(drag.target){
 const p=level(x,y).sub(drag.start).add(drag.origin)
 const {model,g}=drag.target
 const res=resolveRoomPosition(studio,model.id,{x:p.x,z:p.z})
 if(res.x!==model.x||res.z!==model.z){
  model.x=res.x;model.z=res.z
  g.position.set(model.x,0,model.z);rebuild()
 }
 updateDragCollisionBanner(res.blocked)
 }else if(edit)move(x-lx,y-ly)
 else{aGoal-=(x-lx)*.007;eGoal=clamp(eGoal+(y-ly)*.005,.14,1.38)}
}
function recordDraggedState(target,startRoom,notifyUnsaved=false){
 const state=modeStates[activeMode]
 if(!state||!target||!startRoom)return false
 const changed=target.model.x!==startRoom.x||target.model.z!==startRoom.z
 if(changed&&validateWorldLayout(studio).valid)buildSession.syncWorld(studio)
 if(previewMode){
  state.previewCoords=capturePreviewCoords()
  state.dirty=false
  state.statusMessage=PREVIEW_NOTICE
  return changed
 }
 state.snapshot=captureLayout(studio)
 if(!changed)return false
 state.dirty=true
 if(notifyUnsaved&&state.canSave&&!state.statusMessage){
  state.statusMessage='当前视口布局尚未保存，完成布置或再次调整后将保存'
 }
 return true
}
function cancelDrag(){
 if(!drag&&!pointers.size)return
 const hadCollision=collisionBannerActive
 if(drag?.target)recordDraggedState(drag.target,drag.startRoom,true)
 if(hadCollision)restoreModeBanner()
 for(const pointerId of pointers.keys()){
  try{if(map.hasPointerCapture?.(pointerId))map.releasePointerCapture(pointerId)}catch{}
 }
 pointers.clear()
 drag=null;hover=null;map.style.cursor=edit?'move':''
}
function release(e){
 pointers.delete(e.pointerId)
 if(!drag||pointers.size)return
 if(!drag.moved&&e.type==='pointerup'){
 let h=drag.h
 if(h.bot!=null)inspect(h.bot,true)
 else if(h.object!=null)inspectObject(h.object)
 else if(h.room!=null)inspect(h.room,false)
 else closePanel()
 }
 if(drag.target){
  const hadCollision=collisionBannerActive
  const movedId=drag.target.model.id
  const changed=recordDraggedState(drag.target,drag.startRoom,e.type!=='pointerup')
  const state=modeStates[activeMode]
  if(changed){
   if(e.type==='pointerup'&&state?.canSave){
    persist()
    if(!previewMode&&customCanSave&&!BUILT_IN_ROOM_IDS.has(movedId)){
     try{
      const cRes=customWorldStore.save(studio)
      if(!cRes.ok){
       if(cRes.protected)customCanSave=false
       customStatusMessage=cRes.message||customStatusMessage
       banner(customStatusMessage)
      }else{
       customStatusMessage=''
      }
     }catch{}
    }
   }else if(state?.statusMessage)banner(state.statusMessage)
  }
  if(hadCollision)restoreModeBanner()
 }
 drag=null;hover=null;map.style.cursor=''
}
map.onpointerup=map.onpointercancel=release
window.addEventListener('resize',layout)
layout();fit();updateCamera(1);updateBuildControls()
function draw(t){
 if(t-now<24){requestAnimationFrame(draw);return}let d=Math.min(.4,Math.max(.001,(t-now)/1000));now=t;clock+=d
 const done=animateBots(clock,d)
 if(done&&!settled){
  settled=true
  if(arrivalKind==='meeting')banner(studio.agents.length+' 位成员已到齐 · 会议中',2700)
  else if(arrivalKind==='dismiss')banner('成员已回到工位',2700)
  else if(arrivalKind==='dispatch'&&lastDispatchAgentId){
   const bv=botViews.get(lastDispatchAgentId),snap=agentDirector.getAgent(lastDispatchAgentId)
   if(bv&&snap)banner(bv.agent.name+' · '+snap.statusText,2700)
  }else if(arrivalKind==='recall'&&lastDispatchAgentId){
   const bv=botViews.get(lastDispatchAgentId)
   if(bv)banner(bv.agent.name+' 已回到工位',2700)
  }
  arrivalKind=null
  refreshOpenInspector()
 }
 updateCamera(d)
 const isol=selected?botCurrentRoomId(selected):focus
 const isolated=!!isol&&zoom>1.28&&settled
 for(const room of rooms)room.g.visible=!isolated||room.model.id===isol
 for(const b of bots)b.g.visible=!isolated||botCurrentRoomId(b.agent.id)===isol
 bridgeLayer.visible=!isolated
 placeTags();render.render(scene,camera)
 $('#loading').hidden=true;requestAnimationFrame(draw)
}
requestAnimationFrame(draw)
