/*
    ____   ____.___    _________       _____  __                                 
\   \ /   /|   |  /   _____/ _____/ ____\/  |___  _  _______ _______   ____  
 \   Y   / |   |  \_____  \ /  _ \   __\\   __\ \/ \/ /\__  \\_  __ \_/ __ \ 
  \     /  |   |  /        (  <_> )  |   |  |  \     /  / __ \|  | \/\  ___/ 
   \___/   |___| /_______  /\____/|__|   |__|   \/\_/  (____  /__|    \___  >
                         \/                                 \/            \/ 
                         
    © 2023-2026 VI Software and contributors.

    License: GNU Affero General Public License v3.0 (AGPL-3.0)
    https://www.gnu.org/licenses/agpl-3.0.en.html

    This program is distributed in the hope that it will be useful, but WITHOUT 
    ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or 
    FITNESS FOR A PARTICULAR PURPOSE. See the license for more details.

    GitHub:  https://github.com/VI-Software
    Website: https://visoftware.dev
*/

const { ipcRenderer } = require('electron')

const progress = document.getElementById('splashProgress')
const text = document.getElementById('splashProgressText')

function setProgress(pct, message) {
    const value = Math.max(0, Math.min(100, pct))
    if (progress) progress.setAttribute('aria-valuenow', String(value))
    if (!text) return
    if (message) text.textContent = message
    else if (value >= 100) text.textContent = 'Slowly but surely'
}

ipcRenderer.on('splash-progress', (_ev, payload) => {
    if (!payload) return
    const pct = typeof payload.percent === 'number' ? payload.percent : 0
    setProgress(pct, payload.message || 'Please wait')
})

ipcRenderer.on('splash-message', (_ev, message) => {
    if (message && text) text.textContent = message
})

ipcRenderer.on('splash-done', () => setProgress(100, 'Almost there'))

ipcRenderer.on('splash-optimize-display', () => {
    setProgress(50, 'Finalizing setup...')
})

function createBgTiles() {
    const container = document.getElementById('splashBgTiles')
    if (!container) return

    const basePath = 'assets/images/splash/'
    const imgs = []
    for (let i = 0; i <= 11; i++) imgs.push(basePath + i + '.jpg')

    const tileSize = 180
    const tileGap = 2
    const patternSize = 4
    const tileStep = tileSize + tileGap
    const pattern = []

    for (let r = 0; r < patternSize; r++) {
        pattern[r] = []
        for (let c = 0; c < patternSize; c++) {
            let available = imgs.slice()
            if (c > 0) {
                const leftImg = pattern[r][c - 1]
                available = available.filter(img => img !== leftImg)
            }
            if (r > 0) {
                const aboveImg = pattern[r - 1][c]
                available = available.filter(img => img !== aboveImg)
            }
            pattern[r][c] = available[Math.floor(Math.random() * available.length)]
        }
    }

    const cols = Math.ceil(window.innerWidth / tileStep) + patternSize + 2
    const rows = Math.ceil(window.innerHeight / tileStep) + patternSize + 2
    const tilesContainer = document.createElement('div')
    tilesContainer.className = 'splashTilesContainer'
    tilesContainer.style.gridTemplateColumns = `repeat(${cols}, ${tileSize}px)`
    tilesContainer.style.gridAutoRows = `${tileSize}px`
    tilesContainer.style.gap = `${tileGap}px`
    tilesContainer.style.left = `-${tileSize}px`
    tilesContainer.style.top = `-${tileSize}px`
    const drift = patternSize * tileStep
    tilesContainer.style.setProperty('--splash-drift-x', `-${drift}px`)
    tilesContainer.style.setProperty('--splash-drift-y', `-${drift}px`)

    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
            const tile = document.createElement('div')
            tile.className = 'splashTile'
            const img = document.createElement('img')
            img.src = pattern[r % patternSize][c % patternSize]
            img.alt = ''
            img.decoding = 'async'
            tile.appendChild(img)
            tilesContainer.appendChild(tile)
        }
    }

    container.appendChild(tilesContainer)
    const dim = document.createElement('div')
    dim.className = 'splashTilesDim'
    container.appendChild(dim)
}

// Christmas Snowflakes for Splash Screen (December only, not toggleable)
function initChristmasSnowflakes() {
    const now = new Date()
    if (now.getMonth() !== 11) return 
    
    const container = document.createElement('div')
    container.id = 'christmasSnowflakesContainer'
    document.body.appendChild(container)
    
    function createSnowflake(randomY = false) {
        const snowflake = document.createElement('div')
        snowflake.classList.add('snowflake', 'small')
        snowflake.innerHTML = '❄'
        snowflake.style.left = Math.random() * window.innerWidth + 'px'
        
        if (randomY) {
            snowflake.style.top = Math.random() * window.innerHeight + 'px'
        }
        
        snowflake.style.animationDuration = (Math.random() * 5 + 8) + 's'
        snowflake.style.animationDelay = '0s'
        container.appendChild(snowflake)
        setTimeout(() => snowflake.remove(), 15000)
    }
    
    // Creates 25 snowflakes IMMEDIATELY at random positions across the screen
    for (let i = 0; i < 25; i++) {
        createSnowflake(true)
    }
    
    // creates more (snowflakes) from the top
    const interval = setInterval(() => createSnowflake(false), 600)
    
    window.addEventListener('beforeunload', () => clearInterval(interval))
}

const avatar = document.getElementById('splashAvatar')
if (avatar) {
    avatar.addEventListener('error', () => {
        avatar.src = 'assets/images/vis-icon.png'
    }, { once: true })
}

createBgTiles()

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initChristmasSnowflakes)
} else {
    initChristmasSnowflakes()
}
