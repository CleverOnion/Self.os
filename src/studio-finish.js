// Pure drawing functions. Surfaces are generated once, in local room coordinates.
const day = Object.freeze({ window:'day', sky:0xfff9ef, ground:0xe4c5b2, ambient:1.64,
  sunColor:0xffefd8, sun:1.89, fill:0.87, lamp:0, screen:0xffffff })
const night = Object.freeze({ window:'night', sky:0x99bfff, ground:0xaa7ba5, ambient:1.04,
  sunColor:0x99acff, sun:0.92, fill:0.48, lamp:2.78, screen:0xffedd8 })
export const studioLight = isNight => isNight ? night : day

export const roomFabrics = [
  { color:'#469c85', motif:'leaf', x:0.14, width:3.54 },
  { color:'#a189cf', motif:'petal', x:-0.12, width:3.46 },
  { color:'#527cb3', motif:'orbit', x:0.13, width:3.46 },
  { color:'#d96d5d', motif:'molecule', x:-0.32, width:3.1 }
]

const defaultRugDepth = 1.62
const defaultRoomWidth = 5.59
const defaultRoomDepth = 3.9
const themeFabricIndex = { research: 0, design: 1, dev: 2, lab: 3 }
const workshopFabric = Object.freeze({ color:'#c97b52', motif:'diamond', x:0, width:3.1 })
const coreFabric = Object.freeze({ color:'#3c9e82', motif:'orbit', x:0, width:2.9 })

export function roomFabricFor(room) {
  const theme = room?.theme
  const idx = Object.hasOwn(themeFabricIndex, theme) ? themeFabricIndex[theme] : undefined
  const base = theme === 'core'
    ? coreFabric
    : idx !== undefined ? roomFabrics[idx] : workshopFabric
  const roomW = Number.isFinite(room?.width) && room.width > 0 ? room.width : defaultRoomWidth
  const roomD = Number.isFinite(room?.depth) && room.depth > 0 ? room.depth : defaultRoomDepth
  const maxWidth = Math.max(0.4, roomW - 1.2)
  const maxDepth = Math.max(0.4, roomD - 1.6)
  const width = Math.min(base.width, maxWidth)
  const depth = Math.min(defaultRugDepth, maxDepth)
  const maxOffset = Math.max(0, (roomW - width) / 2 - 0.35)
  const x = Math.max(-maxOffset, Math.min(maxOffset, base.x))
  return { color: base.color, motif: base.motif, x, width, depth }
}

export function grainNoise(seed) {
  return () => {
    seed = Math.imul(1664525, seed) + 1013904223 >>> 0
    return seed / 4294967296
  }
}

function disk(ctx, x, y, r, fill) {
  ctx.fillStyle = fill
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fill()
}

export function paintWindow(ctx, w, h, night) {
  const rnd = grainNoise(235)
  const sky = ctx.createLinearGradient(0, 0, 0, h * .85)
  sky.addColorStop(0, night ? '#171e51' : '#70c5eb')
  sky.addColorStop(1, night ? '#9381c1' : '#fff1c2')
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, w, h)
  if (night) {
    for (let i=0; i<64; i++) disk(ctx, rnd()*w, rnd()*h*.62, .5+rnd()*2, '#fff3bb')
  } else {
    for (const x of [28, 191, 450]) {
      for (let j=0; j<4; j++) disk(ctx, x+j*22, 50+x*.13, 17+rnd()*15, '#fffdf2')
    }
  }
  ctx.save()
  ctx.shadowColor = '#ffe8a4'
  ctx.shadowBlur = 28
  disk(ctx, 343, 76, 39, '#fff8cc')
  ctx.restore()
  if (night) disk(ctx, 360, 64, 34, '#3f417a')
  const hills = night ? ['#52508d','#403f79','#30325e','#24244b'] :
    ['#96c9b6','#96c685','#64a880','#437e68']
  hills.forEach((color,i) => {
    ctx.fillStyle=color
    ctx.beginPath()
    ctx.moveTo(0,h)
    for(let x=0;x<=w;x+=2) {
      ctx.lineTo(x, 137+i*36+27*Math.sin(x*.016+i*1.8)+9*Math.cos(x*.033+i))
    }
    ctx.lineTo(w,h)
    ctx.fill()
    if(night && i>1) for(let n=0;n<14;n++) disk(ctx,rnd()*w,240+rnd()*52,1+rnd()*2,'#ffc979')
  })
}

export function paintWood(ctx,w,h) {
  const rnd = grainNoise(381)
  const step=h/10
  for (let row=0;row<10;row++) {
    const y=row*step
    ctx.fillStyle=['#edbd86','#f0c794','#f3cb9f','#eabb88'][row%4]
    ctx.fillRect(0,y,w,step)
    ctx.fillStyle='#88462557'
    ctx.fillRect(0,y,w,1.7)
    ctx.fillStyle='#ffffff73'
    ctx.fillRect(0,y+1.7,w,1.4)
    for (let j=0;j<2;j++) {
      ctx.fillStyle='#94563046'
      ctx.fillRect(w*(.09+rnd()*.29+j*.5),y,2,step)
    }
    for (let j=0;j<35;j++) {
      const x=rnd()*w, cy=y+6+rnd()*(step-12), len=rnd()*w*.26
      ctx.strokeStyle=j%2 ? '#92492420' : '#fff3d43b'
      ctx.lineWidth=.6+rnd()*1.5
      ctx.beginPath()
      ctx.moveTo(x,cy)
      ctx.bezierCurveTo(x+len*.4,cy-4,x+len*.6,cy+4,x+len,cy)
      ctx.stroke()
    }
  }
  const shade=ctx.createLinearGradient(0,0,0,h)
  shade.addColorStop(0,'#44201488')
  shade.addColorStop(.44,'#5425090a')
  shade.addColorStop(1,'#fff1c922')
  ctx.fillStyle=shade
  ctx.fillRect(0,0,w,h)
}

function emblem(ctx,motif) {
  const cream='#fff2cd'
  ctx.save()
  ctx.strokeStyle=cream
  ctx.lineWidth=4
  if(motif==='leaf') {
    for(const side of [-1,1]) {
      ctx.fillStyle=cream
      ctx.beginPath()
      ctx.ellipse(14*side,-3,18,8,-side*.7,0,Math.PI*2)
      ctx.fill()
    }
    ctx.fillRect(-2,3,4,19)
  } else if(motif==='petal') {
    for(let i=0;i<6;i++){disk(ctx,0,16,9,cream);ctx.rotate(Math.PI/3)}
    disk(ctx,0,0,7,'#ffce62')
  } else if(motif==='orbit') {
    disk(ctx,0,0,15,cream)
    ctx.beginPath()
    ctx.ellipse(0,0,32,9,-.48,0,Math.PI*2)
    ctx.stroke()
  } else if(motif==='diamond') {
    ctx.beginPath()
    ctx.moveTo(0,-24)
    ctx.lineTo(22,0)
    ctx.lineTo(0,24)
    ctx.lineTo(-22,0)
    ctx.closePath()
    ctx.fillStyle=cream
    ctx.fill()
    disk(ctx,0,0,7,'#ffce62')
  } else {
    for(let i=0;i<3;i++){
      ctx.beginPath()
      ctx.moveTo(0,0)
      ctx.lineTo(0,-20)
      ctx.stroke()
      disk(ctx,0,-20,7,cream)
      ctx.rotate(Math.PI*2/3)
    }
    disk(ctx,0,0,8,cream)
  }
  ctx.restore()
}

export function paintRug(ctx,w,h,fabric) {
  const rnd=grainNoise(725)
  ctx.beginPath()
  ctx.roundRect(4,4,w-8,h-8,80)
  ctx.clip()
  ctx.fillStyle=fabric.color
  ctx.fillRect(0,0,w,h)
  ctx.strokeStyle='#fff4d2'
  ctx.lineWidth=5
  ctx.beginPath()
  ctx.roundRect(24,24,w-48,h-48,65)
  ctx.stroke()
  ctx.lineWidth=2
  ctx.setLineDash([8,6])
  ctx.beginPath()
  ctx.roundRect(37,37,w-74,h-74,56)
  ctx.stroke()
  ctx.setLineDash([])
  for(let i=0;i<10;i++) disk(ctx,w/2+(i<5?-1:1)*(64+i%5*37),h-85,i%5===0?7:4,'#fff2cd')
  for(let y=0;y<h;y+=3) {
    ctx.fillStyle=rnd()>.45?'#ffffff10':'#392e4e14'
    ctx.fillRect(0,y,w,1)
  }
  ctx.translate(w/2,h-85)
  emblem(ctx,fabric.motif)
}
