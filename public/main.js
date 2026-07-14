// main.js
import { World, BLOCKS, BLOCK_SIZE } from './world.js';
import { Player } from './player.js';
import { Network } from './network.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
let W, H;
function resize() { W = canvas.width = window.innerWidth; H = canvas.height = window.innerHeight; }
window.addEventListener('resize', resize); resize();

const socket = io();
const network = new Network(socket);
let world;
let localPlayer;
let keys = {};
let particles = [];
let time = 0;
let camera = { x: 0, y: 0, shakeX: 0, shakeY: 0 };
let rainDrops = [];

// --- PROCEDURAL PIXEL ART SPRITE GENERATOR ---
// Creates beautiful 16x16 textures without external files
const spriteCache = {};
function getBlockSprite(id) {
    if (spriteCache[id]) return spriteCache[id];
    let c = document.createElement('canvas');
    c.width = c.height = 16;
    let cx = c.getContext('2d');
    
    // Base colors and pixel noise for texture
    const drawTexturedRect = (color, variance) => {
        for(let x=0; x<16; x++) for(let y=0; y<16; y++) {
            let v = (Math.sin(x*12.9898+y*78.233)*43758.5453)%1 * variance;
            cx.fillStyle = color;
            cx.globalAlpha = 0.8 + v;
            cx.fillRect(x, y, 1, 1);
        }
        cx.globalAlpha = 1;
    };

    if (id === BLOCKS.GRASS) {
        drawTexturedRect('#8B4513', 0.2); // Dirt base
        cx.fillStyle = '#4CAF50'; cx.fillRect(0,0,16,4); // Green top
        for(let i=0; i<16; i+=2) { cx.fillStyle='#388E3C'; cx.fillRect(i, 4, 1, 2); } // Grass blades
    } else if (id === BLOCKS.DIRT) {
        drawTexturedRect('#8B4513', 0.2);
    } else if (id === BLOCKS.STONE) {
        drawTexturedRect('#757575', 0.3);
        cx.fillStyle='#9E9E9E'; cx.fillRect(2,2,4,4); cx.fillRect(10,8,5,5); // Highlights
    } else if (id === BLOCKS.SAND) {
        drawTexturedRect('#F4D03F', 0.1);
    } else if (id === BLOCKS.IRON) {
        drawTexturedRect('#757575', 0.3);
        cx.fillStyle='#B0BEC5'; cx.fillRect(4,4,3,3); cx.fillRect(10,10,4,4); // Ore specks
    } else if (id === BLOCKS.WOOD) {
        drawTexturedRect('#5D4037', 0.1);
        cx.fillStyle='#3E2723'; for(let i=0;i<16;i+=4) cx.fillRect(i,0,2,16); // Wood grain
    } else if (id === BLOCKS.TORCH) {
        cx.fillStyle='#5D4037'; cx.fillRect(7,4,2,12); // Stick
        cx.fillStyle='#FF9800'; cx.fillRect(6,2,4,4); // Flame
    }

    spriteCache[id] = c;
    return c;
}

// Generate Procedural Player Sprite
function drawPlayer(p, isLocal) {
    ctx.save();
    ctx.translate(p.x - camera.x, p.y - camera.y);
    if (p.dir === -1) { ctx.scale(-1, 1); ctx.translate(-12, 0); }
    
    let color = isLocal ? '#2196F3' : '#4CAF50';
    
    // Legs (Animation)
    ctx.fillStyle = '#333';
    let legAnim = Math.sin(Date.now() * 0.01 * Math.abs(p.vx || 0)) * 4;
    ctx.fillRect(2, 20, 4, 8 + legAnim);
    ctx.fillRect(6, 20, 4, 8 - legAnim);
    
    // Body
    ctx.fillStyle = color;
    ctx.fillRect(1, 8, 10, 12);
    
    // Head
    ctx.fillStyle = '#FFCCBC';
    ctx.fillRect(2, 0, 8, 8);
    
    // Eye
    ctx.fillStyle = '#000';
    ctx.fillRect(7, 3, 2, 2);

    ctx.restore();
}

// --- INITIALIZATION ---
socket.on('initWorld', (data) => {
    world = new World(data.seed, data.mods);
    localPlayer = new Player(100, 50, socket.id);
    // Find safe spawn Y
    for(let y=0; y<200; y++) {
        if (world.getBlock(6, y) !== BLOCKS.AIR) {
            localPlayer.y = (y-2) * 16;
            break;
        }
    }
    network.players[data.players] = data.players; // Init existing players
});

// --- INPUT ---
window.addEventListener('keydown', e => { keys[e.code] = true; if(e.code==='Space') e.preventDefault(); });
window.addEventListener('keyup', e => keys[e.code] = false);

// Mouse / Mining / Placing
let mouse = { x: 0, y: 0, down: false, right: false };
canvas.addEventListener('mousemove', e => { mouse.x = e.clientX; mouse.y = e.clientY; });
canvas.addEventListener('mousedown', e => { e.button === 0 ? mouse.down = true : mouse.right = true; });
canvas.addEventListener('mouseup', e => { e.button === 0 ? mouse.down = false : mouse.right = false; });

// Block selection scroll
window.addEventListener('wheel', e => {
    if (!localPlayer) return;
    const blockList = [BLOCKS.DIRT, BLOCKS.STONE, BLOCKS.WOOD, BLOCKS.TORCH, BLOCKS.SAND];
    let idx = blockList.indexOf(localPlayer.selectedBlock);
    localPlayer.selectedBlock = blockList[(idx + (e.deltaY > 0 ? 1 : -1) + blockList.length) % blockList.length];
});

// --- MAIN LOOP ---
function update() {
    if (!world || !localPlayer) { requestAnimationFrame(update); return; }
    time++;

    localPlayer.update(keys, world);
    network.sendPos(localPlayer);

    // Process network block events
    network.events.forEach(ev => {
        if (ev.type === 'block') world.setBlock(ev.data.x, ev.data.y, ev.data.id);
    });
    network.events = [];

    // Mouse Interaction (Mining/Placing)
    let worldMX = Math.floor((mouse.x + camera.x) / 16);
    let worldMY = Math.floor((mouse.y + camera.y) / 16);
    let distToBlock = Math.hypot(localPlayer.x - worldMX*16, localPlayer.y - worldMY*16);

    if (mouse.down && distToBlock < 80) {
        network.breakBlock(worldMX, worldMY);
        // Mining Particles
        for(let i=0; i<3; i++) particles.push({
            x: worldMX*16+8, y: worldMY*16+8, 
            vx: (Math.random()-0.5)*5, vy: -Math.random()*5, 
            life: 20, color: '#888'
        });
    }

    if (mouse.right && distToBlock < 80) {
        if (world.getBlock(worldMX, worldMY) === BLOCKS.AIR && localPlayer.inventory[localPlayer.selectedBlock] > 0) {
            network.placeBlock(worldMX, worldMY, localPlayer.selectedBlock);
            localPlayer.inventory[localPlayer.selectedBlock]--;
        }
    }

    // Smooth Camera
    camera.x += (localPlayer.x - W/2 - camera.x) * 0.1;
    camera.y += (localPlayer.y - H/2 - camera.y) * 0.1;
    
    // Screen Shake Decay
    camera.shakeX *= 0.9; camera.shakeY *= 0.9;

    // Rain (Weather System)
    if (time % 2 === 0) rainDrops.push({ x: Math.random()*W, y: -10, s: 5 + Math.random()*5 });
    rainDrops.forEach(r => r.y += r.s);
    rainDrops = rainDrops.filter(r => r.y < H);

    // Particles
    particles.forEach(p => { p.x += p.vx; p.y += p.vy; p.vy += 0.2; p.life--; });
    particles = particles.filter(p => p.life > 0);

    render();
    requestAnimationFrame(update);
}

function render() {
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    ctx.translate(-camera.x + camera.shakeX, -camera.y + camera.shakeY);

    // 1. Parallax Background
    drawParallax();

    // 2. Day/Night Cycle Lighting Base
    let dayNightAlpha = (Math.sin(time * 0.001) + 1) / 2; // 0 to 1
    let isNight = dayNightAlpha > 0.6;

    // 3. Draw Tiles
    ctx.imageSmoothingEnabled = false; // Pixel art look
    let startX = Math.floor(camera.x / 16) - 1;
    let startY = Math.floor(camera.y / 16) - 1;
    let endX = startX + Math.ceil(W / 16) + 2;
    let endY = startY + Math.ceil(H / 16) + 2;

    for (let y = startY; y < endY; y++) {
        for (let x = startX; x < endX; x++) {
            let blockId = world.getBlock(x, y);
            if (blockId !== BLOCKS.AIR) {
                ctx.drawImage(getBlockSprite(blockId), x * 16, y * 16);
            }
        }
    }

    // 4. Draw Drops
    ctx.fillStyle = '#FFD700';
    network.drops.forEach(d => {
        ctx.fillRect(d.x - 4, d.y - 4, 8, 8);
    });

    // 5. Draw Enemies
    network.enemies.forEach(e => {
        ctx.fillStyle = '#F44336';
        ctx.fillRect(e.x - camera.x > -50 && e.x - camera.x < W+50 ? e.x - 8 : 0, e.y - 8, 16, 16); // Simple culling
        ctx.fillStyle = '#fff'; ctx.fillRect(e.dir === 1 ? e.x : e.x-6, e.y-4, 3, 3);
        // HP Bar
        ctx.fillStyle = '#f00'; ctx.fillRect(e.x-10, e.y-14, 20, 3);
        ctx.fillStyle = '#0f0'; ctx.fillRect(e.x-10, e.y-14, 20 * (e.hp/50), 3);
    });

    // 6. Draw Players
    for (let id in network.players) {
        if (id !== socket.id) drawPlayer(network.players[id], false);
    }
    drawPlayer(localPlayer, true);

    // 7. Draw Particles
    particles.forEach(p => {
        ctx.globalAlpha = p.life / 20;
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
    });
    ctx.globalAlpha = 1;

    // 8. Dynamic Lighting System (Torches & Player)
    if (isNight) {
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = `rgba(0, 0, 50, ${dayNightAlpha * 0.8})`;
        ctx.fillRect(startX*16, startY*16, (endX-startX)*16, (endY-startY)*16);
        
        ctx.globalCompositeOperation = 'destination-out';
        
        // Player light
        drawLight(localPlayer.x + 6, localPlayer.y + 14, 120);
        
        // Torch lights (search nearby tiles for performance)
        for (let y = startY; y < endY; y++) {
            for (let x = startX; x < endX; x++) {
                if (world.getBlock(x, y) === BLOCKS.TORCH) drawLight(x*16+8, y*16+8, 100);
            }
        }
        ctx.globalCompositeOperation = 'source-over';
    }

    // Mouse cursor highlight
    let mx = Math.floor((mouse.x + camera.x) / 16) * 16;
    let my = Math.floor((mouse.y + camera.y) / 16) * 16;
    ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 2;
    ctx.strokeRect(mx, my, 16, 16);

    ctx.restore(); // End camera transform

    // 9. Weather (Drawn on screen space)
    if (isNight) {
        ctx.strokeStyle = 'rgba(150, 200, 255, 0.3)'; ctx.lineWidth = 1;
        rainDrops.forEach(r => { ctx.beginPath(); ctx.moveTo(r.x, r.y); ctx.lineTo(r.x-2, r.y+r.s); ctx.stroke(); });
    }

    // 10. UI
    drawUI();
}

function drawLight(x, y, radius) {
    let gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, 'rgba(255, 255, 255, 1)');
    gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function drawParallax() {
    // Sky
    let grad = ctx.createLinearGradient(0, -200, 0, H);
    grad.addColorStop(0, '#87CEEB'); grad.addColorStop(1, '#E0F7FA');
    ctx.fillStyle = grad; ctx.fillRect(-1000, -500, WORLD_W * 16 + 2000, 1000);

    // Far Mountains (slow parallax)
    ctx.fillStyle = '#81C784';
    for(let i=0; i<WORLD_W; i+=80) {
        let h = 100 + Math.sin(i*0.05)*50;
        ctx.fillRect(i*16 - (camera.x*0.2), 100 - h - (camera.y*0.2), 1280, h+200);
    }
    
    // Near Trees (faster parallax)
    ctx.fillStyle = '#388E3C';
    for(let i=0; i<WORLD_W; i+=20) {
        if(Math.sin(i*2.5)>0) continue;
        ctx.fillRect(i*16 - (camera.x*0.5), 50 - (camera.y*0.5), 32, 80);
        ctx.fillStyle='#2E7D32'; ctx.beginPath(); ctx.arc(i*16+16 - (camera.x*0.5), 50 - (camera.y*0.5), 30, 0, Math.PI*2); ctx.fill();
        ctx.fillStyle = '#388E3C';
    }
}

function drawUI() {
    // Hotbar
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(W/2 - 100, H - 50, 200, 40);
    const blockList = [BLOCKS.DIRT, BLOCKS.STONE, BLOCKS.WOOD, BLOCKS.TORCH, BLOCKS.SAND];
    blockList.forEach((id, i) => {
        let x = W/2 - 90 + i * 40;
        ctx.drawImage(getBlockSprite(id), x, H - 45, 32, 32);
        if (id === localPlayer.selectedBlock) {
            ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
            ctx.strokeRect(x-2, H-47, 36, 36);
        }
        // Quantity
        ctx.fillStyle = '#fff'; ctx.font = '12px Arial';
        ctx.fillText(localPlayer.inventory[id] || 0, x + 20, H - 15);
    });
}

update();