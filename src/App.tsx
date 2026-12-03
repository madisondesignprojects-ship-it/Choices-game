import { useEffect, useMemo, useRef, useState } from 'react'
import type * as ThreeTypes from 'three'
import { advanceWorldTime, createWorld, migrateWorldState, resolveScenario, type GameState, type NPCState } from './engine'

const SAVE_KEY = 'wayward-world-save-v4'
const LEGACY_SAVE_KEYS = ['wayward-world-save-v3', 'wayward-world-save-v2']
const CAMERA_MODES = ['THIRD PERSON', 'FIRST PERSON', 'CINEMATIC ORBIT'] as const

function TitleArt() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const w = 320, h = 180
    ctx.imageSmoothingEnabled = false
    const rect = (x:number,y:number,width:number,height:number,color:string) => { ctx.fillStyle=color; ctx.fillRect(x,y,width,height) }
    const polygon = (points:number[][],color:string) => { ctx.fillStyle=color; ctx.beginPath(); ctx.moveTo(points[0][0],points[0][1]); points.slice(1).forEach(([x,y])=>ctx.lineTo(x,y)); ctx.closePath(); ctx.fill() }
    const sky = ctx.createLinearGradient(0,0,0,h); sky.addColorStop(0,'#202b49'); sky.addColorStop(.58,'#66536a'); sky.addColorStop(1,'#d18a69'); ctx.fillStyle=sky; ctx.fillRect(0,0,w,h)
    for(let i=0;i<45;i++){const x=(i*71+19)%w,y=(i*37+11)%78;rect(x,y,i%5===0?2:1,1,i%3===0?'#f2d7b1':'#aebbd0')}
    rect(252,25,17,17,'#e8c99a');rect(255,22,11,3,'#f2d9b1');rect(257,42,7,2,'#c28e78')
    polygon([[0,105],[22,78],[38,91],[64,56],[85,84],[109,62],[133,93],[157,71],[184,99],[207,68],[235,95],[259,59],[284,88],[302,72],[320,101],[320,180],[0,180]],'#303953')
    polygon([[0,121],[34,91],[54,108],[81,78],[105,109],[134,88],[162,118],[190,90],[218,119],[246,84],[275,111],[299,90],[320,112],[320,180],[0,180]],'#39465a')
    polygon([[0,132],[320,116],[320,180],[0,180]],'#293d3c')
    // Deep forest silhouettes, each tree built from stepped pixel clusters.
    for(let i=0;i<17;i++){const x=i*21-8,base=144+(i%3)*5,scale=1+(i%4)*.12;rect(x+7,base-24,5,27,'#493b39');rect(x+1,base-39,17,17,'#183b35');rect(x-3,base-31,25,15,'#214b3c');rect(x+3,base-48,13,14,'#2d6044');rect(x+7,base-54,6,8,'#47784c');rect(x+2,base-38,5,4,'#73975a');rect(x+16,base-30,4,4,'#719154');void scale}
    // Warm cabin and its timber roof.
    polygon([[38,120],[66,97],[95,119],[91,145],[40,145]],'#74513f')
    polygon([[32,120],[65,91],[101,119],[93,124],[65,105],[39,127]],'#453843')
    rect(46,122,12,22,'#302c35');rect(72,122,12,12,'#e8b77b');rect(75,125,6,7,'#f5d69a');rect(43,117,48,3,'#b17d59')
    // Winding path, with pixel highlights leading toward the light.
    polygon([[143,180],[184,180],[171,150],[181,132],[167,123],[153,142],[158,158]],'#9a795d')
    polygon([[151,180],[171,180],[164,157],[169,143],[162,137],[157,151]],'#c29a70')
    for(let i=0;i<8;i++){rect(155+(i%3)*5,145+i*4,2,1,'#e1bd8b')}
    // Lone traveler silhouette and lantern.
    rect(204,129,9,20,'#343342');rect(201,136,15,13,'#5b4b60');rect(204,119,9,10,'#c99b7b');rect(202,117,12,5,'#383342');rect(199,148,7,3,'#292b36');rect(210,148,7,3,'#292b36');rect(218,135,3,9,'#e5a85f');rect(217,132,5,4,'#f4d39a')
    // Foreground grass and a vignette in hard pixel steps.
    for(let i=0;i<90;i++){const x=(i*43+13)%w,y=151+(i*17)%29;rect(x,y,2,2,i%2?'#40533d':'#5a6444')}
    rect(0,174,w,6,'#1b2830'); rect(0,0,w,3,'#172033'); rect(0,0,3,h,'#172033'); rect(w-3,0,3,h,'#172033')
  },[])
  return <canvas ref={ref} width={320} height={180} aria-label="Pixel-art mountain settlement at dusk" />
}

function WorldView({ sceneName, interactive = false, initialPosition = { x: 0, z: 3 }, npcs, worldTime = '18:00', onPositionChange }: { sceneName: string; interactive?: boolean; initialPosition?: { x: number; z: number }; npcs?: NPCState[]; worldTime?: string; onPositionChange?: (x: number, z: number) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const firstPreviewRef = useRef<HTMLCanvasElement>(null)
  const secondPreviewRef = useRef<HTMLCanvasElement>(null)
  const maraPositionRef = useRef({ x: 1.5, z: -7.2 })
  const derrenPositionRef = useRef({ x: -4, z: -3.2 })
  const playerPositionRef = useRef(initialPosition)
  const worldTimeRef = useRef(worldTime)
  worldTimeRef.current = worldTime
  const mara = npcs?.find(person => person.id === 'mara-venn')
  const derren = npcs?.find(person => person.id === 'derren-holt')
  maraPositionRef.current = mara ? { x: mara.x, z: mara.z } : { x: 1.5, z: -7.2 }
  derrenPositionRef.current = derren ? { x: derren.x, z: derren.z } : { x: -4, z: -3.2 }
  playerPositionRef.current = initialPosition
  const [activeMode, setActiveMode] = useState(() => {
    const saved = Number(window.localStorage.getItem('wayward-world-camera-v1'))
    return Number.isInteger(saved) && saved >= 0 && saved < 3 ? saved : 0
  })
  const activeModeRef = useRef(activeMode)
  activeModeRef.current = activeMode
  const movePlayerRef = useRef<(x: number, z: number) => void>(() => {})

  useEffect(() => {
    window.localStorage.setItem('wayward-world-camera-v1', String(activeMode))
  }, [activeMode])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let cancelled = false
    let cleanup = () => {}
    void import('three').then(THREE => {
      if (cancelled) return
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' })
    renderer.setPixelRatio(1)
    renderer.setSize(320, 180, false)
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.BasicShadowMap
    const previewCanvases = [firstPreviewRef.current, secondPreviewRef.current]
    const previewRenderers = previewCanvases.map(previewCanvas => {
      if (!previewCanvas) throw new Error('Camera preview canvas is unavailable')
      const previewRenderer = new THREE.WebGLRenderer({ canvas: previewCanvas, antialias: false, alpha: false, powerPreference: 'low-power' })
      previewRenderer.setPixelRatio(1)
      previewRenderer.setSize(160, 90, false)
      previewRenderer.outputColorSpace = THREE.SRGBColorSpace
      previewRenderer.shadowMap.enabled = false
      return previewRenderer
    })

    const world = new THREE.Scene()
    world.background = new THREE.Color(sceneName === 'lower-passage' || sceneName === 'deep-chamber' ? '#0d111d' : sceneName === 'road' ? '#171d2b' : sceneName === 'quarry' ? '#171a2a' : '#252b3b')
    world.fog = new THREE.Fog(sceneName === 'lower-passage' || sceneName === 'deep-chamber' ? '#111827' : sceneName === 'road' ? '#252b3b' : sceneName === 'quarry' ? '#292c3c' : '#34384a', 13, 34)
    const cameras = [0, 1, 2].map(() => new THREE.OrthographicCamera(-10, 10, 5.625, -5.625, 0.1, 100))
    const cameraScratch = cameras.map(() => ({
      target: new THREE.Vector3(),
      desired: new THREE.Vector3(),
      look: new THREE.Vector3(),
    }))
    const hemi = new THREE.HemisphereLight('#b8c7d4', '#394333', 2.0)
    world.add(hemi)
    const sun = new THREE.DirectionalLight('#f3c99a', 2.1)
    sun.position.set(-7, 12, 5)
    sun.castShadow = true
    world.add(sun)

    const pixelTextures = new Map<string, ThreeTypes.CanvasTexture>()
    const mat = (color: string, _roughness = 1) => {
      let texture = pixelTextures.get(color)
      if (!texture) {
        const tile = document.createElement('canvas')
        tile.width = 16
        tile.height = 16
        const ctx = tile.getContext('2d')
        if (ctx) {
          ctx.fillStyle = color
          ctx.fillRect(0, 0, 16, 16)
          const raw = Number.parseInt(color.replace('#', ''), 16)
          let seed = (raw ^ 0x9e3779b9) >>> 0
          const next = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 }
          const channel = (shift: number) => (raw >> shift) & 255
          const shade = (amount: number) => '#' + [16, 8, 0].map(shift => Math.max(0, Math.min(255, channel(shift) + amount)).toString(16).padStart(2, '0')).join('')
          for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
            const n = next()
            if (n > 0.76) { ctx.fillStyle = shade(n > 0.94 ? 34 : 17); ctx.fillRect(x, y, 1, 1) }
            else if (n < 0.12) { ctx.fillStyle = shade(-24); ctx.fillRect(x, y, 1, 1) }
          }
          // Deliberate clustered pixels give surfaces a hand-dithered SNES texture.
          for (let i = 0; i < 5; i++) {
            const x = Math.floor(next() * 15), y = Math.floor(next() * 15)
            ctx.fillStyle = shade(-30)
            ctx.fillRect(x, y, 2, 1)
          }
        }
        texture = new THREE.CanvasTexture(tile)
        texture.magFilter = THREE.NearestFilter
        texture.minFilter = THREE.NearestFilter
        texture.generateMipmaps = false
        pixelTextures.set(color, texture)
      }
      return new THREE.MeshLambertMaterial({ map: texture, color: '#ffffff', flatShading: true })
    }
    const makeGroundMaterial = (base: string, colors: string[]) => {
      const tile = document.createElement('canvas')
      tile.width = 64
      tile.height = 64
      const ctx = tile.getContext('2d')!
      ctx.fillStyle = base
      ctx.fillRect(0, 0, 64, 64)
      // Repeating hand-placed pixel clusters: textured, readable ground rather than static noise.
      for (let i = 0; i < 34; i++) {
        const x = (i * 19 + (i % 4) * 7) % 60
        const y = (i * 29 + (i % 5) * 3) % 60
        ctx.fillStyle = colors[i % colors.length]
        ctx.fillRect(x, y, 2 + (i % 3), 1 + (i % 2))
        if (i % 3 === 0) ctx.fillRect(x + 2, y + 1, 2, 1)
      }
      if (sceneName === 'clearing' || sceneName === 'road') {
        for (let i = 0; i < 12; i++) {
          const x = (i * 23 + 5) % 58, y = (i * 17 + 9) % 58
          ctx.fillStyle = '#82905a'; ctx.fillRect(x, y, 1, 3)
          ctx.fillRect(x - 1, y + 1, 3, 1)
        }
      }
      const texture = new THREE.CanvasTexture(tile)
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping
      texture.repeat.set(12, 12)
      texture.magFilter = THREE.NearestFilter
      texture.minFilter = THREE.NearestFilter
      texture.generateMipmaps = false
      spriteTextures.push(texture)
      return new THREE.MeshLambertMaterial({ map: texture, color: '#ffffff' })
    }
    const groundMat = sceneName === 'quarry'
      ? makeGroundMaterial('#494751', ['#5b5860', '#393946', '#6a6264', '#55515d'])
      : sceneName === 'lower-passage' || sceneName === 'deep-chamber'
        ? makeGroundMaterial('#242633', ['#303648', '#1c2433', '#414052', '#303044'])
        : makeGroundMaterial('#344b3c', ['#405b42', '#263f37', '#536746', '#30483a'])
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), groundMat)
    ground.rotation.x = -Math.PI / 2
    ground.position.y = -0.08
    ground.receiveShadow = true
    world.add(ground)

    const path = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 34), mat('#8a765b'))
    path.rotation.x = -Math.PI / 2
    path.position.set(0, -0.045, -7)
    path.visible = sceneName !== 'quarry' && sceneName !== 'lower-passage' && sceneName !== 'deep-chamber'
    world.add(path)

    const addBox = (x: number, y: number, z: number, sx: number, sy: number, sz: number, material: ThreeTypes.Material, rotation = 0) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), material)
      mesh.position.set(x, y, z)
      mesh.rotation.y = rotation
      mesh.castShadow = true
      mesh.receiveShadow = true
      world.add(mesh)
      return mesh
    }
    // Hand-authored low-resolution sprites: the simulation stays 3D, while its
    // visible world uses illustrated pixel-art silhouettes instead of primitive meshes.
    const spriteTextures: ThreeTypes.CanvasTexture[] = []
    const makePixelSprite = (kind: 'tree' | 'house' | 'bush' | 'signpost' | 'player' | 'traveler' | 'mountains' | 'quarry-rock' | 'pillar' | 'winch' | 'cave-wall' | 'door' | 'altar' | 'crystal' | 'keeper' | 'sky' | 'lantern-glow') => {
      const canvas = document.createElement('canvas')
      canvas.width = 96
      canvas.height = 96
      const ctx = canvas.getContext('2d')!
      ctx.scale(1.5, 1.5)
      const px = (x: number, y: number, w: number, h: number, color: string) => {
        ctx.fillStyle = color
        ctx.fillRect(x, y, w, h)
      }
      if (kind === 'sky') {
        const gradient = ctx.createLinearGradient(0, 0, 0, 64)
        gradient.addColorStop(0, '#242d4b'); gradient.addColorStop(0.52, '#6a6178'); gradient.addColorStop(1, '#d29a76')
        ctx.fillStyle = gradient; ctx.fillRect(0, 0, 64, 64)
        for (let i = 0; i < 26; i++) { const x = (i * 23 + 7) % 64, y = (i * 13 + 3) % 34; px(x, y, i % 4 === 0 ? 2 : 1, 1, i % 3 ? '#e4c9aa' : '#b8c5d5') }
        px(45, 10, 5, 5, '#f2d5a4'); px(46, 9, 3, 1, '#f2d5a4')
      } else if (kind === 'lantern-glow') {
        for (let r = 20; r > 0; r -= 4) { ctx.globalAlpha = 0.07 + (20-r)*0.004; ctx.fillStyle = '#ffca7c'; ctx.beginPath(); ctx.arc(32, 32, r, 0, Math.PI*2); ctx.fill() }
        ctx.globalAlpha = 1; px(28, 27, 8, 12, '#ffcf82'); px(30, 25, 4, 2, '#fff0c5')
      } else if (kind === 'keeper') {
        // Distinct, hand-clustered guard silhouette: iron helm, rust-red tabard, shield and bright trim.
        px(17, 54, 13, 8, '#282632'); px(36, 54, 13, 8, '#282632')
        px(19, 58, 13, 4, '#8c674e'); px(35, 58, 13, 4, '#8c674e')
        px(18, 29, 29, 29, '#6b3940'); px(14, 34, 9, 19, '#4a343e'); px(43, 33, 8, 20, '#4a343e')
        px(19, 31, 26, 5, '#b17b58'); px(23, 37, 18, 4, '#d2ad76')
        px(22, 11, 21, 21, '#bd9274'); px(18, 9, 29, 12, '#777e8c')
        px(14, 15, 36, 6, '#555d70'); px(24, 17, 16, 4, '#d2c5a5')
        px(28, 22, 3, 3, '#272d3a'); px(37, 22, 3, 3, '#272d3a')
        px(47, 34, 12, 25, '#74513e'); px(45, 31, 15, 5, '#c39a65')
        px(50, 39, 6, 13, '#b88d5a'); px(52, 39, 2, 13, '#e0c18a')
        px(12, 53, 39, 5, '#383340')
      } else if (kind === 'mountains') {
        px(0, 35, 64, 29, '#202b43');
        px(0, 42, 64, 22, '#263a49');
        px(0, 34, 8, 9, '#3a4262'); px(8, 25, 8, 18, '#3a4262'); px(16, 34, 8, 9, '#3a4262');
        px(20, 28, 10, 15, '#42466b'); px(30, 17, 10, 26, '#4c4a78'); px(40, 29, 9, 14, '#41466a');
        px(48, 23, 8, 20, '#353f61'); px(56, 31, 8, 12, '#303d55');
        px(30, 17, 5, 5, '#8a79a8'); px(48, 23, 4, 4, '#796e9b');
        px(0, 49, 64, 15, '#172b34');
      } else if (kind === 'signpost') {
        // A crooked roadside marker with carved directional boards and moss-dark timber.
        px(29, 15, 7, 49, '#49372f'); px(31, 17, 3, 44, '#9a704b')
        px(10, 22, 47, 5, '#3c3033'); px(13, 18, 40, 5, '#a77b52')
        px(13, 25, 40, 5, '#76513e'); px(17, 20, 32, 2, '#d0a16b')
        px(14, 19, 4, 2, '#d8b47a'); px(48, 19, 4, 2, '#d8b47a')
        px(31, 31, 3, 18, '#684a37'); px(24, 49, 17, 5, '#624735')
        px(25, 54, 15, 4, '#3d3434'); px(28, 8, 9, 8, '#5d4637')
        px(29, 10, 7, 3, '#b58b5e'); px(20, 22, 3, 2, '#d7b77e')
        px(46, 26, 3, 2, '#d7b77e')
      } else if (kind === 'tree') {
        // Large clustered canopy with distinct light planes, shadow pockets and bark highlights.
        px(27, 34, 11, 30, '#49352f'); px(23, 42, 7, 20, '#76513a'); px(34, 45, 5, 15, '#5b4034')
        px(11, 22, 43, 29, '#193c35'); px(6, 28, 51, 21, '#214b3c')
        px(15, 13, 37, 25, '#2b5942'); px(21, 5, 25, 19, '#3b704a')
        px(27, 1, 13, 11, '#56834e'); px(9, 21, 13, 12, '#386d49')
        px(40, 17, 13, 12, '#326347'); px(17, 32, 12, 8, '#477e4d')
        px(35, 31, 13, 9, '#2c5c41'); px(10, 39, 12, 7, '#315d40')
        px(20, 12, 8, 6, '#82a75d'); px(38, 8, 7, 6, '#8caf61')
        px(8, 27, 6, 5, '#719755'); px(48, 26, 5, 6, '#6e9554')
        px(22, 26, 5, 4, '#9ab76a'); px(34, 21, 5, 4, '#80a75b')
        px(29, 40, 5, 3, '#a3b96d'); px(40, 38, 5, 4, '#477a4a')
        px(24, 50, 5, 10, '#392f2c'); px(36, 50, 4, 10, '#392f2c')
      } else if (kind === 'house') {
        px(7, 23, 50, 37, '#50382f'); px(12, 27, 40, 33, '#9a6848')
        px(5, 19, 54, 10, '#49363a'); px(12, 10, 40, 12, '#65464a')
        px(18, 4, 27, 9, '#765456'); px(9, 19, 7, 8, '#b07b58')
        px(22, 34, 14, 26, '#342b35'); px(39, 34, 9, 10, '#253c4b')
        px(41, 36, 5, 6, '#e0b66f'); px(14, 30, 5, 25, '#c08a5b')
        px(47, 24, 5, 32, '#684438'); px(19, 13, 8, 5, '#a16e59')
        // Roof shingles, timber framing, stone footing and warm window light.
        for (let row = 0; row < 4; row++) for (let col = 0; col < 6; col++) px(10 + col * 7, 12 + row * 3, 5, 2, (row + col) % 2 ? '#98706a' : '#b08068')
        px(8, 24, 48, 3, '#d0a071'); px(10, 56, 45, 4, '#3b3032')
        px(14, 29, 4, 25, '#6c493b'); px(49, 29, 4, 25, '#6c493b')
        px(39, 34, 10, 11, '#e4bd77'); px(41, 36, 6, 7, '#f4d99a')
        px(23, 36, 12, 24, '#2a2934'); px(27, 40, 4, 16, '#76513d')
        px(17, 47, 4, 7, '#d6a06a')
      } else if (kind === 'bush') {
        px(10, 34, 44, 22, '#244b37'); px(15, 24, 34, 19, '#356c43')
        px(23, 16, 20, 17, '#4a8950'); px(5, 39, 12, 12, '#2d5a3b')
        px(47, 37, 12, 14, '#2a583a'); px(17, 29, 7, 6, '#80a75a')
        px(36, 23, 8, 7, '#8db563'); px(22, 39, 5, 4, '#a0b96a')
        px(19, 35, 6, 7, '#f4e6c7'); px(39, 35, 6, 7, '#f4e6c7')
        px(21, 36, 3, 5, '#17202c'); px(41, 36, 3, 5, '#17202c')
      } else if (kind === 'quarry-rock') {
        px(4, 43, 56, 17, '#292b38'); px(8, 30, 48, 18, '#55515c')
        px(15, 20, 34, 18, '#77717a'); px(25, 11, 20, 15, '#89818a')
        px(13, 31, 9, 6, '#a39aa0'); px(39, 22, 9, 5, '#aaa0a2')
        px(20, 42, 12, 5, '#3d3c49'); px(45, 37, 9, 7, '#41404b')
      } else if (kind === 'pillar') {
        px(19, 5, 27, 55, '#343644'); px(14, 10, 37, 12, '#66616d')
        px(17, 19, 31, 8, '#817985'); px(20, 28, 25, 23, '#55515f')
        px(13, 53, 39, 8, '#292c3b'); px(23, 14, 6, 31, '#aaa0a4')
        px(39, 26, 4, 21, '#77717d')
      } else if (kind === 'winch') {
        px(8, 17, 7, 45, '#523b31'); px(49, 17, 7, 45, '#523b31')
        px(6, 13, 53, 7, '#9b704b'); px(12, 22, 40, 5, '#77523c')
        px(28, 24, 8, 27, '#777d83'); px(17, 29, 30, 5, '#a17b55')
        px(13, 31, 8, 20, '#b48a5d'); px(43, 31, 8, 20, '#b48a5d')
        px(20, 39, 25, 5, '#d0a46b'); px(30, 34, 5, 20, '#55443a')
      } else if (kind === 'cave-wall') {
        px(0, 0, 64, 64, '#171e2d'); px(0, 0, 64, 14, '#30394b')
        px(0, 14, 18, 17, '#252d3e'); px(20, 10, 18, 19, '#222b3b')
        px(40, 18, 24, 18, '#30384a'); px(7, 34, 22, 18, '#202839')
        px(34, 39, 30, 25, '#171f2f'); px(13, 18, 5, 20, '#596074')
        px(45, 29, 7, 18, '#596074')
      } else if (kind === 'door') {
        px(8, 5, 48, 57, '#252b3b'); px(13, 10, 38, 52, '#555968')
        px(18, 15, 28, 47, '#777783'); px(22, 20, 20, 42, '#424657')
        px(28, 31, 8, 9, '#5e9bd1'); px(30, 33, 4, 5, '#b2d8f4')
        px(10, 5, 44, 6, '#a39ca1'); px(10, 56, 44, 6, '#302f3e')
      } else if (kind === 'altar') {
        px(6, 39, 52, 18, '#383749'); px(11, 32, 42, 10, '#6c6678')
        px(16, 26, 32, 8, '#9690a0'); px(23, 21, 18, 8, '#5a596e')
        px(28, 9, 8, 13, '#72a5e5'); px(25, 7, 14, 4, '#b5d4f5')
        px(29, 3, 6, 5, '#e0edff')
      } else if (kind === 'crystal') {
        px(26, 4, 12, 12, '#c7e4ff'); px(17, 15, 30, 35, '#4d8fd1')
        px(23, 21, 17, 25, '#8fc4f0'); px(27, 16, 8, 27, '#d0eaff')
        px(20, 48, 25, 9, '#315c9d'); px(12, 55, 40, 4, '#243b68')
      } else {
        const traveler = kind === 'traveler'
        const coatColor = traveler ? '#65536c' : '#354d63'
        // Layered clothing, face planes, straps, folds and boot highlights.
        px(20, 47, 9, 13, '#282b38'); px(35, 47, 9, 13, '#282b38')
        px(20, 57, 10, 3, '#8c6a4e'); px(35, 57, 10, 3, '#8c6a4e')
        px(17, 56, 13, 5, '#493a32'); px(33, 56, 14, 5, '#493a32')
        px(17, 27, 30, 25, coatColor); px(13, 31, 8, 18, traveler ? '#51445b' : '#293d50')
        px(43, 31, 8, 18, traveler ? '#51445b' : '#293d50')
        px(22, 12, 21, 19, '#d2a27e'); px(19, 9, 26, 9, traveler ? '#393341' : '#3b302d')
        px(17, 15, 7, 12, traveler ? '#393341' : '#3b302d')
        px(25, 20, 3, 3, '#252532'); px(37, 20, 3, 3, '#252532')
        px(24, 37, 7, 4, traveler ? '#9b8054' : '#7d8e91')
        px(21, 31, 5, 13, traveler ? '#b58a69' : '#4c6d80')
        px(38, 31, 4, 14, traveler ? '#b58a69' : '#4c6d80')
        px(29, 31, 5, 17, traveler ? '#443a50' : '#263a4a')
        px(23, 23, 5, 2, '#f0c9a3'); px(37, 23, 4, 2, '#f0c9a3')
        if (traveler) {
          px(13, 31, 9, 23, '#493b50'); px(42, 29, 9, 24, '#493b50')
          px(11, 39, 8, 14, '#876b62'); px(46, 38, 5, 12, '#d59a50'); px(47, 35, 3, 3, '#f0ca78')
          px(18, 52, 28, 5, '#9b8054'); px(34, 42, 7, 8, '#c19a68')
        } else {
          px(15, 36, 5, 13, '#233849'); px(44, 36, 5, 13, '#233849')
          px(31, 29, 3, 16, '#7c9aa0'); px(23, 45, 7, 4, '#607e8d')
        }
      }
      const texture = new THREE.CanvasTexture(canvas)
      texture.magFilter = THREE.NearestFilter
      texture.minFilter = THREE.NearestFilter
      texture.generateMipmaps = false
      spriteTextures.push(texture)
      return texture
    }
    const addPixelSprite = (kind: 'tree' | 'house' | 'bush' | 'signpost' | 'player' | 'traveler' | 'mountains' | 'quarry-rock' | 'pillar' | 'winch' | 'cave-wall' | 'door' | 'altar' | 'crystal' | 'keeper' | 'sky' | 'lantern-glow', x: number, y: number, z: number, width: number, height: number, parent?: ThreeTypes.Object3D) => {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: makePixelSprite(kind), transparent: true, alphaTest: 0.08, depthWrite: false }))
      sprite.position.set(x, y, z)
      sprite.scale.set(width, height, 1)
      ;(parent ?? world).add(sprite)
      return sprite
    }
    // The world is now staged as a layered 2.5D diorama: painted sprite planes carry the art,
    // while the simulation retains its real X/Z positions and depth ordering.
    if (sceneName === 'quarry') {
      for (let i = 0; i < 9; i++) {
        const side = i % 2 ? 1 : -1
        addPixelSprite('quarry-rock', side * (4.8 + (i % 3) * 0.55), 1.45 + (i % 2) * 0.25, -1.5 - Math.floor(i / 2) * 2.2, 3.2, 3.5)
      }
      for (let i = 0; i < 4; i++) addPixelSprite('pillar', -2.8 + i * 1.8, 1.9, -7.5 - (i % 2) * 0.8, 1.8, 4.2)
      addPixelSprite('winch', -2.8, 1.15, -2.5, 2.8, 2.8)
    }
    if (sceneName === 'lower-passage' || sceneName === 'deep-chamber') {
      addPixelSprite('cave-wall', -4.2, 2.4, -3.5, 3.2, 8.5)
      addPixelSprite('cave-wall', 4.2, 2.4, -3.5, 3.2, 8.5)
      addPixelSprite('cave-wall', 0, 3.2, -11.5, 10.5, 5.2)
      if (sceneName === 'lower-passage') addPixelSprite('door', 0, 1.55, -10.4, 3.2, 4.2)
      else addPixelSprite('altar', 0, 0.8, -5, 3.2, 3.2)
      for (let i = 0; i < 6; i++) addPixelSprite('crystal', i % 2 ? 3.7 : -3.7, 0.9, -1.5 - Math.floor(i / 2) * 3.2, 0.9, 1.8)
    }
    const trunk = mat('#594535')
    const leaves = [mat('#263e37'), mat('#345044'), mat('#405c45')]
    // Trees are built from stepped, tile-like clusters rather than smooth primitive cones.
    for (let i = 0; i < 34; i++) {
      const side = i % 2 ? 1 : -1
      const x = side * (4.2 + (i % 5) * 1.65)
      const z = 7 - Math.floor(i / 2) * 2.35
      const h = 1.8 + (i % 4) * 0.45
      const treeTrunk = addBox(x, h / 2, z, 0.38, h, 0.38, trunk)
      treeTrunk.visible = false
      const tiers = [
        { y: h + 0.45, w: 1.65, d: 1.45 },
        { y: h + 1.05, w: 1.3, d: 1.2 },
        { y: h + 1.58, w: 0.82, d: 0.82 },
      ]
      for (const [tier, layer] of tiers.entries()) {
        const crown = addBox(x, layer.y, z, layer.w, 0.9, layer.d, leaves[(i + tier) % leaves.length], (i % 4) * 0.08)
        crown.visible = false
      }
    }

    if (sceneName !== 'lower-passage' && sceneName !== 'deep-chamber') {
      addPixelSprite('sky', 0, 11, -25, 42, 27)
      addPixelSprite('mountains', 0, 6.3, -19, 38, 13)
      if (sceneName === 'clearing' || sceneName === 'road') {
        addPixelSprite('signpost', 3.1, 1.15, -2.9, 1.75, 2.45)
        addPixelSprite('bush', -6.6, 0.95, 2.4, 2.25, 2.15)
        addPixelSprite('bush', 6.8, 0.95, 1.2, 2.35, 2.2)
      }
      for (let i = 0; i < 22; i++) {
        const side = i % 2 ? 1 : -1
        const x = side * (4.5 + (i % 5) * 1.7)
        const z = 7 - Math.floor(i / 2) * 2.35
        addPixelSprite('tree', x, 2.2, z, 3.3, 4.4)
      }
    }

    // Layered timber fence, a readable landmark framing the clearing like an illustrated RPG scene.
    if (sceneName === 'clearing' || sceneName === 'road') {
      const fenceWood = mat('#76513c')
      const fenceLight = mat('#a1744e')
      for (let i = 0; i < 9; i++) {
        const x = 0.2 + i * 0.62
        const post = addBox(x, 0.58, -5.0, 0.16, 1.15, 0.16, fenceWood)
        post.position.y = 0.58
        addBox(x, 0.86, -5.0, 0.2, 0.12, 0.2, fenceLight)
      }
      addBox(2.65, 0.78, -5.0, 5.0, 0.13, 0.14, fenceWood)
      addBox(2.65, 0.42, -5.0, 5.0, 0.13, 0.14, fenceWood)
      // Small flower pixels provide scale and color accents in the foreground.
      const flowerColors = ['#e8d7a6', '#c8a8d8', '#e6c47c']
      for (let i = 0; i < 18; i++) {
        const x = -3.8 + ((i * 17) % 75) / 10
        const z = -0.2 - ((i * 11) % 29) / 10
        addBox(x, 0.09, z, 0.07, 0.07, 0.07, mat(flowerColors[i % flowerColors.length]))
        addBox(x, 0.045, z, 0.035, 0.09, 0.035, mat('#587348'))
      }
    }

    const shackWall = mat('#80634b')
    const roof = mat('#4b3d38')
    const shackParts = [
      addBox(-4.1, 1.05, -1.8, 3.6, 2.1, 2.8, shackWall),
      addBox(-4.1, 2.35, -1.8, 4.1, 0.45, 3.25, roof, 0.08),
      addBox(-4.1, 0.85, -0.35, 0.9, 1.65, 0.08, mat('#352e2d')),
      addBox(-2.1, 1.05, -1.8, 0.15, 2.1, 2.8, trunk),
    ]
    shackParts.forEach(part => { part.visible = sceneName !== 'quarry' && sceneName !== 'lower-passage' && sceneName !== 'deep-chamber' })
    shackParts.forEach(part => { part.visible = false })
    if (sceneName !== 'quarry' && sceneName !== 'lower-passage' && sceneName !== 'deep-chamber') addPixelSprite('house', -4.1, 1.65, -1.8, 5.6, 4.2)

    const bush = new THREE.Group()
    const bushMats = [mat('#31583c'), mat('#3c6845'), mat('#294b39')]
    // A deliberately chunky shrub silhouette, assembled from individual pixel-like blocks.
    const bushBlocks = [
      [-0.48, 0.3, 0, 0.72], [0.22, 0.34, 0, 0.78], [0, 0.78, 0, 0.82],
      [-0.28, 1.02, 0.02, 0.48], [0.38, 0.92, 0.02, 0.5],
      [-0.62, 0.58, 0.04, 0.42], [0.62, 0.58, 0.04, 0.42],
    ] as const
    bushBlocks.forEach(([x, y, z, size], index) => {
      const block = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), bushMats[index % bushMats.length])
      block.position.set(x, y, z)
      block.castShadow = true
      bush.add(block)
    })
    bush.position.set(2.6, 0, -1.2)
    bush.visible = sceneName !== 'quarry' && sceneName !== 'lower-passage' && sceneName !== 'deep-chamber'
    world.add(bush)
    bush.visible = false
    addPixelSprite('bush', 2.6, 0.9, -1.2, 2.8, 2.8)
    const bushEyes = [
      addBox(2.32, 0.55, -0.69, 0.12, 0.12, 0.06, mat('#f4e6c7')),
      addBox(2.82, 0.55, -0.69, 0.12, 0.12, 0.06, mat('#f4e6c7')),
    ]
    bushEyes.forEach(eye => { eye.visible = false })

    const player = new THREE.Group()
    const coat = mat('#354a5b')
    const coatDark = mat('#263746')
    const skin = mat('#d2aa86')
    const hair = mat('#3b302d')
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.78, 0.34), coat)
    body.position.y = 1.02
    body.castShadow = true
    player.add(body)
    const shoulderMantle = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.2, 0.4), coatDark)
    shoulderMantle.position.set(0, 1.35, 0)
    player.add(shoulderMantle)
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.42, 0.38), skin)
    head.position.y = 1.66
    head.castShadow = true
    player.add(head)
    const hairCap = new THREE.Mesh(new THREE.BoxGeometry(0.43, 0.16, 0.4), hair)
    hairCap.position.set(0, 1.91, -0.015)
    player.add(hairCap)
    const legs = mat('#272b37')
    const boots = mat('#493a32')
    for (const x of [-0.18, 0.18]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.55, 0.22), legs)
      leg.position.set(x, 0.34, 0)
      player.add(leg)
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.16, 0.3), boots)
      boot.position.set(x, 0.08, 0.035)
      player.add(boot)
    }
    const armMat = coatDark
    for (const x of [-0.39, 0.39]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.58, 0.22), armMat)
      arm.position.set(x, 1.0, 0)
      player.add(arm)
    }
    player.position.set(initialPosition.x, 0, initialPosition.z)
    player.rotation.y = Math.PI
    world.add(player)
    player.children.forEach(child => { child.visible = false })
    addPixelSprite('player', 0, 1.05, 0, 1.35, 1.85, player)

    // A world resident who exists whether or not the player approaches her.
    const traveler = new THREE.Group()
    const cloakMat = mat('#66566a')
    const cloak = new THREE.Mesh(new THREE.BoxGeometry(0.66, 1.18, 0.42), cloakMat)
    cloak.position.y = 0.72
    cloak.castShadow = true
    traveler.add(cloak)
    const cloakHem = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.22, 0.5), mat('#51465c'))
    cloakHem.position.y = 0.18
    traveler.add(cloakHem)
    const travelerHead = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.34, 0.32), mat('#c89b78'))
    travelerHead.position.y = 1.48
    travelerHead.castShadow = true
    traveler.add(travelerHead)
    const hood = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.24, 0.44), mat('#3e3949'))
    hood.position.y = 1.72
    traveler.add(hood)
    const travelerPack = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.52, 0.22), mat('#493b35'))
    travelerPack.position.set(0, 0.86, -0.29)
    traveler.add(travelerPack)
    traveler.position.set(maraPositionRef.current.x, 0, maraPositionRef.current.z)
    traveler.visible = sceneName !== 'lower-passage' && sceneName !== 'deep-chamber'
    world.add(traveler)
    traveler.children.forEach(child => { child.visible = false })
    addPixelSprite('traveler', 0, 1.05, 0, 1.55, 2.0, traveler)
    addPixelSprite('lantern-glow', 0.55, 1.25, 0.08, 1.65, 1.65, traveler)
    const lantern = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.28, 0.2), mat('#d79a4d'))
    lantern.position.set(maraPositionRef.current.x + 0.5, 1.0, maraPositionRef.current.z)
    lantern.visible = sceneName !== 'lower-passage' && sceneName !== 'deep-chamber'
    world.add(lantern)
    const lanternLight = new THREE.PointLight('#e5a85f', 1.7, 7)
    lanternLight.position.set(maraPositionRef.current.x + 0.5, 1.1, maraPositionRef.current.z)
    lanternLight.visible = sceneName !== 'lower-passage' && sceneName !== 'deep-chamber'
    world.add(lanternLight)

    const keeper = new THREE.Group()
    const keeperArmor = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.9, 0.34), mat('#4d505b'))
    keeperArmor.position.y = 0.88
    keeperArmor.castShadow = true
    keeper.add(keeperArmor)
    const keeperHead = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.34, 0.3), mat('#b98d70'))
    keeperHead.position.y = 1.5
    keeperHead.castShadow = true
    keeper.add(keeperHead)
    const keeperHelmet = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.18, 0.4), mat('#777d83'))
    keeperHelmet.position.y = 1.75
    keeper.add(keeperHelmet)
    const keeperShield = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.72, 0.48), mat('#765b43'))
    keeperShield.position.set(0.4, 0.82, 0.08)
    keeper.add(keeperShield)
    keeper.position.set(derrenPositionRef.current.x, 0, derrenPositionRef.current.z)
    keeper.visible = sceneName === 'quarry'
    world.add(keeper)
    addPixelSprite('keeper', 0, 1.05, 0, 1.65, 2.05, keeper)

    // Movement is intentionally handled by the scene, not by rebuilding React/Three state.
    const movePlayer = (dx: number, dz: number) => {
      const nextX = THREE.MathUtils.clamp(player.position.x + dx, -8.5, 8.5)
      const nextZ = THREE.MathUtils.clamp(player.position.z + dz, -12, 8)
      // Keep the player out of the shack's solid footprint.
      const nearShack = nextX > -6.2 && nextX < -2.0 && nextZ > -3.5 && nextZ < 0.1
      if (!nearShack) {
        player.position.set(nextX, 0, nextZ)
        onPositionChange?.(nextX, nextZ)
        if (Math.abs(dx) + Math.abs(dz) > 0) player.rotation.y = Math.atan2(dx, dz)
      }
    }
    movePlayerRef.current = movePlayer
    const onKeyDown = (event: KeyboardEvent) => {
      if (!interactive || event.repeat) return
      const target = event.target as HTMLElement | null
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
      const step = event.shiftKey ? 1.0 : 0.55
      const key = event.key.toLowerCase()
      if (key === 'w' || key === 'arrowup') { event.preventDefault(); movePlayer(0, -step) }
      else if (key === 's' || key === 'arrowdown') { event.preventDefault(); movePlayer(0, step) }
      else if (key === 'a' || key === 'arrowleft') { event.preventDefault(); movePlayer(-step, 0) }
      else if (key === 'd' || key === 'arrowright') { event.preventDefault(); movePlayer(step, 0) }
    }
    window.addEventListener('keydown', onKeyDown)

    const strangeOrbs: ThreeTypes.Mesh[] = []
    if (sceneName === 'quarry') {
      const winch = new THREE.Group()
      const winchWood = mat('#70523c')
      const winchMetal = mat('#777d83')
      const postLeft = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.8, 0.18), winchWood)
      postLeft.position.set(-0.55, 0.9, 0)
      const postRight = postLeft.clone()
      postRight.position.x = 0.55
      winch.add(postLeft, postRight)
      const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 1.3, 6), winchMetal)
      axle.rotation.z = Math.PI / 2
      axle.position.y = 1.1
      winch.add(axle)
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 0.16, 8), winchWood)
      wheel.rotation.z = Math.PI / 2
      wheel.position.set(0.72, 1.1, 0)
      winch.add(wheel)
      for (let spoke = 0; spoke < 4; spoke++) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.78, 0.1), winchMetal)
        bar.position.set(0.82, 1.1, 0)
        bar.rotation.x = spoke * Math.PI / 4
        winch.add(bar)
      }
      winch.position.set(-2.8, 0, -2.5)
      winch.rotation.y = -0.2
      world.add(winch)

      const quarryRock = mat('#66616a')
      const darkRock = mat('#3c3c4a')
      for (let i = 0; i < 10; i++) {
        const side = i % 2 === 0 ? -1 : 1
        const z = -1 - Math.floor(i / 2) * 2.2
        addBox(side * (4.7 + (i % 3) * 0.45), 1.1 + (i % 3) * 0.3, z, 1.5, 2.2 + (i % 3) * 0.6, 1.8, i % 2 ? quarryRock : darkRock, (i % 4) * 0.18)
      }
      for (let i = 0; i < 4; i++) {
        const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.55, 2.8 + (i % 2) * 0.7, 5), quarryRock)
        pillar.position.set(-2.8 + i * 1.8, 1.4, -7.5 - (i % 2) * 0.8)
        pillar.rotation.z = (i % 2 ? 0.08 : -0.06)
        pillar.castShadow = true
        world.add(pillar)
      }
      const scarf = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.07, 0.28), mat('#315f9b'))
      scarf.position.set(1.4, 0.08, -3.5)
      scarf.rotation.y = 0.35
      world.add(scarf)
      const quarryGlow = new THREE.PointLight('#7d9dd8', 1.5, 8)
      quarryGlow.position.set(-1.5, 1.8, -5.5)
      world.add(quarryGlow)
      const secondGlow = new THREE.PointLight('#a18bd1', 1.1, 7)
      secondGlow.position.set(3.1, 1.2, -8.2)
      world.add(secondGlow)
      for (const [x, y, z, color] of [[-1.5, 1.8, -5.5, '#9bbcff'], [3.1, 1.2, -8.2, '#c0a5ef']] as const) {
        const orb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 7, 6), new THREE.MeshBasicMaterial({ color }))
        orb.position.set(x, y, z)
        orb.userData.keep3D = true
        world.add(orb)
        strangeOrbs.push(orb)
      }
    }

    if (sceneName === 'lower-passage' || sceneName === 'deep-chamber') {
      const caveRock = mat('#303746')
      const caveWall = mat('#1e2636')
      addBox(-4.8, 1.8, -3.5, 0.8, 3.6, 18, caveRock)
      addBox(4.8, 1.8, -3.5, 0.8, 3.6, 18, caveRock)
      addBox(0, 3.8, -3.5, 9.5, 0.6, 18, caveWall)
      for (let i = 0; i < 6; i++) {
        const crystal = new THREE.Mesh(new THREE.ConeGeometry(0.22 + (i % 2) * 0.1, 0.9 + (i % 3) * 0.25, 5), new THREE.MeshStandardMaterial({ color: '#4d83c5', emissive: '#193f77', emissiveIntensity: 0.7, flatShading: true }))
        crystal.position.set(i % 2 ? 3.9 : -3.9, 0.55, -1.5 - Math.floor(i / 2) * 3.2)
        crystal.rotation.z = i % 2 ? 0.15 : -0.15
        crystal.userData.keep3D = true
        world.add(crystal)
        addPixelSprite('lantern-glow', crystal.position.x, 1.05, crystal.position.z, 1.5, 1.5)
      }
      const caveGlow = new THREE.PointLight('#477ec4', 1.1, 10)
      caveGlow.position.set(0, 2.1, -5)
      world.add(caveGlow)
      if (sceneName === 'lower-passage') {
        const stoneDoor = new THREE.Mesh(new THREE.BoxGeometry(2.4, 3.0, 0.5), mat('#555b68'))
        stoneDoor.position.set(0, 1.5, -10.5)
        world.add(stoneDoor)
        const socket = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.35, 0.12), mat('#315f9b'))
        socket.position.set(0, 1.55, -10.22)
        world.add(socket)
        const wallWriting = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.5), mat('#a9a18c'))
        wallWriting.position.set(-4.35, 1.4, -4)
        wallWriting.rotation.y = Math.PI / 2
        world.add(wallWriting)
      } else {
        const altar = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.65, 1.2), mat('#514c63'))
        altar.position.set(0, 0.35, -5)
        world.add(altar)
        const altarTop = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.18, 0.9), mat('#77718c'))
        altarTop.position.set(0, 0.77, -5)
        world.add(altarTop)
        const chamberGlow = new THREE.PointLight('#729ce4', 2.0, 13)
        chamberGlow.position.set(0, 2.5, -5)
        world.add(chamberGlow)
        const overheadCrystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 0), new THREE.MeshBasicMaterial({ color: '#9bbcff' }))
        overheadCrystal.position.set(0, 2.2, -5)
        world.add(overheadCrystal)
      }
    }

    const stones = mat('#777568')
    for (let i = 0; i < 12; i++) {
      const stone = addBox(-2.8 + (i % 4) * 1.7, 0.12, 4 - Math.floor(i / 4) * 2.6, 0.35, 0.22, 0.3, stones, i * 0.3)
      stone.visible = sceneName !== 'lower-passage' && sceneName !== 'deep-chamber'
    }

    // Keep only the ground plane as geometry. All visible architecture and actors are
    // hand-painted, camera-facing pixel layers; this is deliberately not a 3D mesh scene.
    world.traverse(object => {
      if ((object as ThreeTypes.Mesh).isMesh) {
        object.visible = object === ground || object === path || object.userData.keep3D === true
      }
    })
    let frame = 0
    let previewCounter = 0
    let raf = 0
    const target = new THREE.Vector3()
    const desired = new THREE.Vector3()
    const look = new THREE.Vector3()
    const animate = () => {
      raf = requestAnimationFrame(animate)
      frame += 0.01
      const parsedHour = Number(worldTimeRef.current.slice(0, 2))
      const hour = Number.isNaN(parsedHour) ? 18 : parsedHour
      const underground = sceneName === 'lower-passage' || sceneName === 'deep-chamber'
      const night = hour >= 21 || hour < 5
      const twilight = !night && (hour < 7 || hour >= 18)
      sun.intensity = underground ? 0.12 : night ? 0.28 : twilight ? 0.8 : 1.65
      hemi.intensity = underground ? 0.22 : night ? 0.42 : twilight ? 0.9 : 1.55
      sun.color.set(underground ? '#5376aa' : night ? '#91a8d8' : twilight ? '#f0b58c' : '#fff0d0')
      world.background && (world.background as ThreeTypes.Color).set(underground ? '#0d111d' : night ? '#101827' : twilight ? '#45415b' : sceneName === 'quarry' ? '#8b8990' : '#84969b')
      if (world.fog) world.fog.color.set(underground ? '#111827' : night ? '#1b2538' : twilight ? '#4b445b' : sceneName === 'quarry' ? '#77747c' : '#a1a5a0')
      bush.rotation.y = Math.sin(frame * 0.6) * 0.08
      strangeOrbs.forEach((orb, index) => { orb.position.y = (index === 0 ? 1.8 : 1.2) + Math.sin(frame * 1.8 + index) * 0.16 })
      const moveX = playerPositionRef.current.x - player.position.x
      const moveZ = playerPositionRef.current.z - player.position.z
      if (Math.abs(moveX) + Math.abs(moveZ) > 0.01) player.rotation.y = Math.atan2(moveX, moveZ)
      player.position.x = playerPositionRef.current.x
      player.position.z = playerPositionRef.current.z
      traveler.position.x = maraPositionRef.current.x
      traveler.position.z = maraPositionRef.current.z
      keeper.position.x = derrenPositionRef.current.x
      keeper.position.z = derrenPositionRef.current.z
      keeper.position.y = sceneName === 'quarry' ? Math.sin(frame * 1.2 + 1) * 0.018 : 0
      traveler.position.y = Math.sin(frame * 1.7) * 0.045
      player.children.forEach(child => { if ((child as ThreeTypes.Sprite).isSprite) child.position.y = 1.05 + Math.sin(frame * 5.2) * 0.035 })
      traveler.children.forEach(child => { if ((child as ThreeTypes.Sprite).isSprite) child.position.y = 1.05 + Math.sin(frame * 4.4 + 1) * 0.025 })
      keeper.children.forEach(child => { if ((child as ThreeTypes.Sprite).isSprite) child.position.y = 1.05 + Math.sin(frame * 3.8 + 2) * 0.02 })
      lantern.position.set(maraPositionRef.current.x + 0.5, 1.0, maraPositionRef.current.z)
      lanternLight.position.set(maraPositionRef.current.x + 0.5, 1.1, maraPositionRef.current.z)
      lanternLight.intensity = 1.45 + Math.sin(frame * 2.8) * 0.22
      const updateCamera = (mode: number) => {
        const camera = cameras[mode]
        const scratch = cameraScratch[mode]
        if (mode === 0) {
          scratch.desired.set(player.position.x - 6.5, 8.5, player.position.z + 8.5)
          scratch.target.set(player.position.x, 0.7, player.position.z - 1.2)
          camera.position.lerp(scratch.desired, 0.055)
          camera.lookAt(scratch.target)
        } else if (mode === 1) {
          scratch.desired.set(player.position.x - 0.2, 5.8, player.position.z + 0.4)
          scratch.look.set(player.position.x + Math.sin(player.rotation.y) * 8, 0.8, player.position.z + Math.cos(player.rotation.y) * 8)
          camera.position.lerp(scratch.desired, 0.08)
          camera.lookAt(scratch.look)
        } else {
          const angle = frame * 0.22
          scratch.desired.set(player.position.x + Math.cos(angle) * 9, 9.5, player.position.z + Math.sin(angle) * 9)
          camera.position.lerp(scratch.desired, 0.035)
          camera.lookAt(player.position.x, 0.7, player.position.z)
        }
      }
      const mainMode = activeModeRef.current
      updateCamera(mainMode)
      renderer.render(world, cameras[mainMode])
      previewCounter += 1
      if (previewCounter % 4 === 0) {
        const previewModes = [0, 1, 2].filter(mode => mode !== mainMode)
        previewModes.forEach((mode, index) => {
          updateCamera(mode)
          previewRenderers[index].render(world, cameras[mode])
        })
      }
    }
    animate()
      cleanup = () => {
        cancelAnimationFrame(raf)
        world.traverse(obj => {
          if (obj instanceof THREE.Mesh) {
            obj.geometry.dispose()
            const materials = Array.isArray(obj.material) ? obj.material : [obj.material]
            materials.forEach(m => m.dispose())
          }
        })
        window.removeEventListener('keydown', onKeyDown)
        movePlayerRef.current = () => {}
        renderer.dispose()
        previewRenderers.forEach(previewRenderer => previewRenderer.dispose())
        pixelTextures.forEach(texture => texture.dispose())
        pixelTextures.clear()
        spriteTextures.forEach(texture => texture.dispose())
        spriteTextures.length = 0
      }
    }).catch(error => {
      console.error('Unable to load the 3D renderer', error)
    })
    return () => {
      cancelled = true
      cleanup()
    }
  }, [sceneName, interactive])

  const previewModes = [0, 1, 2].filter(mode => mode !== activeMode)
  return <div className="viewport">
    <canvas className="main-world-canvas" ref={canvasRef} aria-label="Low-resolution 3D pixel-art fantasy world" />
    <div className="camera-hud"><span>{CAMERA_MODES[activeMode]}</span><span>PLAYER CONTROL</span></div>
    <div className="camera-pips" aria-label="Other camera perspectives">
      {previewModes.map((mode, index) => <button type="button" key={mode} className="camera-pip" onClick={() => setActiveMode(mode)} aria-label={`Switch main view to ${CAMERA_MODES[mode]}`}>
        <canvas ref={index === 0 ? firstPreviewRef : secondPreviewRef} aria-hidden="true" />
        <span>{CAMERA_MODES[mode]} ↗</span>
      </button>)}
    </div>
    {interactive && <div className="movement-pad" aria-label="Movement controls">
      <button type="button" aria-label="Move forward" onClick={() => movePlayerRef.current(0, -0.65)}>▲</button>
      <div><button type="button" aria-label="Move left" onClick={() => movePlayerRef.current(-0.65, 0)}>◀</button><button type="button" aria-label="Move backward" onClick={() => movePlayerRef.current(0, 0.65)}>▼</button><button type="button" aria-label="Move right" onClick={() => movePlayerRef.current(0.65, 0)}>▶</button></div>
    </div>}
  </div>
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
  if (screen === 'title') return <main className="title-shell"><div className="stars">✦　 ·　 ✧　 ·　 ✦</div><p className="eyebrow">A LIVING WORLD / A PERSONAL STORY</p><h1>WAYWARD<br/><span>WORLD</span></h1><p className="tagline">The world does not wait for you.</p><div className="title-art"><TitleArt/></div><nav className="title-menu"><button onClick={() => setScreen('create')}>NEW GAME <b>▶</b></button><button disabled={!canContinue} onClick={continueGame}>CONTINUE <b>↵</b></button><button onClick={() => setScreen('settings')}>SETTINGS</button></nav><small>3D WORLD / PIXEL-ERA PRESENTATION · BUILD 0.7.1</small></main>
  if (screen === 'settings') return <main className="title-shell"><p className="eyebrow">CONFIGURATION</p><h2>SETTINGS</h2><p className="tagline">Your journey is stored locally in this browser.</p><button className="primary" onClick={() => setScreen('title')}>BACK</button></main>
  if (screen === 'create') return <main className="title-shell create-shell"><p className="eyebrow">BEFORE THE WORLD BEGINS</p><h2>WHO ARE YOU?</h2><label>NAME<input value={name} maxLength={22} onChange={e => setName(e.target.value)}/></label><label>BACKGROUND<select value={background} onChange={e => setBackground(e.target.value)}><option>Wanderer</option><option>Soldier</option><option>Apprentice</option></select></label><label>PERSONAL MOTIVATION<select value={motivation} onChange={e => setMotivation(e.target.value)}><option>Find my own path</option><option>Find someone I lost</option><option>Pay an old debt</option><option>Discover the truth behind strange lights</option><option>Leave my old life behind</option></select></label><div className="kit"><b>STARTING KIT</b><p>{background === 'Soldier' ? 'Wooden shield · Dented dagger · Waterskin' : background === 'Apprentice' ? 'Spellbook · Herb pouch · Waterskin' : 'Hunting knife · Flint · Waterskin'}</p><p className="muted">{background === 'Soldier' ? 'Shield training and swordplay' : background === 'Apprentice' ? 'Minor magic and herbalism' : 'Tracking and foraging'}</p></div><div className="actions"><button onClick={() => setScreen('title')}>BACK</button><button className="primary" onClick={start}>BEGIN STORY</button></div></main>
  if (!world) return null
  return <main className="game-shell"><header className="topline"><span className="brand">WAYWARD <b>WORLD</b></span><span className="chapter">A WORLD THAT DOESN’T WAIT</span><span className="clock">✦ {world.time}</span></header><section className="world-frame frame"><div className="frame-label"><span>LOCATION / {world.player.location.toUpperCase()}</span><span>DAY {String(world.day).padStart(2, '0')}</span></div><WorldView sceneName={world.scene} interactive initialPosition={{x:world.player.x,z:world.player.z}} npcs={world.npcs} worldTime={world.time} onPositionChange={(x,z)=>setWorld(current=>current?{...current,player:{...current.player,x,z}}:current)}/><div className="scene-caption"><span>{world.scene === 'road' ? 'THE EASTBOUND TRACK' : world.scene === 'quarry' ? 'THE OLD QUARRY' : world.scene === 'lower-passage' ? 'THE LOWER PASSAGE' : world.scene === 'deep-chamber' ? 'THE DEEP CHAMBER' : 'THE CLEARING'}</span><span>WASD / ARROWS MOVE · PAD ON MOBILE</span></div></section><section className="dialogue-frame frame"><div className="dialogue-heading"><span className="speaker">THE BUSH</span><span className="speaker-note">{world.player.name.toUpperCase()} · {world.player.health}/{world.player.maxHealth} HP</span></div><div className="dialogue-content"><Portrait/><div className="dialogue-main"><p className="speech">{message}</p><div className="rule"/><p className="action-prompt">{prompt}</p><textarea value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() } }} placeholder="Describe your scenario..." maxLength={320} rows={3}/><div className="input-meta"><span>{input.length}/320 · ENTER TO SUBMIT</span><button onClick={submit} disabled={!input.trim()}>SUBMIT SCENARIO ▶</button></div>{notice && <p className={notice === 'SCENARIO ACCEPTED' ? 'good' : 'bad'}>{notice}</p>}</div></div><div className="dialogue-footer"><span>ENTER SUBMIT · SHIFT+ENTER NEW LINE</span><span>THE WORLD REMEMBERS</span></div></section><section className="faction-frame frame"><div className="journal-title"><span>FACTION STANDING</span><span>REPUTATION</span></div><div className="faction-grid">{world.factions.map(faction=><div key={faction.id}><span>{faction.name}</span><b>{faction.standing>0?'+':''}{faction.standing}</b></div>)}</div></section><section className="npc-frame frame"><div className="journal-title"><span>WORLD RESIDENTS</span><span>AUTONOMOUS ACTIVITY</span></div><div className="npc-grid">{world.npcs.map(npc=><article key={npc.id}><div className="npc-heading"><b>{npc.name}</b><span>{npc.mood}</span></div><p>{npc.activity}</p><small>GOAL · {npc.goal}</small>{npc.goalProgress !== undefined && <small>PURSUIT · {Math.round(npc.goalProgress)}%</small>}{npc.needs && <div className="npc-energy"><span>ENERGY</span><b>{Math.round(npc.needs.energy)}%</b><i><em style={{width:npc.needs.energy+'%'}} /></i></div>}</article>)}</div></section><section className="events-frame frame"><div className="journal-title"><span>WORLD ACTIVITY</span><span>LAST {Math.min(3,world.events.length)} EVENTS</span></div>{world.events.length ? <ul>{world.events.slice(0,3).map(event=><li key={event.id}><time>DAY {event.day} · {event.time}</time>{event.description}</li>)}</ul> : <p>The world is quiet for now.</p>}</section><section className="journal-frame frame"><div className="journal-title"><span>FIELD JOURNAL</span><span>{world.history.length} ENTRIES</span></div>{world.flags.includes('mara_brother_lead') && !world.flags.includes('returned_scarf') && <div className="journal-lead"><b>LEAD / TOMAS VENN</b><span>Last seen at the old quarry. Look for a blue scarf and strange lights.</span></div>}{world.flags.includes('found_blue_scarf') && !world.flags.includes('returned_scarf') && <div className="journal-lead"><b>ITEM FOUND / TOMAS'S SCARF</b><span>Return the blue scarf to Mara near the eastbound track.</span></div>}{world.flags.includes('returned_scarf') && <div className="journal-lead"><b>COMPLETED / MARA VENN</b><span>You returned Tomas's scarf. Mara will remember what you did.</span></div>}{world.flags.includes('mara_helped') && <div className="journal-lead"><b>COMMITMENT / MARA VENN</b><span>You offered to help find her missing brother.</span></div>}{world.flags.includes('bramble_drag_marks_clue') && <div className="journal-lead"><b>RUMOR / THE OLD ROAD</b><span>Three people passed before the rain. Two carried a stretcher; the third kept looking toward the quarry.</span></div>}{world.flags.includes('studied_quarry_light') && <div className="journal-lead"><b>DISCOVERY / BLUE GLASS</b><span>A strange light collapsed into a humming blue fragment between the quarry pillars.</span></div>}{world.flags.includes('derren_tomas_clue') && <div className="journal-lead"><b>LEAD / LOWER PASSAGE</b><span>Derren saw Tomas enter the lower passage. Something heavy sealed it afterward.</span></div>}{world.flags.includes('derren_light_clue') && <div className="journal-lead"><b>RUMOR / THE QUARRY LIGHTS</b><span>The lights began after a storm. The pillars ring when they move, and the ground shifts beneath them.</span></div>}{world.flags.includes('derren_helped') && <div className="journal-lead"><b>COMMITMENT / DERREN HOLT</b><span>You offered to help repair the winch beside the north wall.</span></div>}{world.flags.includes('derren_winch_hint') && !world.flags.includes('winch_repaired') && <div className="journal-lead"><b>OBJECTIVE / QUARRY WINCH</b><span>Clear the jammed gear and turn the wheel to open the lower passage.</span></div>}{world.flags.includes('winch_repaired') && <div className="journal-lead"><b>OPEN / LOWER PASSAGE</b><span>The quarry slab has shifted. A narrow stair descends beneath the stones.</span></div>}{world.flags.includes('found_tomas_note') && <div className="journal-lead"><b>DISCOVERY / TOMAS'S NOTE</b><span>Tomas left a message. He went deeper, following the strange lights. He may still be alive.</span></div>}{world.flags.includes('stone_door_open') && <div className="journal-lead"><b>OPEN / RUNE DOOR</b><span>The blue glass fragment unlocked a sealed door beneath the quarry.</span></div>}{world.flags.includes('found_ancient_tablet') && <div className="journal-lead"><b>DISCOVERY / ANCIENT TABLET</b><span>The tablet maps underground passages extending far beyond the quarry.</span></div>}{world.history.length ? <ol>{world.history.slice(-5).reverse().map((entry,index)=><li key={`${world.history.length-index}-${entry}`}>{entry}</li>)}</ol> : <p>No entries yet. Your actions will be recorded here.</p>}</section><section className="status-strip"><div><span>BACKGROUND</span><b>{world.player.background}</b></div><div><span>PERSONAL MOTIVE</span><b>{world.player.motivation}</b></div><div><span>NEARBY</span><b>{world.npcs.filter(npc=>Math.hypot(world.player.x-npc.x,world.player.z-npc.z)<3).map(npc=>`${npc.name} (${npc.mood})`).join(' · ') || 'NONE'}</b></div><div><span>RIGHT ARM</span><b>{world.player.rightArm ? 'INTACT' : 'MISSING'}</b></div><div><span>INVENTORY</span><b>{world.player.inventory.join(' · ')}</b></div><button onClick={save}>{saved ? 'SAVED ✓' : 'SAVE GAME'}</button><button onClick={() => setScreen('title')}>MENU</button></section><footer className="bottomline"><span>BUILD 0.7.1 / LIVING WORLD</span><span>{world.player.skills.join(' · ').toUpperCase()}</span></footer></main>
}
