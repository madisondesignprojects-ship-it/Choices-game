import { useEffect, useMemo, useRef, useState } from 'react'
import { advanceWorldTime, createWorld, migrateWorldState, resolveScenario, type GameState, type NPCState } from './engine'

const SAVE_KEY = 'wayward-world-save-v4'
const LEGACY_SAVE_KEYS = ['wayward-world-save-v3', 'wayward-world-save-v2']

function TitleArt() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas=ref.current,ctx=canvas?.getContext('2d')
    if(!canvas||!ctx)return
    const r=(x:number,y:number,w:number,h:number,c:string)=>{ctx.fillStyle=c;ctx.fillRect(x,y,w,h)}
    const p=(pts:number[][],c:string)=>{ctx.fillStyle=c;ctx.beginPath();ctx.moveTo(pts[0][0],pts[0][1]);pts.slice(1).forEach(([x,y])=>ctx.lineTo(x,y));ctx.closePath();ctx.fill()}
    const W=320,H=180
    const sky=ctx.createLinearGradient(0,0,0,H);sky.addColorStop(0,'#68b9e8');sky.addColorStop(.58,'#b9dcdf');sky.addColorStop(1,'#f3d49a');ctx.fillStyle=sky;ctx.fillRect(0,0,W,H)
    // Sunlit clouds and distant blue mountains.
    for(let i=0;i<8;i++){const x=i*47-12,y=22+(i%3)*12;r(x,y,25,3,'#f7f0d9');r(x+6,y-3,13,3,'#fff8e5');r(x+2,y+3,19,2,'#e9f0df')}
    r(254,30,15,15,'#fff1b5');r(258,27,7,3,'#fff8d8')
    p([[0,105],[34,60],[61,91],[96,43],[128,91],[165,52],[195,91],[231,39],[270,89],[299,56],[320,82],[320,180],[0,180]],'#7896a2')
    p([[0,115],[35,80],[62,104],[96,60],[127,103],[165,70],[195,106],[231,58],[269,103],[300,73],[320,97],[320,180],[0,180]],'#9db5ad')
    for(const [x,y] of [[96,43],[231,39],[299,56]]){p([[x-13,y+18],[x,y],[x+13,y+18],[x+5,y+14],[x,y+18],[x-5,y+14]],'#f5f1dc')}
    // Rolling green farmland, river and golden road.
    p([[0,117],[45,101],[89,113],[132,96],[176,115],[224,98],[270,112],[320,96],[320,180],[0,180]],'#6c9b58')
    p([[0,143],[58,121],[112,137],[161,116],[215,136],[270,117],[320,130],[320,180],[0,180]],'#83ae61')
    p([[0,161],[51,146],[96,154],[144,137],[191,153],[240,136],[320,150],[320,180],[0,180]],'#4e814b')
    p([[0,154],[48,141],[89,147],[130,132],[164,142],[210,126],[232,132],[183,151],[131,146],[91,160],[42,153]],'#5aaec1')
    p([[145,180],[189,180],[181,158],[169,145],[177,132],[164,125],[150,144],[160,159]],'#c49a58')
    p([[151,180],[173,180],[169,159],[163,145],[169,135],[162,132],[157,148]],'#e3c17a')
    // Castle town on a rocky hill.
    p([[183,111],[199,80],[215,72],[231,84],[252,65],[274,85],[291,111]],'#746c60')
    r(199,72,7,37,'#d7c6a1');r(212,65,9,44,'#e4d3b2');r(229,77,8,32,'#d1bd98');r(247,56,11,54,'#e8d9b9');r(265,75,8,35,'#d9c7a4')
    p([[194,73],[202,61],[210,73]],'#a84d3e');p([[209,66],[216,51],[224,66]],'#a84d3e');p([[242,57],[252,39],[263,57]],'#a84d3e');p([[261,76],[269,63],[277,76]],'#a84d3e')
    for(const x of [201,215,233,251,268]){r(x,85,3,7,'#38495a');r(x-2,95,7,2,'#c2af8f')}
    r(247,70,11,40,'#e4d5b9');r(251,91,4,19,'#574b43')
    // Foreground village, timber house, market awning and trees.
    p([[0,126],[30,112],[65,123],[89,111],[120,128],[120,157],[0,157]],'#416e43')
    for(let i=0;i<8;i++){const x=i*43-8,y=138+(i%3)*7;r(x+8,y-24,5,29,'#735039');r(x,y-37,22,17,'#286044');r(x-4,y-29,30,16,'#367449');r(x+4,y-45,15,13,'#4d8950');r(x+4,y-35,6,4,'#a4bd68')}
    p([[32,133],[54,116],[80,132],[78,153],[34,153]],'#c69b69');p([[27,133],[54,111],[86,132],[78,136],[54,120],[34,139]],'#6e4436')
    r(42,136,8,17,'#514238');r(62,135,9,8,'#d6e7d2');r(64,137,5,5,'#8ec5cf')
    // Banners and tiny road travelers.
    r(218,58,2,16,'#57483a');p([[220,59],[232,62],[220,67]],'#b94f43')
    r(112,139,3,12,'#57443a');r(109,138,9,5,'#45607a');r(111,133,5,6,'#c99472');r(118,145,5,2,'#57443a')
    // Pixel flowers and sunlit grass.
    for(let i=0;i<70;i++){const x=(i*43+7)%W,y=153+(i*17)%26;r(x,y,2,2,i%3===0?'#f0d88c':i%2?'#a4c76b':'#d6df8b')}
    r(0,0,W,2,'#4d7180');r(0,H-3,W,3,'#344b42')
  },[])
  return <canvas ref={ref} width={320} height={180} aria-label="Bright medieval kingdom in detailed pixel art" />
}

function WorldView({ sceneName, interactive = false, initialPosition = { x: 0, z: 3 }, npcs, worldTime = '18:00', playerInventory = [], rightArm = true, onPositionChange }: { sceneName: string; interactive?: boolean; initialPosition?: { x: number; z: number }; npcs?: NPCState[]; worldTime?: string; playerInventory?: string[]; rightArm?: boolean; onPositionChange?: (x: number, z: number) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const playerPositionRef = useRef(initialPosition)
  const [facing,setFacing] = useState({x:0,z:-1})
  const worldTimeRef = useRef(worldTime)
  const npcRef = useRef(npcs ?? [])
  const movePlayerRef = useRef<(x: number, z: number) => void>(() => {})
  worldTimeRef.current = worldTime
  npcRef.current = npcs ?? []
  playerPositionRef.current = initialPosition

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const W = 320, H = 180
    const PIXEL_SCALE = 3
    ctx.imageSmoothingEnabled = false
    let frame = 0
    let raf = 0
    let lastMove = 0
    let disposed = false
    const clamp = (v:number,min:number,max:number) => Math.max(min,Math.min(max,v))
    const rect = (x:number,y:number,w:number,h:number,c:string) => { ctx.fillStyle=c; ctx.fillRect(Math.round(x*PIXEL_SCALE),Math.round(y*PIXEL_SCALE),Math.max(1,Math.round(w*PIXEL_SCALE)),Math.max(1,Math.round(h*PIXEL_SCALE))) }
    const poly = (points:number[][],c:string) => { ctx.fillStyle=c;ctx.beginPath();ctx.moveTo(points[0][0]*PIXEL_SCALE,points[0][1]*PIXEL_SCALE);points.slice(1).forEach(([x,y])=>ctx.lineTo(x*PIXEL_SCALE,y*PIXEL_SCALE));ctx.closePath();ctx.fill() }
    const text = (value:string,x:number,y:number,color='#eee2c9') => { ctx.font=`${6*PIXEL_SCALE}px monospace`;ctx.textAlign='center';ctx.fillStyle='#151827';ctx.fillText(value,(x+1)*PIXEL_SCALE,(y+1)*PIXEL_SCALE);ctx.fillStyle=color;ctx.fillText(value,x*PIXEL_SCALE,y*PIXEL_SCALE) }
    const drawTree = (x:number,y:number,s=1) => {
      // Layered leaf masses, tiny highlights, and deep undersides create a faceted canopy.
      poly([[x-3*s,y-1*s],[x-4*s,y+13*s],[x+3*s,y+13*s],[x+2*s,y-2*s]],'#49372b')
      rect(x-2*s,y+3*s,2*s,9*s,'#8a603b');rect(x+1*s,y+6*s,2*s,6*s,'#67452f')
      const clusters:[number,number,number,number,string][]=[
        [-12,-13,12,10,'#174638'],[-5,-22,13,12,'#20553d'],[4,-17,12,12,'#1c4938'],
        [-15,-7,13,9,'#245b3c'],[-3,-9,14,10,'#2d6842'],[8,-7,9,9,'#23563b'],
        [-8,-28,10,8,'#2c6744'],[1,-26,10,8,'#39774a'],[-1,-15,9,7,'#3a7948']
      ]
      for(const [ox,oy,w,h,c] of clusters)rect(x+ox*s,y+oy*s,w*s,h*s,c)
      for(const [ox,oy] of [[-10,-17],[-4,-24],[3,-22],[8,-14],[-13,-8],[-2,-12],[7,-8]] as number[][]){
        rect(x+ox*s,y+oy*s,3*s,2*s,'#78a957');rect(x+(ox+2)*s,y+(oy+2)*s,2*s,2*s,'#4b8b50')
      }
      rect(x-6*s,y-27*s,3*s,2*s,'#a0bf68');rect(x+3*s,y-25*s,2*s,2*s,'#91b65e')
      rect(x-13*s,y-5*s,3*s,2*s,'#102f2d');rect(x+8*s,y-4*s,3*s,2*s,'#14372e')
    }
    const drawPerson = (x:number,y:number,kind:'player'|'mara'|'keeper'|'bramble') => {
      if(kind==='bramble'){
        // Old Bramble is an animated hedge: layered leaf clusters, twig legs and bright eyes.
        rect(x-9,y+2,18,3,'#4b5438');rect(x-2,y-1,4,8,'#684b32')
        rect(x-10,y-12,20,13,'#1f4d36');rect(x-13,y-8,7,8,'#285b3b');rect(x+7,y-9,7,9,'#285b3b')
        rect(x-8,y-19,16,10,'#347044');rect(x-5,y-25,11,8,'#54864b')
        rect(x-8,y-14,5,3,'#82a958');rect(x+4,y-20,5,3,'#8eaf5b');rect(x-3,y-10,2,2,'#f3d88a');rect(x+3,y-10,2,2,'#f3d88a')
        return
      }
      const bob=Math.sin(frame*(kind==='player'?0.22:0.12)+(kind==='mara'?1:0))*1.2
      const py=y+bob
      const tunic=kind==='player'?'#355c78':kind==='mara'?'#76516d':'#8b493b'
      const shadow='#2b302d',outline='#332e32'
      // Ground shadow and boots establish a shared foot plane for every character.
      poly([[x-7,py+11],[x,py+8],[x+8,py+11],[x,py+14]],'#45513c')
      rect(x-5,py+7,4,5,shadow);rect(x+1,py+7,4,5,shadow)
      rect(x-6,py-3,12,12,outline);rect(x-5,py-2,10,10,tunic)
      rect(x-5,py+2,3,6,kind==='mara'?'#573c59':kind==='keeper'?'#63362f':'#29475f')
      rect(x+2,py-1,3,7,kind==='mara'?'#9a6d83':kind==='keeper'?'#b0644b':'#527e91')
      rect(x-4,py+6,8,2,'#b18a56');rect(x-1,py+5,2,3,'#e0bf78')
      // Arms, neck, face and a hood/helmet silhouette.
      rect(x-8,py-1,3,8,outline);rect(x+5,py-1,3,8,outline)
      rect(x-7,py,2,6,kind==='mara'?'#76516d':kind==='keeper'?'#8b493b':'#355c78')
      rect(x+6,py,2,6,kind==='mara'?'#76516d':kind==='keeper'?'#8b493b':'#355c78')
      rect(x-4,py-12,8,9,'#c99b7b');rect(x-5,py-14,10,5,kind==='keeper'?'#777d82':kind==='mara'?'#493748':'#514238')
      rect(x-5,py-10,2,5,'#9d705e');rect(x+3,py-10,2,5,'#9d705e')
      rect(x-3,py-8,2,1,'#252b35');rect(x+2,py-8,2,1,'#252b35')
      if(kind==='player'){
        rect(x+7,py+1,2,8,'#725039');rect(x+6,py-1,4,4,'#e3bd75');rect(x+7,py-5,2,5,'#b7c4c4')
      }
      if(kind==='mara'){
        rect(x+7,py+1,2,8,'#76513b');rect(x+6,py-1,4,4,'#e8c77d')
        rect(x-6,py-13,12,2,'#493748');rect(x-7,py-8,2,8,'#493748')
      }
      if(kind==='keeper'){
        rect(x-6,py-15,12,3,'#7d8588');rect(x-4,py-18,8,4,'#626d75');rect(x-2,py-13,4,2,'#b1a18b')
      }
    }
    const draw = () => {
      frame++
      const pos=playerPositionRef.current
      const hour=Number(worldTimeRef.current.slice(0,2))
      const night=hour>=21||hour<5, twilight=!night&&(hour<7||hour>=20)
      const underground=sceneName==='lower-passage'||sceneName==='deep-chamber'
      const quarry=sceneName==='quarry'
      const road=sceneName==='road'
      const sky=underground?'#263c50':night?'#6e9bb1':twilight?'#e3b978':quarry?'#b8b0a0':'#82b8d0'
      rect(0,0,W,H,sky)
      if(!underground){
        for(let i=0;i<36;i++){const x=(i*73+19)%W,y=(i*29+7)%75;if(night)rect(x,y, i%5===0?2:1,1,'#e4d2b2')}
        if(night||twilight){rect(244,27,15,15,'#e8c18d');rect(247,24,9,3,'#f5d7a5')}
        else {
          // A clear daytime sky, blocky clouds and a warm sun keep the frontier bright.
          rect(244,25,13,13,'#fff0b3');rect(248,22,6,3,'#fff7d5')
          rect(32,28,24,3,'#e8f2e5');rect(38,24,15,4,'#f8f6e8');rect(42,31,17,2,'#dce9dc')
          rect(180,44,21,3,'#e8f2e5');rect(185,40,13,4,'#fff8e8');rect(192,47,13,2,'#dce9dc')
        }
        poly([[0,90],[35,50],[59,75],[91,38],[120,75],[155,45],[185,76],[218,43],[251,73],[286,46],[320,80],[320,180],[0,180]],quarry?'#56525a':'#66859a')
        poly([[0,108],[40,75],[69,95],[102,65],[134,103],[170,72],[202,106],[241,70],[278,101],[320,76],[320,180],[0,180]],quarry?'#69636a':'#729b62')
      } else {
        poly([[0,0],[42,0],[54,17],[73,11],[91,34],[118,22],[144,41],[172,20],[202,39],[229,18],[258,31],[287,8],[320,15],[320,180],[0,180]],'#20293a')
        for(let i=0;i<18;i++){const x=(i*47)%W,y=(i*31)%65;rect(x,y,12+(i%4)*3,5,'#30394b')}
      }
      const ground=underground?'#555b61':quarry?'#8b795f':'#68944f'
      if(!underground){
        // The clearing rises into a distant grassy ridge; the playable ground fills the foreground.
        poly([[0,83],[28,77],[58,84],[91,72],[126,82],[160,74],[194,84],[226,71],[263,82],[291,73],[320,79],[320,180],[0,180]],ground)
        poly([[0,101],[43,90],[78,99],[116,87],[151,99],[190,86],[226,98],[269,87],[320,96],[320,180],[0,180]],quarry?'#88745f':'#78a957')
        poly([[0,126],[48,111],[89,123],[130,108],[171,124],[215,109],[259,121],[320,110],[320,180],[0,180]],quarry?'#9b886e':'#64964b')
      } else rect(0,104,W,76,ground)
      // Pixel clusters: meadow flowers, stones and grass tufts follow the same ground plane.
      for(let i=0;i<210;i++){const x=(i*47+13)%W,y=underground?108+(i*31)%70:84+(i*31)%96;rect(x,y,1+(i%3),1+(i%2),underground?(i%2?'#727d87':'#404c5b'):quarry?(i%2?'#b0a083':'#74644f'):(i%3===0?'#b4c66b':i%2?'#88b85c':'#547f43'))}
      // Fine-grain pixel material pass: individual grass blades, petals, and sunlit flecks.
      if(!underground){
        for(let i=0;i<360;i++){
          const x=(i*67+23)%W,y=88+(i*37)%91
          const shade=i%7===0?'#d5d18a':i%5===0?'#c4bd72':i%3===0?'#527c42':'#8fb65b'
          rect(x,y,1+(i%2),1,shade)
          if(i%11===0){rect(x+1,y-1,1,2,'#dce39a');rect(x+2,y,1,1,'#f2dfa0')}
        }
        for(let i=0;i<22;i++){
          const x=(i*53+17)%W,y=118+(i*29)%57
          rect(x,y,3,1,'#e4d5a0');rect(x+1,y-1,1,1,'#fff0c3');rect(x+1,y+1,2,1,'#d0b76f')
        }
      }
      // Keep the player centered and move the world around them. The old offset
      // pushed the player to the left edge and made every landmark drift off-screen.
      // A slow camera yaw shifts near and far scenery at different rates, creating a continuous orbit-like sweep.
      const cameraYaw=Math.sin(frame*0.003)*1.15
      const worldToX=(wx:number,wz=pos.z)=>Math.round((wx-pos.x)*6+160+(wz-pos.z)*cameraYaw)
      // A shallow top-down projection gives north/south movement real screen depth.
      // Objects farther north sit higher; foreground objects overlap the player naturally.
      const worldToY=(wz:number)=>Math.round(138+(wz-pos.z)*4.6)
      const drawRoad=(points:[number,number][],color:string)=>poly(points.map(([x,z])=>[worldToX(x),worldToY(z)]),color)
      const depthLayers:{z:number;draw:()=>void}[]=[]
      if(!underground){
        if(!quarry){
          // A continuous dirt lane winds through the clearing rather than floating over it.
          if(road){
            drawRoad([[-2,12],[2,12],[1.7,6],[1.1,1],[-0.2,-4],[-1.4,-9]],'#a98b61')
            drawRoad([[-0.8,12],[0.9,12],[0.8,6],[0.5,1],[-0.6,-4],[-1.8,-9]],'#d2b17b')
          } else {
            drawRoad([[-1.8,12],[1.8,12],[1.1,5],[0.7,0],[-0.5,-5],[-1.6,-9]],'#897454')
            drawRoad([[-0.7,12],[0.8,12],[0.2,5],[0.1,0],[-1.1,-5],[-2.1,-9]],'#b49a6d')
          }
          // Fixed landmarks use the exact same coordinates as the simulation.
          // The painter's order below lets trees and buildings naturally overlap actors.
          const grove:[number,number,number][]=[[-12,-8,1.05],[-9,-5,.9],[-11,0,1.15],[-8,4,1.2],[-5,-10,.82],[8,-10,.9],[11,-7,1.05],[9,-2,.95],[12,3,1.2],[7,5,1.05],[-12,7,1.25],[12,9,1.3]]
          const props=depthLayers
          grove.forEach(([gx,gz,scale])=>props.push({z:gz,draw:()=>drawTree(worldToX(gx,gz),worldToY(gz),scale)}))
          // The broken roadside shack is at the same position used by the world simulation.
          const hx=worldToX(-4.1,-1.8),hy=worldToY(-1.8)
          props.push({z:-1.8,draw:()=>{
            // Cast shadow, stone footing, timber walls, overhanging red-brown roof.
            poly([[hx-22,hy+2],[hx+20,hy+2],[hx+27,hy+7],[hx-17,hy+7]],'#4e493b')
            rect(hx-17,hy-22,34,24,'#8e6848');rect(hx-14,hy-19,28,18,'#c69b68')
            rect(hx-13,hy-19,3,18,'#6f4a36');rect(hx+9,hy-19,3,18,'#6f4a36');rect(hx-13,hy-4,25,3,'#765039')
            poly([[hx-23,hy-21],[hx,hy-41],[hx+24,hy-21],[hx+18,hy-16],[hx,hy-32],[hx-18,hy-16]],'#573a36')
            poly([[hx-17,hy-21],[hx,hy-35],[hx+18,hy-21],[hx+13,hy-19],[hx,hy-29],[hx-13,hy-19]],'#8e5140')
            rect(hx-5,hy-12,10,14,'#46372e');rect(hx+7,hy-16,7,7,'#6d8d87');rect(hx+9,hy-14,3,3,'#e6d8a5')
            // Broken roof beam and loose plank make it visibly abandoned.
            rect(hx+15,hy-31,3,17,'#654632');rect(hx+19,hy-18,10,3,'#9b7650')
          }})
          // The old winch stands beside the shack, not as an unexplained floating post.
          const wx=worldToX(-2.8,-2.5),wy=worldToY(-2.5)
          props.push({z:-2.5,draw:()=>{
            rect(wx-2,wy-24,4,25,'#65452f');rect(wx-13,wy-23,26,4,'#a77b52')
            rect(wx-8,wy-30,16,3,'#76513e');rect(wx-1,wy-32,3,8,'#c39b66')
            rect(wx+7,wy-21,3,8,'#65452f');rect(wx+5,wy-14,8,3,'#8c6946')
            rect(wx-4,wy-7,8,3,'#574432')
          }})
          // A worn fence marks the clearing edge and gives the road a readable boundary.
          props.push({z:1,draw:()=>{
            const fx=worldToX(7,1),fy=worldToY(1)
            for(let i=0;i<5;i++){rect(fx+i*7,fy-17,3,19,'#684c35');rect(fx+i*7-1,fy-14,5,3,'#b08a5b')}
            rect(fx-2,fy-12,34,3,'#8e704b')
          }})
          // Props are painted together with characters after all world positions are collected.
        } else {
          for(let i=0;i<12;i++){const x=worldToX(-12+i*2.5);poly([[x-15,145],[x-8,115],[x+2,103],[x+17,119],[x+24,145]],'#5e5961');poly([[x-8,118],[x+2,103],[x+10,118]],'#8b8287')}
          rect(worldToX(0)-28,132,56,7,'#393844')
          for(let i=0;i<3;i++){rect(worldToX(-5+i*5)-1,123,2,9,'#8e8a91')}
        }
      } else {
        rect(0,135,W,45,'#171e2b')
        if(sceneName==='lower-passage'){rect(126,65,68,83,'#4d5362');rect(133,71,54,77,'#252d3d');rect(150,98,20,23,'#315f9b');rect(154,102,12,14,'#a5d5f1')}
        else {rect(116,126,88,16,'#555064');rect(128,117,64,9,'#777184');rect(151,83,18,34,'#568fc5');rect(156,74,8,12,'#c7e4ff')}
        for(let i=0;i<9;i++){const x=(i*41+17)%W;rect(x,45+(i%3)*15,2,5,'#6a9ed0');rect(x-2,48+(i%3)*15,6,2,'#a7d3f4')}
      }
      const residents=npcRef.current
      const actors=[...residents.map(npc=>({id:npc.id,name:npc.name,x:npc.x,z:npc.z,kind:npc.id==='mara-venn'?'mara' as const:npc.id==='derren-holt'?'keeper' as const:npc.id==='old-bramble'?'bramble' as const:'player' as const})),{id:'player',name:'',x:pos.x,z:pos.z,kind:'player' as const}]
      // One painter's list for trees, buildings, props and people.
      // The same north-to-south ordering controls which object appears in front.
      for(const actor of actors){
        depthLayers.push({z:actor.z,draw:()=>{
          const x=worldToX(actor.x,actor.z),y=quarry||underground?132:worldToY(actor.z)
          if(x>-20&&x<W+20){drawPerson(x,y,actor.kind);if(actor.id!=='player')text(actor.name.toUpperCase(),x,y-18,'#f4e4c8')}
        }})
      }
      depthLayers.sort((a,b)=>a.z-b.z).forEach(layer=>layer.draw())
      // Pixelated foreground grass and vignette frame.
      if(!underground&&!quarry){for(let i=0;i<75;i++){const x=(i*43+7)%W,y=154+(i*17)%24;rect(x,y,2,2,i%2?'#506345':'#71804c')}}
      // Warm directional light and cool ambient shade give the scene a subtle HD-2D finish.
      if(!underground){
        ctx.save()
        const glow=ctx.createRadialGradient(244*PIXEL_SCALE,30*PIXEL_SCALE,4*PIXEL_SCALE,160*PIXEL_SCALE,88*PIXEL_SCALE,230*PIXEL_SCALE)
        glow.addColorStop(0,'rgba(255,235,174,.15)');glow.addColorStop(.55,'rgba(255,221,155,.035)');glow.addColorStop(1,'rgba(31,48,54,.13)')
        ctx.fillStyle=glow;ctx.fillRect(0,0,W*PIXEL_SCALE,H*PIXEL_SCALE)
        ctx.restore()
      }
      rect(0,0,W,3,'#161a29');rect(0,H-3,W,3,'#161a29')
      if(underground)text(sceneName==='lower-passage'?'THE LOWER PASSAGE':'THE DEEP CHAMBER',160,16,'#a9c8e6')
      else text(quarry?'THE OLD QUARRY':road?'THE NORTH ROAD':'THE WOODLAND CLEARING',160,16,'#ead6b6')
      if(interactive)text('WASD / TAP TO MOVE',160,171,'#e8d9bd')
    }
    const move=(dx:number,dz:number)=>{if(Math.hypot(dx,dz)>0){const length=Math.hypot(dx,dz);setFacing({x:dx/length,z:dz/length})}const next={x:clamp(playerPositionRef.current.x+dx,-18,18),z:clamp(playerPositionRef.current.z+dz,-18,18)};playerPositionRef.current=next;onPositionChange?.(next.x,next.z);draw()}
    movePlayerRef.current=move
    const onKeyDown=(event:KeyboardEvent)=>{
      if(!interactive||event.repeat)return
      const target=event.target as HTMLElement|null
      if(target && (target.isContentEditable || ['INPUT','TEXTAREA','SELECT','BUTTON'].includes(target.tagName)))return
      const key=event.key.toLowerCase()
      const directions:Record<string,[number,number]>={w:[0,-0.65],arrowup:[0,-0.65],s:[0,0.65],arrowdown:[0,0.65],a:[-0.65,0],arrowleft:[-0.65,0],d:[0.65,0],arrowright:[0.65,0]}
      const direction=directions[key]
      if(direction){event.preventDefault();move(direction[0],direction[1])}
    }
    const onPointer=(event:PointerEvent)=>{
      if(!interactive)return
      const bounds=canvas.getBoundingClientRect()
      const x=(event.clientX-bounds.left)/bounds.width*W
      const y=(event.clientY-bounds.top)/bounds.height*H
      const dx=(x-W/2)/6
      const dz=(y-118)/5
      if(Math.abs(dx)>0.8||Math.abs(dz)>0.8)move(clamp(dx,-2.5,2.5),clamp(dz,-2,2))
    }
    window.addEventListener('keydown',onKeyDown)
    canvas.addEventListener('pointerdown',onPointer)
    const animate=()=>{if(disposed)return;draw();raf=requestAnimationFrame(animate)}
    animate()
    return ()=>{disposed=true;cancelAnimationFrame(raf);window.removeEventListener('keydown',onKeyDown);canvas.removeEventListener('pointerdown',onPointer);movePlayerRef.current=()=>{}}
  },[sceneName,interactive,onPositionChange])

  return <div className="viewport camera-composite">
    <FirstPersonView sceneName={sceneName} worldTime={worldTime} inventory={playerInventory} rightArm={rightArm} playerPosition={initialPosition} facing={facing} npcs={npcRef.current}/>
    <div className="cinematic-panel">
      <canvas className="main-world-canvas" ref={canvasRef} width={960} height={540} aria-label="Rotating cinematic 2D pixel-art world view" />
      <div className="camera-hud"><span>CINEMATIC WORLD VIEW</span><span>{interactive?'LIVE CAMERA':'SCENE VIEW'}</span></div>
    </div>
  </div>
}
function FirstPersonView({ sceneName, worldTime, inventory, rightArm, playerPosition, facing, npcs }: { sceneName: string; worldTime: string; inventory: string[]; rightArm: boolean; playerPosition:{x:number;z:number}; facing:{x:number;z:number}; npcs:NPCState[] }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas=ref.current,ctx=canvas?.getContext('2d')
    if(!canvas||!ctx)return
    const W=64,H=180
    const PIXEL_SCALE=3
    ctx.imageSmoothingEnabled=false
    const r=(x:number,y:number,w:number,h:number,color:string)=>{ctx.fillStyle=color;ctx.fillRect(Math.round(x*PIXEL_SCALE),Math.round(y*PIXEL_SCALE),Math.max(1,Math.round(w*PIXEL_SCALE)),Math.max(1,Math.round(h*PIXEL_SCALE)))}
    const p=(pts:number[][],color:string)=>{ctx.fillStyle=color;ctx.beginPath();ctx.moveTo(pts[0][0]*PIXEL_SCALE,pts[0][1]*PIXEL_SCALE);pts.slice(1).forEach(([x,y])=>ctx.lineTo(x*PIXEL_SCALE,y*PIXEL_SCALE));ctx.closePath();ctx.fill()}
    const underground=sceneName==='lower-passage'||sceneName==='deep-chamber'
    const quarry=sceneName==='quarry'
    const road=sceneName==='road'
    const hour=Number(worldTime.slice(0,2))
    const night=hour>=21||hour<5,twilight=!night&&(hour<7||hour>=20)
    const sky=underground?'#202a39':night?'#536f83':twilight?'#d2a875':quarry?'#a6a095':'#82b8d0'
    r(0,0,W,H,sky)
    if(!underground){
      // Match the current location: distant ridges, the clearing's tree line,
      // and the same road/quarry palette seen by the cinematic camera.
      if(!night){r(47,18,6,6,twilight?'#e8c18d':'#fff0b3');r(48,16,3,2,'#fff7d5')}
      p([[0,78],[7,55],[14,68],[23,37],[31,65],[40,43],[50,69],[58,50],[64,65],[64,112],[0,112]],quarry?'#5e5961':'#66859a')
      p([[0,91],[10,69],[18,82],[29,59],[38,82],[49,61],[57,82],[64,69],[64,122],[0,122]],quarry?'#77716b':'#729b62')
      if(quarry){
        // Tall broken quarry pillars frame the same open stone basin.
        p([[0,122],[0,69],[8,63],[12,122]],'#716a65');p([[53,122],[55,58],[64,64],[64,122]],'#5f5c5b')
        r(5,73,4,3,'#a79c8d');r(56,69,4,3,'#aaa092')
      }else{
        // Close tree trunks and layered canopies create actual first-person depth.
        p([[0,120],[0,70],[7,61],[13,71],[16,120]],'#65482f')
        p([[0,73],[0,39],[8,27],[18,42],[18,79],[10,66]],'#214b38')
        p([[49,120],[50,69],[57,57],[64,65],[64,120]],'#65482f')
        p([[45,78],[46,40],[56,26],[64,39],[64,81],[55,66]],'#214b38')
        p([[8,120],[13,87],[20,78],[26,92],[28,120]],'#397044')
        p([[38,120],[42,91],[49,80],[54,92],[56,120]],'#397044')
      }
      // The road and shack are landmarks in the same clearing, not a separate scene.
      p([[0,122],[64,122],[64,180],[0,180]],quarry?'#92816a':'#6b984e')
      if(!quarry){
        p([[23,180],[43,180],[36,122],[31,105],[28,105],[26,122]],'#a58a62')
        p([[27,180],[39,180],[34,124],[31,110],[30,110],[29,124]],'#c5a777')
        // Shack sits ahead-left in the clearing.
        p([[1,116],[7,104],[16,115],[16,128],[2,128]],'#a77b52')
        p([[0,105],[8,96],[18,105],[15,109],[8,101],[3,110]],'#754638')
        r(7,115,4,12,'#49382d')
      }
      for(let i=0;i<28;i++){const x=(i*19+3)%W,y=125+(i*17)%52;r(x,y,1+(i%2),2,i%3?'#88ad59':'#d0c477')}
    }else{
      // Underground view shares the chamber palette and the blue-lit passage.
      p([[0,0],[10,0],[17,24],[24,18],[32,43],[41,20],[52,35],[64,10],[64,180],[0,180]],'#202a39')
      p([[0,112],[64,112],[64,180],[0,180]],'#535963')
      p([[0,65],[9,50],[15,63],[15,126],[0,126]],'#353d4d')
      p([[52,48],[64,58],[64,130],[53,126]],'#353d4d')
      p([[17,180],[47,180],[39,112],[25,112]],'#303747')
      p([[24,112],[40,112],[37,91],[27,91]],'#416b91')
      r(29,82,6,17,'#a5d5f1');r(25,87,14,2,'#6da6cf')
      for(let i=0;i<8;i++){r((i*13+5)%64,48+(i*19)%55,2,3,'#6a9ed0')}
    }
    // Render actual nearby residents in the first-person sightline using their live world coordinates.
    // Forward/side projection keeps them in the same place as the simulation, not as decorative scenery.
    const rightX=-facing.z,rightZ=facing.x
    for(const npc of npcs){
      const dx=npc.x-playerPosition.x,dz=npc.z-playerPosition.z
      const forward=dx*facing.x+dz*facing.z
      const side=dx*rightX+dz*rightZ
      if(forward<1||Math.abs(side)>forward*0.95+1)continue
      const sx=32+(side/Math.max(1,forward))*24
      const sy=105-Math.min(40,forward*2.7)
      const scale=Math.max(.42,Math.min(1.25,7/(forward+1)))
      const color=npc.id==='mara-venn'?'#76516d':npc.id==='derren-holt'?'#8b493b':'#347044'
      // Farther characters shrink toward the horizon; their silhouettes remain pixel crisp.
      r(sx-3*scale,sy-8*scale,6*scale,6*scale,npc.id==='old-bramble'?'#54864b':'#c99b7b')
      r(sx-4*scale,sy-2*scale,8*scale,10*scale,color)
      r(sx-4*scale,sy+7*scale,3*scale,4*scale,'#493b32')
      r(sx+1*scale,sy+7*scale,3*scale,4*scale,'#493b32')
    }
    // A restrained center sightline and subtle pixel vignette.
    r(31,88,2,1,'rgba(244,232,205,.75)')
    r(0,0,W,3,'#20202b');r(0,H-3,W,3,'#20202b')
    r(0,0,3,H,'#20202b');r(W-3,0,3,H,'#20202b')
    // First-person hands and the actual starting equipment, anchored to the camera.
    const hasShield=inventory.some(item=>item.toLowerCase().includes('shield'))
    const weapon=inventory.find(item=>/knife|dagger|sword|staff|spear/i.test(item)) ?? (inventory.some(item=>item.toLowerCase().includes('spellbook'))?'spellbook':'')
    if(rightArm){
      // Leather sleeve, forearm and hand on the weapon grip.
      p([[40,180],[64,180],[64,151],[57,145],[49,149],[45,161]],'#35536b')
      p([[47,180],[61,180],[60,157],[54,153],[50,160]],'#c49370')
      if(weapon==='hunting knife'||weapon==='dented dagger'||/sword|spear/i.test(weapon)){
        const blade=weapon.includes('knife')?'#c6d0cb':'#d8ded8'
        p([[53,158],[57,153],[59,118],[56,109],[54,119]],blade)
        r(52,151,8,3,'#805b38');r(54,155,5,4,'#4b382d')
        r(55,116,2,26,'#eef0df')
      }else if(weapon==='staff'){
        p([[51,177],[55,177],[43,105],[40,105]],'#805a39');r(39,99,6,7,'#9b7950')
      }else if(weapon==='spellbook'){
        p([[48,161],[63,151],[64,168],[53,177]],'#624c72');p([[50,160],[61,154],[63,165],[53,171]],'#d6c49c');r(55,160,2,8,'#806342')
      }
    }
    if(hasShield){
      // Shield and left forearm are visible together in the player's left hand.
      p([[0,150],[15,143],[24,151],[21,180],[0,180]],'#35536b')
      p([[0,155],[17,148],[21,174],[0,180]],'#805b38')
      p([[2,154],[15,150],[18,171],[3,176]],'#9a754c')
      p([[8,155],[13,154],[15,167],[10,171]],'#c8ad78')
    }else{
      p([[0,180],[20,180],[18,161],[11,153],[5,157]],'#35536b')
      p([[5,180],[16,180],[15,165],[10,160],[6,164]],'#c49370')
    }
  },[sceneName,worldTime,inventory.join('|'),rightArm,playerPosition.x,playerPosition.z,facing.x,facing.z,npcs])
  return <div className="first-person-panel"><canvas ref={ref} width={192} height={540} aria-label="First-person view of the current location with the player's hands and equipped weapon visible"/></div>
}

function Portrait() { return <div className="portrait"><i/><i/><i/></div> }

export default function App() {
  const [screen, setScreen] = useState<'title'|'create'|'game'|'settings'>('title')
  const [name, setName] = useState('Wanderer')
  const [background, setBackground] = useState('Wanderer')
  const [motivation, setMotivation] = useState('Find my own path')
  const [world, setWorld] = useState<GameState|null>(null)
  const [input, setInput] = useState('')
  const [message, setMessage] = useState('Oh, good. You’re awake.\nI was starting to think you were dead.')
  const [prompt, setPrompt] = useState('The bush is watching you from beside the broken shack. What do you do?')
  const [notice, setNotice] = useState('')
  const [saved, setSaved] = useState(false)
  const lastWorldTickRef = useRef(Date.now())
  const canContinue = useMemo(() => { try { return !!(localStorage.getItem(SAVE_KEY) || LEGACY_SAVE_KEYS.map(key => localStorage.getItem(key)).find(Boolean)) } catch { return false } }, [screen])
  const start = () => {
    setWorld(createWorld(name, background, motivation))
    setMessage('Oh, good. You’re awake.\nI was starting to think you were dead.')
    setPrompt(`Your reason for traveling: ${motivation}. The bush is watching you from beside the broken shack. What do you do?`)
    setInput(''); setNotice(''); setScreen('game')
  }
  const continueGame = () => {
    try {
      const raw = localStorage.getItem(SAVE_KEY) || LEGACY_SAVE_KEYS.map(key => localStorage.getItem(key)).find(Boolean)
      if (raw) {
        const d = JSON.parse(raw)
        const migrated = migrateWorldState(d.world ?? {})
        const offlineMinutes = d.savedAt ? Math.max(0, Math.floor((Date.now() - d.savedAt) / 10000)) : 0
        setWorld(advanceWorldTime(migrated, Math.min(10080, offlineMinutes)))
        setMessage(d.message ?? 'The world settles around you.')
        setPrompt(d.prompt ?? 'What do you do next?')
        setScreen('game')
      }
    } catch { setNotice('Save could not be loaded.') }
  }
  const save = () => {
    if (!world) return
    localStorage.setItem(SAVE_KEY, JSON.stringify({ version: 4, savedAt: Date.now(), world, message, prompt }))
    setSaved(true)
    window.setTimeout(() => setSaved(false), 1600)
  }
  useEffect(() => {
    if (screen !== 'game') return
    lastWorldTickRef.current = Date.now()
    const tick = window.setInterval(() => {
      const now = Date.now()
      const elapsedMinutes = Math.floor((now - lastWorldTickRef.current) / 10000)
      if (elapsedMinutes > 0) {
        lastWorldTickRef.current += elapsedMinutes * 10000
        setWorld(current => current ? advanceWorldTime(current, elapsedMinutes) : current)
      }
    }, 1000)
    return () => window.clearInterval(tick)
  }, [screen])

  useEffect(() => {
    if (!world) return
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify({ version: 4, savedAt: Date.now(), world, message, prompt }))
    } catch {
      setNotice('AUTO-SAVE UNAVAILABLE')
    }
  }, [world, message, prompt])

  const submit = () => {
    if (!world || !input.trim()) return
    const result = resolveScenario(input, world)
    if (result.accepted) {
      result.state.history.push(input.trim())
      const minutes = /rest|sleep|catch my breath/i.test(input) ? 120 : /leave|head|travel|walk|go to|follow|take the road/i.test(input) ? 45 : 5
      setWorld(advanceWorldTime(result.state, minutes))
    } else {
      setWorld(result.state)
    } setMessage(result.message); setPrompt(result.prompt)
    setNotice(result.accepted ? 'SCENARIO ACCEPTED' : 'SCENARIO REJECTED')
    setInput('')
  }
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && screen === 'game') setScreen('title')
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && screen === 'game') { e.preventDefault(); save() }
    }
    window.addEventListener('keydown', fn)
    return () => window.removeEventListener('keydown', fn)
  }, [screen, world, message, prompt])
  if (screen === 'title') return <main className="title-shell"><div className="stars">✦　 ·　 ✧　 ·　 ✦</div><p className="eyebrow">A LIVING WORLD / A PERSONAL STORY</p><h1>WAYWARD<br/><span>WORLD</span></h1><p className="tagline">The world does not wait for you.</p><div className="title-art"><TitleArt/></div><nav className="title-menu"><button onClick={() => setScreen('create')}>NEW GAME <b>▶</b></button><button disabled={!canContinue} onClick={continueGame}>CONTINUE <b>↵</b></button><button onClick={() => setScreen('settings')}>SETTINGS</button></nav><small>2D PIXEL WORLD · A LIVING MEDIEVAL FRONTIER</small></main>
  if (screen === 'settings') return <main className="title-shell"><p className="eyebrow">CONFIGURATION</p><h2>SETTINGS</h2><p className="tagline">Your journey is stored locally in this browser.</p><button className="primary" onClick={() => setScreen('title')}>BACK</button></main>
  if (screen === 'create') return <main className="title-shell create-shell"><p className="eyebrow">BEFORE THE WORLD BEGINS</p><h2>WHO ARE YOU?</h2><label>NAME<input value={name} maxLength={22} onChange={e => setName(e.target.value)}/></label><label>BACKGROUND<select value={background} onChange={e => setBackground(e.target.value)}><option>Wanderer</option><option>Soldier</option><option>Apprentice</option></select></label><label>PERSONAL MOTIVATION<select value={motivation} onChange={e => setMotivation(e.target.value)}><option>Find my own path</option><option>Find someone I lost</option><option>Pay an old debt</option><option>Discover the truth behind strange lights</option><option>Leave my old life behind</option></select></label><div className="kit"><b>STARTING KIT</b><p>{background === 'Soldier' ? 'Wooden shield · Dented dagger · Waterskin' : background === 'Apprentice' ? 'Spellbook · Herb pouch · Waterskin' : 'Hunting knife · Flint · Waterskin'}</p><p className="muted">{background === 'Soldier' ? 'Shield training and swordplay' : background === 'Apprentice' ? 'Minor magic and herbalism' : 'Tracking and foraging'}</p></div><div className="actions"><button onClick={() => setScreen('title')}>BACK</button><button className="primary" onClick={start}>BEGIN STORY</button></div></main>
  if (!world) return null
  return <main className="game-shell"><header className="topline"><span className="brand">WAYWARD <b>WORLD</b></span><span className="chapter">A WORLD THAT DOESN’T WAIT</span><span className="clock">✦ {world.time}</span></header><section className="world-frame frame"><div className="frame-label"><span>LOCATION / {world.player.location.toUpperCase()}</span><span>DAY {String(world.day).padStart(2, '0')}</span></div><WorldView sceneName={world.scene} interactive initialPosition={{x:world.player.x,z:world.player.z}} npcs={world.npcs} worldTime={world.time} playerInventory={world.player.inventory} rightArm={world.player.rightArm} onPositionChange={(x,z)=>setWorld(current=>current?{...current,player:{...current.player,x,z}}:current)}/><div className="scene-caption"><span>{world.scene === 'road' ? 'THE EASTBOUND TRACK' : world.scene === 'quarry' ? 'THE OLD QUARRY' : world.scene === 'lower-passage' ? 'THE LOWER PASSAGE' : world.scene === 'deep-chamber' ? 'THE DEEP CHAMBER' : 'THE CLEARING'}</span><span>WASD / ARROWS MOVE · PAD ON MOBILE</span></div></section><section className="dialogue-frame frame"><div className="dialogue-heading"><span className="speaker">THE BUSH</span><span className="speaker-note">{world.player.name.toUpperCase()} · {world.player.health}/{world.player.maxHealth} HP</span></div><div className="dialogue-content"><Portrait/><div className="dialogue-main"><p className="speech">{message}</p><div className="rule"/><p className="action-prompt">{prompt}</p><textarea value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() } }} placeholder="Describe your scenario..." maxLength={320} rows={3}/><div className="input-meta"><span>{input.length}/320 · ENTER TO SUBMIT</span><button onClick={submit} disabled={!input.trim()}>SUBMIT SCENARIO ▶</button></div>{notice && <p className={notice === 'SCENARIO ACCEPTED' ? 'good' : 'bad'}>{notice}</p>}</div></div><div className="dialogue-footer"><span>ENTER SUBMIT · SHIFT+ENTER NEW LINE</span><span>THE WORLD REMEMBERS</span></div></section><section className="faction-frame frame"><div className="journal-title"><span>FACTION STANDING</span><span>REPUTATION</span></div><div className="faction-grid">{world.factions.map(faction=><div key={faction.id}><span>{faction.name}</span><b>{faction.standing>0?'+':''}{faction.standing}</b></div>)}</div></section><section className="npc-frame frame"><div className="journal-title"><span>WORLD RESIDENTS</span><span>AUTONOMOUS ACTIVITY</span></div><div className="npc-grid">{world.npcs.map(npc=><article key={npc.id}><div className="npc-heading"><b>{npc.name}</b><span>{npc.mood}</span></div><p>{npc.activity}</p><small>GOAL · {npc.goal}</small>{npc.goalProgress !== undefined && <small>PURSUIT · {Math.round(npc.goalProgress)}%</small>}{npc.needs && <div className="npc-energy"><span>ENERGY</span><b>{Math.round(npc.needs.energy)}%</b><i><em style={{width:npc.needs.energy+'%'}} /></i></div>}</article>)}</div></section><section className="events-frame frame"><div className="journal-title"><span>WORLD ACTIVITY</span><span>LAST {Math.min(3,world.events.length)} EVENTS</span></div>{world.events.length ? <ul>{world.events.slice(0,3).map(event=><li key={event.id}><time>DAY {event.day} · {event.time}</time>{event.description}</li>)}</ul> : <p>The world is quiet for now.</p>}</section><section className="journal-frame frame"><div className="journal-title"><span>FIELD JOURNAL</span><span>{world.history.length} ENTRIES</span></div>{world.flags.includes('mara_brother_lead') && !world.flags.includes('returned_scarf') && <div className="journal-lead"><b>LEAD / TOMAS VENN</b><span>Last seen at the old quarry. Look for a blue scarf and strange lights.</span></div>}{world.flags.includes('found_blue_scarf') && !world.flags.includes('returned_scarf') && <div className="journal-lead"><b>ITEM FOUND / TOMAS'S SCARF</b><span>Return the blue scarf to Mara near the eastbound track.</span></div>}{world.flags.includes('returned_scarf') && <div className="journal-lead"><b>COMPLETED / MARA VENN</b><span>You returned Tomas's scarf. Mara will remember what you did.</span></div>}{world.flags.includes('mara_helped') && <div className="journal-lead"><b>COMMITMENT / MARA VENN</b><span>You offered to help find her missing brother.</span></div>}{world.flags.includes('bramble_drag_marks_clue') && <div className="journal-lead"><b>RUMOR / THE OLD ROAD</b><span>Three people passed before the rain. Two carried a stretcher; the third kept looking toward the quarry.</span></div>}{world.flags.includes('studied_quarry_light') && <div className="journal-lead"><b>DISCOVERY / BLUE GLASS</b><span>A strange light collapsed into a humming blue fragment between the quarry pillars.</span></div>}{world.flags.includes('derren_tomas_clue') && <div className="journal-lead"><b>LEAD / LOWER PASSAGE</b><span>Derren saw Tomas enter the lower passage. Something heavy sealed it afterward.</span></div>}{world.flags.includes('derren_light_clue') && <div className="journal-lead"><b>RUMOR / THE QUARRY LIGHTS</b><span>The lights began after a storm. The pillars ring when they move, and the ground shifts beneath them.</span></div>}{world.flags.includes('derren_helped') && <div className="journal-lead"><b>COMMITMENT / DERREN HOLT</b><span>You offered to help repair the winch beside the north wall.</span></div>}{world.flags.includes('derren_winch_hint') && !world.flags.includes('winch_repaired') && <div className="journal-lead"><b>OBJECTIVE / QUARRY WINCH</b><span>Clear the jammed gear and turn the wheel to open the lower passage.</span></div>}{world.flags.includes('winch_repaired') && <div className="journal-lead"><b>OPEN / LOWER PASSAGE</b><span>The quarry slab has shifted. A narrow stair descends beneath the stones.</span></div>}{world.flags.includes('found_tomas_note') && <div className="journal-lead"><b>DISCOVERY / TOMAS'S NOTE</b><span>Tomas left a message. He went deeper, following the strange lights. He may still be alive.</span></div>}{world.flags.includes('stone_door_open') && <div className="journal-lead"><b>OPEN / RUNE DOOR</b><span>The blue glass fragment unlocked a sealed door beneath the quarry.</span></div>}{world.flags.includes('found_ancient_tablet') && <div className="journal-lead"><b>DISCOVERY / ANCIENT TABLET</b><span>The tablet maps underground passages extending far beyond the quarry.</span></div>}{world.history.length ? <ol>{world.history.slice(-5).reverse().map((entry,index)=><li key={`${world.history.length-index}-${entry}`}>{entry}</li>)}</ol> : <p>No entries yet. Your actions will be recorded here.</p>}</section><section className="status-strip"><div><span>BACKGROUND</span><b>{world.player.background}</b></div><div><span>PERSONAL MOTIVE</span><b>{world.player.motivation}</b></div><div><span>NEARBY</span><b>{world.npcs.filter(npc=>Math.hypot(world.player.x-npc.x,world.player.z-npc.z)<3).map(npc=>`${npc.name} (${npc.mood})`).join(' · ') || 'NONE'}</b></div><div><span>RIGHT ARM</span><b>{world.player.rightArm ? 'INTACT' : 'MISSING'}</b></div><div><span>INVENTORY</span><b>{world.player.inventory.join(' · ')}</b></div><button onClick={save}>{saved ? 'SAVED ✓' : 'SAVE GAME'}</button><button onClick={() => setScreen('title')}>MENU</button></section><footer className="bottomline"><span>BUILD 0.7.1 / LIVING WORLD</span><span>{world.player.skills.join(' · ').toUpperCase()}</span></footer></main>
}
