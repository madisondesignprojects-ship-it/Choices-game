import { useEffect, useRef, useState } from 'react'

type Choice = { label: string; reply: string }

const opening: Choice[] = [
  { label: 'What the hell are you?', reply: 'A shrub, technically. A shrub with excellent hearing and a very poor sense of direction. You are not from around here, are you?' },
  { label: 'Where am I?', reply: 'The old north road. Or what remains of it. The village is east, if the road has not moved again.' },
  { label: "What's in the woods?", reply: 'Mostly trees. Some wolves. One thing that insists it is a tax collector. I would avoid all three.' },
  { label: 'Look around without answering.', reply: 'You take a moment to study the clearing. The shack door hangs open. Something has been dragging things toward the tree line.' },
]

function SceneCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const w = 320, h = 144
    ctx.imageSmoothingEnabled = false
    ctx.fillStyle = '#22233f'; ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#35375d'; ctx.fillRect(0, 0, w, 66)
    ctx.fillStyle = '#55527b'; ctx.fillRect(0, 8, w, 4)
    ctx.fillStyle = '#77709a'; ctx.fillRect(216, 14, 18, 2); ctx.fillRect(226, 10, 9, 2)
    ctx.fillStyle = '#c6b8a1'; ctx.fillRect(249, 14, 9, 9); ctx.fillRect(247, 16, 13, 5)
    ctx.fillStyle = '#343653'
    for (let x = 0; x < w; x += 18) {
      const peak = 39 + ((x * 7) % 18)
      ctx.fillRect(x, peak, 18, 35)
      ctx.fillRect(x + 4, peak - 5, 10, 7)
    }
    for (let x = 0; x < w; x += 25) {
      const ht = 26 + ((x * 13) % 24)
      ctx.fillStyle = '#172d32'; ctx.fillRect(x + 5, 53 - ht / 3, 4, ht)
      ctx.fillStyle = '#21413c'
      ctx.fillRect(x, 51 - ht / 2, 15, 12); ctx.fillRect(x + 3, 42 - ht / 2, 10, 12)
      ctx.fillStyle = '#315044'; ctx.fillRect(x + 4, 37 - ht / 2, 7, 8)
    }
    ctx.fillStyle = '#304b3d'; ctx.fillRect(0, 72, w, 72)
    ctx.fillStyle = '#3f6048'; ctx.fillRect(0, 78, w, 66)
    ctx.fillStyle = '#79644e'
    ctx.fillRect(77, 91, 67, 8); ctx.fillRect(93, 99, 42, 8); ctx.fillRect(105, 107, 29, 8); ctx.fillRect(117, 115, 21, 9)
    ctx.fillStyle = '#9a7b5c'; ctx.fillRect(84, 93, 34, 2); ctx.fillRect(107, 103, 20, 2)
    ctx.fillStyle = '#392c30'; ctx.fillRect(26, 47, 59, 39)
    ctx.fillStyle = '#72513f'; ctx.fillRect(29, 52, 52, 34)
    ctx.fillStyle = '#9a7250'; ctx.fillRect(24, 47, 63, 7); ctx.fillRect(31, 39, 48, 8); ctx.fillRect(39, 33, 32, 7)
    ctx.fillStyle = '#4b3432'; ctx.fillRect(48, 64, 14, 22)
    ctx.fillStyle = '#b28a5c'; ctx.fillRect(31, 58, 11, 2); ctx.fillRect(68, 58, 8, 2)
    ctx.fillStyle = '#684a3a'
    ctx.fillRect(91, 75, 48, 3); ctx.fillRect(95, 68, 3, 15); ctx.fillRect(110, 68, 3, 15); ctx.fillRect(132, 69, 3, 14)
    ctx.fillRect(249, 94, 36, 7); ctx.fillRect(254, 91, 28, 4)
    for (let i = 0; i < 55; i++) {
      const x = (i * 47 + 13) % 316, y = 84 + ((i * 29) % 57)
      ctx.fillStyle = i % 3 ? '#263e32' : '#75905a'
      ctx.fillRect(x, y, 2, 5); ctx.fillRect(x + 2, y - 2, 2, 3)
      if (i % 11 === 0) { ctx.fillStyle = '#d7c5a3'; ctx.fillRect(x + 3, y - 4, 3, 3) }
    }
    ctx.fillStyle = '#55536a'; ctx.fillRect(22, 102, 15, 8); ctx.fillRect(26, 98, 9, 5)
    ctx.fillStyle = '#77738a'; ctx.fillRect(26, 100, 5, 2)
    ctx.fillStyle = '#171a29'; ctx.fillRect(163, 99, 12, 25)
    ctx.fillStyle = '#d4b08d'; ctx.fillRect(165, 91, 9, 9)
    ctx.fillStyle = '#513c36'; ctx.fillRect(164, 88, 10, 5); ctx.fillRect(162, 92, 3, 5)
    ctx.fillStyle = '#34465a'; ctx.fillRect(163, 101, 12, 12)
    ctx.fillStyle = '#b9b4a7'; ctx.fillRect(168, 102, 2, 8)
    ctx.fillStyle = '#282436'; ctx.fillRect(163, 120, 5, 4); ctx.fillRect(171, 120, 5, 4)
    ctx.fillStyle = '#18352b'; ctx.fillRect(207, 91, 31, 25); ctx.fillRect(212, 85, 21, 9); ctx.fillRect(202, 97, 8, 12)
    ctx.fillStyle = '#376b43'; ctx.fillRect(210, 89, 24, 22); ctx.fillRect(215, 84, 15, 8)
    ctx.fillStyle = '#5d8950'; ctx.fillRect(214, 88, 5, 4); ctx.fillRect(229, 94, 4, 4); ctx.fillRect(207, 103, 5, 4)
    ctx.fillStyle = '#f3e8c9'; ctx.fillRect(216, 97, 4, 5); ctx.fillRect(228, 97, 4, 5)
    ctx.fillStyle = '#202331'; ctx.fillRect(217, 98, 2, 3); ctx.fillRect(229, 98, 2, 3)
    ctx.fillStyle = 'rgba(14,17,29,.22)'
    ctx.fillRect(0,0,320,4); ctx.fillRect(0,140,320,4)
  }, [])
  return <canvas ref={canvasRef} width={320} height={144} aria-label="Pixel art forest clearing with a ruined shack, a traveler, and a talking bush" />
}

function BushPortrait() {
  return <div className="portrait" aria-hidden="true">
    <span className="leaf leaf-a" /><span className="leaf leaf-b" /><span className="leaf leaf-c" />
    <span className="eye eye-a" /><span className="eye eye-b" /><span className="mouth" />
  </div>
}

export default function App() {
  const [message, setMessage] = useState('Oh, good. You’re awake.\nI was starting to think you were dead.')
  const [choices, setChoices] = useState(opening)
  const [selected, setSelected] = useState(0)
  const [time, setTime] = useState('DUSK')
  const choose = (choice: Choice) => {
    setMessage(choice.reply)
    setChoices([
      { label: 'Ask it what happened here.', reply: 'A cart came through before dawn. Three people. One was bleeding. They took the east road.' },
      { label: 'Ask about the village.', reply: 'Small place. Bad well. Worse mayor. They might still let you sleep in the stable.' },
      { label: 'Get up and inspect the shack.', reply: 'You push yourself upright. Your legs ache, but they hold. The shack door creaks in the wind.' },
      { label: 'Leave the clearing.', reply: 'You leave the bush behind and follow the faint track toward the trees. The world does not wait for you.' },
    ])
    setSelected(0)
    setTime('LATE DUSK')
  }
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'ArrowDown') { event.preventDefault(); setSelected(value => (value + 1) % choices.length) }
      if (event.key === 'ArrowUp') { event.preventDefault(); setSelected(value => (value - 1 + choices.length) % choices.length) }
      if (event.key === 'Enter') { event.preventDefault(); choose(choices[selected]) }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [choices, selected])
  return <main className="game-shell">
    <div className="ambient ambient-one" /><div className="ambient ambient-two" />
    <header className="topline"><span className="brand">WAYWARD <b>WORLD</b></span><span className="chapter">A WORLD THAT DOESN’T WAIT</span><span className="clock">✦ {time}</span></header>
    <section className="world-frame frame">
      <div className="frame-label"><span>LOCATION / THE OLD NORTH ROAD</span><span>DAY 01</span></div>
      <SceneCanvas />
      <div className="scene-caption"><span>THE CLEARING</span><span>☾ &nbsp; THE WIND IS PICKING UP</span></div>
    </section>
    <section className="dialogue-frame frame">
      <div className="dialogue-heading"><span className="speaker">THE BUSH</span><span className="speaker-note">SOMETHING IN THE SHRUBBERY</span></div>
      <div className="dialogue-content">
        <BushPortrait />
        <div className="dialogue-main">
          <p className="speech">{message}</p>
          <div className="rule" />
          <div className="choices" role="listbox" aria-label="Dialogue choices">
            {choices.map((choice, i) => <button key={choice.label} className={`choice ${selected === i ? 'active' : ''}`} onMouseEnter={() => setSelected(i)} onClick={() => choose(choice)}>
              <span className="cursor">{selected === i ? '▶' : ' '}</span><span>{choice.label}</span>
            </button>)}
          </div>
        </div>
      </div>
      <div className="dialogue-footer"><span>↑ ↓ SELECT &nbsp; · &nbsp; ENTER CONFIRM</span><span>THE WORLD REMEMBERS</span></div>
    </section>
    <footer className="bottomline"><span>BUILD 0.1.0 / FIRST CONTACT</span><span>YOUR STORY HAS NO FIXED PATH</span></footer>
  </main>
}