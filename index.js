/*
    ____   ____.___    _________       _____  __                                 
\   \ /   /|   |  /   _____/ _____/ ____\/  |___  _  _______ _______   ____  
 \   Y   / |   |  \_____  \ /  _ \   __\\   __\ \/ \/ /\__  \\_  __ \_/ __ \ 
  \     /  |   |  /        (  <_> )  |   |  |  \     /  / __ \|  | \/\  ___/ 
   \___/   |___| /_______  /\____/|__|   |__|   \/\_/  (____  /__|    \___  >
                         \/                                 \/            \/ 
                         
    © 2023-2026 VI Software and contributors.
    Portions © 2017-2026 Daniel D. Scalzi. Licensed under the MIT License.

    License: GNU Affero General Public License v3.0 (AGPL-3.0)
    https://www.gnu.org/licenses/agpl-3.0.en.html

    This program is distributed in the hope that it will be useful, but WITHOUT 
    ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or 
    FITNESS FOR A PARTICULAR PURPOSE. See the license for more details.

    GitHub:  https://github.com/VI-Software
    Website: https://visoftware.dev
*/


const remoteMain = require('@electron/remote/main')
remoteMain.initialize()

// Requirements
const { app, BrowserWindow, ipcMain, Menu, Tray } = require('electron')
const autoUpdater = require('electron-updater').autoUpdater
const ejse = require('ejs-electron')
const fs = require('fs')
const isDev = require('./app/assets/js/isdev')
const path = require('path')
const semver = require('semver')
const { pathToFileURL } = require('url')
const LangLoader = require('./app/assets/js/langloader')
const ConfigManager = require('./app/assets/js/configmanager')
const { DistroAPI } = require('./app/assets/js/distromanager')
const ModStoreManager = require('./app/assets/js/modstoremanager')
const pjson = require('./package.json')
const { Client: DiscordRPCClient } = require('@visoftware/discord-rpc')
let isExitingThroughTray = false

let discordClient = null
let discordActivity = null

// Without a channel, electron-updater's GitHubProvider only sees releases
// with the installed version's own prerelease tag.
function installedUpdateChannel() {
    const preRelComp = semver.prerelease(app.getVersion())
    if (preRelComp != null && preRelComp.length > 0) {
        const tag = String(preRelComp[0]).toLowerCase()
        if (tag.includes('canary')) return 'canary'
        if (tag.includes('nightly')) return 'nightly'
    }
    return null
}

function applyUpdateChannelConfiguration() {
    const selected = ConfigManager.getChannel() // 'canary' | 'nightly' | null (stable)
    // An imported 'latest' channel means stable.
    const prereleaseSelected = selected === 'canary' || selected === 'nightly'

    autoUpdater.allowPrerelease = prereleaseSelected
    autoUpdater.channel = prereleaseSelected ? selected : 'latest'

    // The channel setter forces allowDowngrade to true, so decide it afterwards.
    autoUpdater.allowDowngrade = installedUpdateChannel() !== (prereleaseSelected ? selected : null)

    if (isDev) {
        autoUpdater.autoInstallOnAppQuit = false
        autoUpdater.updateConfigPath = path.join(__dirname, 'dev-app-update.yml')
    }
    if (process.platform === 'darwin') {
        // DMG builds cannot be updated in place.
        autoUpdater.autoDownload = false
    }

    autoUpdater.requestHeaders = {
        'User-Agent': 'VI-Software-Launcher/' + pjson.version
    }
    autoUpdater.timeout = 180000 // 3 min timeout

    // Set installer options to skip user/system level prompt on Windows
    if (process.platform === 'win32') {
        autoUpdater.installerOptions = {
            perMachine: false,  // Force per-user installation, to skip that prompt
            args: ['/S']
        }
    }
}

function initAutoUpdater(event) {
    applyUpdateChannelConfiguration()

    autoUpdater.on('update-available', (info) => {
        event.sender.send('autoUpdateNotification', 'update-available', info)
    })
    autoUpdater.on('update-downloaded', (info) => {
        event.sender.send('autoUpdateNotification', 'update-downloaded', info)
    })
    autoUpdater.on('update-not-available', (info) => {
        event.sender.send('autoUpdateNotification', 'update-not-available', info)
    })
    autoUpdater.on('checking-for-update', () => {
        event.sender.send('autoUpdateNotification', 'checking-for-update')
    })
    autoUpdater.on('error', (err) => {
        event.sender.send('autoUpdateNotification', 'realerror', err)
    })
    autoUpdater.on('download-progress', (progress) => {
        event.sender.send('autoUpdateNotification', 'download-progress', progress)
    })
}

// Forward autoUpdater events to the splash renderer and run the update check
// that blocks the boot.
let splashUpdateListenersAttached = false
function configureAutoUpdaterForSplash() {
    try {
        applyUpdateChannelConfiguration()

        // Re-applying the channel configuration is harmless; stacking listeners is not.
        if (splashUpdateListenersAttached) return
        splashUpdateListenersAttached = true

        autoUpdater.on('checking-for-update', () => {
            try { if (splashWin && splashWin.webContents) splashWin.webContents.send('autoUpdateNotification', 'checking-for-update') } catch { void 0 }
        })

        autoUpdater.on('update-available', (info) => {
            try { if (splashWin && splashWin.webContents) splashWin.webContents.send('autoUpdateNotification', 'update-available', info) } catch { void 0 }
        })

        autoUpdater.on('update-not-available', (info) => {
            try { if (splashWin && splashWin.webContents) splashWin.webContents.send('autoUpdateNotification', 'update-not-available', info) } catch { void 0 }
        })

        autoUpdater.on('error', (err) => {
            try { if (splashWin && splashWin.webContents) splashWin.webContents.send('autoUpdateNotification', 'realerror', err) } catch { void 0 }
        })

        // progress during download
        autoUpdater.on('download-progress', (progress) => {
            try {
                const percent = progress && progress.percent ? Math.floor(progress.percent) : 0
                const transferredMB = progress && progress.transferred ? (progress.transferred / (1024 * 1024)).toFixed(1) : '0'
                const totalMB = progress && progress.total ? (progress.total / (1024 * 1024)).toFixed(1) : '0'
                if (splashWin && splashWin.webContents) splashWin.webContents.send('splash-progress', { percent, message: `Downloading ${transferredMB}mb / ${totalMB}mb` })
                if (splashWin && splashWin.webContents) splashWin.webContents.send('autoUpdateNotification', 'download-progress', progress)
            } catch { void 0 }
        })

        autoUpdater.on('update-downloaded', (info) => {
            try {
                if (splashWin && splashWin.webContents) splashWin.webContents.send('autoUpdateNotification', 'update-downloaded', info)
                if (splashWin && splashWin.webContents) splashWin.webContents.send('splash-message', 'Installing update...')
            } catch { void 0 }
            // On macOS the user installs the downloaded DMG manually.
            if (!isDev && process.platform !== 'darwin') {
                // Install immediately and restart automatically
                setTimeout(() => {
                    try { autoUpdater.quitAndInstall() } catch (err) { console.error('Failed to quit and install update', err) }
                }, 1000)
            }
        })

        try {
            // Auto update is handled by distributionIndexDone
        } catch { /* ignore */ }
    } catch (err) {
        console.error('Failed to configure auto-updater for splash', err)
    }
}

// Open channel to listen for update actions.
ipcMain.on('autoUpdateAction', (event, arg, data) => {
    switch (arg) {
        case 'initAutoUpdater':
            console.log('Initializing auto updater.')
            initAutoUpdater(event)
            event.sender.send('autoUpdateNotification', 'ready')
            break
        case 'checkForUpdate':
            autoUpdater.checkForUpdates()
                .catch(err => {
                    event.sender.send('autoUpdateNotification', 'realerror', err)
                })
            break
        case 'installUpdateNow':
            autoUpdater.quitAndInstall()
            break
        default:
            console.log('Unknown argument', arg)
            break
    }
})
// Redirect distribution index event from preloader to renderer.
ipcMain.on('distributionIndexDone', (event, res) => {
    event.sender.send('distributionIndexDone', res)
})


// Handle app restart request
ipcMain.on('restart-app', () => {
    const { spawn } = require('child_process')

    // Set flag to bypass tray quit prevention
    isExitingThroughTray = true
    app.isQuitting = true

    // AppImage workaround
    // see: https://github.com/electron-userland/electron-builder/issues/1727
    if (app.isPackaged && process.env.APPIMAGE) {
        // Spawn detached process to avoid EPIPE errors
        spawn(process.env.APPIMAGE, process.argv.slice(1), {
            detached: true,
            stdio: 'ignore'
        }).unref()
        app.quit()
    } else {
        app.relaunch()
        app.exit(0)
    }
})

// Forward splash progress/messages from preloader (which sends to main)
// back to the splash window renderer so the UI can update.
ipcMain.on('splash-progress', (_event, payload) => {
    try {
        if (splashWin && splashWin.webContents) splashWin.webContents.send('splash-progress', payload)
    } catch { /* best-effort forward */ }
})
ipcMain.on('splash-message', (_event, message) => {
    try {
        if (splashWin && splashWin.webContents) splashWin.webContents.send('splash-message', message)
    } catch { /* best-effort forward */ }
})
ipcMain.on('splash-done', (_event) => {
    try {
        if (splashWin && splashWin.webContents) splashWin.webContents.send('splash-done')
    } catch { /* best-effort forward */ }
})


// Discord RPC IPC handlers
// We run the Discord RPC client in the main process because we need full Node API support
ipcMain.on('discord-rpc-init', (_event, data) => {
    const { genSettings, servSettings, initialDetails, state } = data

    if (discordClient) {
        try {
            discordClient.destroy()
        } catch { /* doop */ }
        discordClient = null
    }

    discordClient = new DiscordRPCClient({
        clientId: genSettings.clientId
    })

    discordActivity = {
        details: initialDetails,
        state: state,
        largeImageKey: servSettings.largeImageKey,
        largeImageText: servSettings.largeImageText,
        smallImageKey: genSettings.smallImageKey,
        smallImageText: genSettings.smallImageText,
        startTimestamp: new Date().getTime(),
        instance: false
    }

    discordClient.on('ready', () => {
        win.webContents.send('main-log', '[DiscordWrapper] Discord RPC Connected')
        discordClient.user?.setActivity(discordActivity)
    })

    discordClient.login().catch(error => {
        if (error.message.includes('ENOENT')) {
            win.webContents.send('main-log', '[DiscordWrapper] Unable to initialize Discord Rich Presence, no client detected.')
        } else {
            win.webContents.send('main-log', '[DiscordWrapper] Unable to initialize Discord Rich Presence: ' + error.message)
        }
    })
})

ipcMain.on('discord-rpc-update-details', (_event, details) => {
    if (discordActivity && discordClient) {
        discordActivity.details = details
        discordClient.user?.setActivity(discordActivity)
    }
})

ipcMain.on('discord-rpc-shutdown', (_event) => {
    if (discordClient) {
        try {
            discordClient.user?.clearActivity()
            discordClient.destroy()
        } catch { /* ignore */ }
        discordClient = null
        discordActivity = null
    }
})

// Handle legal acceptance/decline from legal window
let legalWin
// When true, temporarily suppress global dialog IPC handlers because
// we are running the early dialog flow which awaits those same events.
let suppressDialogIPC = false
let ranInitialDialogs = false
ipcMain.on('legal-accepted', (event) => {
    if (suppressDialogIPC) {
        return
    }
    try {
        ConfigManager.load()
    } catch (err) {
        console.error('Error loading config before setting legal acceptance', err)
    }
    ConfigManager.setLegalAccepted(pjson.version)
    if (legalWin) {
        try { legalWin.close() } catch (e) { console.error('Error closing legal window after acceptance', e) }
    }

    // Show main window after legal acceptance
    try {
        if (!win) {
            createWindow()
            createMenu()
            createTray()

            // If the splash is already closed, show main window once it's ready
            if (!splashWin && win) {
                try {
                    win.once && win.once('ready-to-show', () => {
                        try { if (win.isMinimized && win.isMinimized()) win.restore(); win.show(); win.focus() } catch (e) { console.error('Error showing main window after ready-to-show', e) }
                    })
                } catch (e) { console.error('Error attaching ready-to-show for main window', e) }
                // Also attempt an immediate show/focus with a brief alwaysOnTop
                // toggle to force the window to the foreground on platforms where
                // windows may remain in background but only if splash is no longer visible.
                if (!splashWin) {
                    try {
                        try { if (win.isMinimized && win.isMinimized()) win.restore() } catch { void 0 }
                        try { win.setAlwaysOnTop(true) } catch { void 0 }
                        try { win.show(); win.focus() } catch (e) { console.error('Error forcing main window visible immediately after creation', e) }
                        setTimeout(() => { try { win.setAlwaysOnTop(false) } catch { void 0 } }, 250)
                    } catch (e) { console.error('Immediate show/focus attempt failed', e) }
                }
            }
        } else {
            try { if (win.isMinimized && win.isMinimized()) win.restore(); win.show(); win.focus() } catch (e) { console.error('Error showing existing main window after legal acceptance', e) }
        }
    } catch (err) {
        console.error('Error starting launcher after legal acceptance', err)
    }
})

ipcMain.on('legal-declined', (event) => {
    // User declined legal notices. We'll just quit the app.
    app.quit()
})

// Mod Store window IPC handler
ipcMain.on('open-mod-store', () => {
    createModStoreWindow()
})

// IPC handlers for modstore
ipcMain.handle('modstore-get-common-directory', () => {
    return ConfigManager.getCommonDirectory()
})

ipcMain.handle('modstore-get-instance-directory', () => {
    return ConfigManager.getInstanceDirectory()
})

ipcMain.handle('modstore-is-modstore-enabled', () => {
    return ConfigManager.isModStoreEnabled()
})

ipcMain.handle('modstore-get-selected-server', () => {
    // hacky way to refresh the config in case it was changed before sending the reply. 
    // TODO: Make this more politically correct by adding a refresh method to the ConfigManager.
    ConfigManager.load() 
    return ConfigManager.getSelectedServer()
})

ipcMain.handle('modstore-set-selected-server', (event, id) => {
    ConfigManager.setSelectedServer(id)
    ConfigManager.save()
})

ipcMain.handle('modstore-get-server-by-id', async (event, id) => {
    DistroAPI['commonDir'] = ConfigManager.getCommonDirectory()
    DistroAPI['instanceDir'] = ConfigManager.getInstanceDirectory()
    const selectedAccount = ConfigManager.getSelectedAccount()
    DistroAPI['authHeaders'] = selectedAccount?.accessToken
        ? { 'authorization': selectedAccount.accessToken }
        : { 'authorization': 'public-servers' }
    const distro = await DistroAPI.getDistribution()
    return distro.getServerById(id)
})

ipcMain.on('modstore-log', (event, level, message) => {
    const { LoggerUtil } = require('@visoftware/vis-launcher-core')
    const logger = LoggerUtil.getLogger('ModStore')
    logger[level](message)
})

ipcMain.on('modstore-window-close', (event) => {
    if (modStoreWin && !modStoreWin.isDestroyed()) {
        modStoreWin.close()
    }
})

ipcMain.on('modstore-window-minimize', (event) => {
    if (modStoreWin && !modStoreWin.isDestroyed()) {
        modStoreWin.minimize()
    }
})

ipcMain.on('modstore-window-maximize', (event) => {
    if (modStoreWin && !modStoreWin.isDestroyed()) {
        if (modStoreWin.isMaximized()) {
            modStoreWin.unmaximize()
        } else {
            modStoreWin.maximize()
        }
    }
})

// ModStoreManager delegated handlers
ipcMain.handle('modstore-search-mods', async (event, options) => {
    return await ModStoreManager.searchMods(options)
})

ipcMain.handle('modstore-get-mod-details', async (event, modId) => {
    return await ModStoreManager.getModDetails(modId)
})

ipcMain.handle('modstore-get-mod-versions', async (event, modId, options) => {
    return await ModStoreManager.getModVersions(modId, options)
})

ipcMain.handle('modstore-get-version-details', async (event, versionId) => {
    return await ModStoreManager.getVersionDetails(versionId)
})

ipcMain.handle('modstore-get-categories', async () => {
    return await ModStoreManager.getCategories()
})

ipcMain.handle('modstore-get-loaders', async () => {
    return await ModStoreManager.getLoaders()
})

ipcMain.handle('modstore-get-game-versions', async () => {
    return await ModStoreManager.getGameVersions()
})

ipcMain.handle('modstore-scan-user-mods', async (event, serverId) => {
    const instanceDir = ConfigManager.getInstanceDirectory()
    const fs = require('fs-extra')
    const path = require('path')

    if (!instanceDir || !serverId) {
        return []
    }

    try {
        const modsDir = path.join(instanceDir, serverId, 'mods')
        if (await fs.pathExists(modsDir)) {
            const files = await fs.readdir(modsDir)
            return files.filter((f) => f.endsWith('.jar')).map((f) => f.toLowerCase())
        }
    } catch (error) {
        const { LoggerUtil } = require('@visoftware/vis-launcher-core')
        const logger = LoggerUtil.getLogger('ModStore')
        logger.warn('Failed to scan user mods directory:', error.message)
    }

    return []
})

ipcMain.handle('modstore-install-mod', async (event, version, serverId) => {
    const instanceDir = ConfigManager.getInstanceDirectory()
    const path = require('path')

    if (!instanceDir || !serverId) {
        throw new Error('Instance directory or server ID is not available')
    }

    const modsDir = path.join(instanceDir, serverId, 'mods')
    return await ModStoreManager.installMod(version, modsDir)
})

ipcMain.handle('modstore-remove-mod', async (event, modSlug, serverId, filesToRemove) => {
    const instanceDir = ConfigManager.getInstanceDirectory()
    const path = require('path')

    if (!instanceDir || !serverId) {
        throw new Error('Instance directory or server ID is not available')
    }

    const modsDir = path.join(instanceDir, serverId, 'mods')
    return await ModStoreManager.removeMod(modSlug, modsDir, filesToRemove)
})

// Disable hardware acceleration.
// https://electronjs.org/docs/tutorial/offscreen-rendering
app.disableHardwareAcceleration()


// Keep a global reference of the window object, if you don't, the window will
// be closed automatically when the JavaScript object is garbage collected.
let win
let splashWin
let modStoreWin
// Timestamp (ms) when splash was shown. Used to enforce a minimum display time.
let splashShownAt = 0

function createWindow() {
    // Determine if the version includes 'nightly' or 'canary' to enable prerelease features
    const isNightly = pjson.version.includes('nightly')
    const isCanary = pjson.version.includes('canary')

    win = new BrowserWindow({
        width: 980,
        height: 552,
        icon: getPlatformIcon('vis-icon'),
        frame: false,
        show: false,
        webPreferences: {
            preload: path.join(__dirname, 'app', 'assets', 'js', 'preloader.js'),
            nodeIntegration: true,
            contextIsolation: false,
            devTools: ConfigManager.getChannel() !== 'latest'
        },
        backgroundColor: '#171614'
    })
    remoteMain.enable(win.webContents)

    const data = {
        bkid: Math.floor((Math.random() * fs.readdirSync(path.join(__dirname, 'app', 'assets', 'images', 'backgrounds')).length)),
        lang: (str, placeHolders) => LangLoader.queryEJS(str, placeHolders),
        isNightly: isNightly,
        isCanary: isCanary
    }
    Object.entries(data).forEach(([key, val]) => ejse.data(key, val))

    win.loadURL(pathToFileURL(path.join(__dirname, 'app', 'app.ejs')).toString())

    // Intentionally do not show main window here. The splash controls
    // when the main window becomes visible to avoid exposing the UI
    // before startup checks finish.

    // Open devtools immediately if requested via CLI flag in development mode
    if (isDev && (process.argv.includes('--devtools') || process.argv.includes('-d'))) {
        try {
            win.webContents.openDevTools({ mode: 'detach' })
        } catch (err) {
            console.warn('Failed to open devtools:', err.message)
        }
    }

    win.removeMenu()

    win.resizable = true

    win.on('close', (event) => {
        if (!app.isQuitting && !isExitingThroughTray) {
            event.preventDefault()
            win.hide()
        }

        return false
    })

    win.on('closed', () => {
        win = null
    })
}

function createSplashWindow() {
    const selectedAccount = ConfigManager.isLoaded() ? ConfigManager.getSelectedAccount() : null
    ejse.data('splashAccount', selectedAccount && selectedAccount.displayName ? {
        displayName: selectedAccount.displayName,
        uuid: selectedAccount.uuid
    } : null)

    splashWin = new BrowserWindow({
        width: 640,
        height: 420,
        frame: false,
        resizable: false,
        alwaysOnTop: true,
        modal: false,
        show: false,
        backgroundColor: '#000',
        icon: getPlatformIcon('vis-icon'),
        title: 'VI Software Launcher',
        ...(process.platform === 'win32' ? { type: 'splash' } : {}),
        webPreferences: {
            preload: path.join(__dirname, 'app', 'assets', 'js', 'preloader.js'),
            nodeIntegration: true,
            contextIsolation: false
        }
    })
    remoteMain.enable(splashWin.webContents)
    splashWin.removeMenu()
    splashWin.loadURL(pathToFileURL(path.join(__dirname, 'app', 'splash.ejs')).toString())
    // record shown time now as a fallback in case 'ready-to-show' fires later
    splashShownAt = Date.now()
    splashWin.once('ready-to-show', () => {
        splashShownAt = Date.now()
        splashWin.show()
    })
    splashWin.on('closed', () => { splashWin = null })
}

function createModStoreWindow() {
    // Don't create if already exists
    if (modStoreWin && !modStoreWin.isDestroyed()) {
        modStoreWin.focus()
        return
    }

    modStoreWin = new BrowserWindow({
        width: 1200,
        height: 800,
        minWidth: 900,
        minHeight: 600,
        ...(process.platform === 'linux' && process.env.XDG_SESSION_TYPE === 'wayland' ? {} : { parent: win }),
        modal: false,
        icon: getPlatformIcon('vis-icon'),
        frame: false,
        show: false,
        backgroundColor: '#1a1a2e',
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            preload: path.join(__dirname, 'app', 'assets', 'js', 'modstore-preload.js'),
            sandbox: false,
            devTools: isDev
        }
    })

    const data = {
        lang: (str, placeHolders) => LangLoader.queryEJS(str, placeHolders),
        LangLoader: LangLoader
    }
    Object.entries(data).forEach(([key, val]) => ejse.data(key, val))

    const showModStoreWindow = () => {
        if (!modStoreWin || modStoreWin.isDestroyed()) return
        modStoreWin.show()
        modStoreWin.focus()
        if (isDev && (process.argv.includes('--devtools') || process.argv.includes('-d'))) {
            try {
                modStoreWin.webContents.openDevTools({ mode: 'detach' })
            } catch (err) {
                console.warn('Failed to open devtools:', err.message)
            }
        }
    }

    modStoreWin.webContents.once('did-finish-load', showModStoreWindow)
    modStoreWin.once('ready-to-show', showModStoreWindow)
    modStoreWin.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
        if (isMainFrame) {
            console.error(`Failed to load mod store (${errorCode}): ${errorDescription} (${validatedURL})`)
        }
    })
    modStoreWin.loadURL(pathToFileURL(path.join(__dirname, 'app', 'modstore.ejs')).toString())
    modStoreWin.removeMenu()

    modStoreWin.on('closed', () => {
        modStoreWin = null
    })
}

function createMenu() {

    if (process.platform === 'darwin') {

        // Extend default included application menu to continue support for quit keyboard shortcut
        let applicationSubMenu = {
            label: 'VI Software Launcher',
            submenu: [{
                label: 'About VI Software Launcher',
                selector: 'orderFrontStandardAboutPanel:'
            }, {
                type: 'separator'
            }, {
                label: 'Quit VI Software Launcher',
                accelerator: 'Command+Q',
                click: quitApp
            }]
        }

        // New edit menu adds support for text-editing keyboard shortcuts
        let editSubMenu = {
            label: 'Editar',
            submenu: [{
                label: 'Deshacer',
                accelerator: 'CmdOrCtrl+Z',
                selector: 'undo:'
            }, {
                label: 'Rehacer',
                accelerator: 'Shift+CmdOrCtrl+Z',
                selector: 'redo:'
            }, {
                type: 'separator'
            }, {
                label: 'Cortar',
                accelerator: 'CmdOrCtrl+X',
                selector: 'cut:'
            }, {
                label: 'Copiar',
                accelerator: 'CmdOrCtrl+C',
                selector: 'copy:'
            }, {
                label: 'Pegar',
                accelerator: 'CmdOrCtrl+V',
                selector: 'paste:'
            }, {
                label: 'Seleccionar todo',
                accelerator: 'CmdOrCtrl+A',
                selector: 'selectAll:'
            }]
        }

        // Bundle submenus into a single template and build a menu object with it
        let menuTemplate = [applicationSubMenu, editSubMenu]
        let menuObject = Menu.buildFromTemplate(menuTemplate)

        // Assign it to the application
        Menu.setApplicationMenu(menuObject)

    } else if (process.platform === 'linux') {
        Menu.setApplicationMenu(Menu.buildFromTemplate([{
            label: 'File',
            submenu: [{
                label: 'Quit VI Software Launcher',
                accelerator: 'Ctrl+Q',
                click: quitApp
            }]
        }]))
    }
}

function quitApp() {
    app.isQuitting = true
    app.quit()
}


function getPlatformIcon(filename) {
    let ext
    switch (process.platform) {
        case 'win32':
            ext = 'ico'
            break
        case 'darwin':
        case 'linux':
        default:
            ext = 'png'
            break
    }

    return path.join(__dirname, 'app', 'assets', 'images', `${filename}.${ext}`)
}

function createTray() {
    tray = new Tray(path.join(__dirname, 'app', 'assets', 'images', 'vis-tray.png'))

    const trayMenuTemplate = [
        {
            label: 'Open',
            click: function () {
                win.show()
            }
        },
        {
            label: 'Quit',
            click: function () {
                isExitingThroughTray = true
                app.quit()
            }
        }
    ]

    let trayMenu = Menu.buildFromTemplate(trayMenuTemplate)
    tray.setContextMenu(trayMenu)
    tray.setToolTip('VI Software Launcher')

    tray.on('click', () => {
        win.isVisible() ? win.hide() : win.show()
    })
}

const gotTheLock = app.requestSingleInstanceLock()

if (!gotTheLock) {
    app.quit()
} else {
    app.on('second-instance', (event, commandLine, workingDirectory) => {
        // Someone or something tried to run a second instance of our APP, we should focus our window.
        if (win) {
            if (win.isMinimized()) win.restore()
            win.focus()
            win.show()
        }
    })

    app.whenReady().then(async () => {
        let locale = ''
        try {
            // Get the user's preferred system languages (returns array of BCP 47 language tags)
            const systemLanguages = app.getPreferredSystemLanguages()

            // Use the first preferred language, or fall back to getLocale() if empty
            locale = systemLanguages && systemLanguages.length > 0 ? systemLanguages[0] : app.getLocale()

            if (locale) {
                locale = locale.replace(/_/g, '-')
            }
        } catch (error) {
            console.error('Error detecting system locale:', error)
            locale = 'en-US'
        }

        LangLoader.setupLanguage(locale)

        function startAfterPrechecks() {

            if (!ConfigManager.getLegalAccepted()) {
                // Parent the legal window to the main window if it exists,
                // otherwise parent to the splash so it will appear above it
                // during startup.
                legalWin = new BrowserWindow({
                    width: 960,
                    height: 720,
                    resizable: false,
                    modal: !!(win || splashWin),
                    parent: win || splashWin || null,
                    show: false,
                    icon: getPlatformIcon('vis-icon'),
                    webPreferences: {
                        nodeIntegration: true,
                        contextIsolation: false
                    }
                })
                remoteMain.enable(legalWin.webContents)
                ejse.data('version', pjson.version)
                legalWin.loadURL(pathToFileURL(path.join(__dirname, 'app', 'legal.ejs')).toString())
                legalWin.removeMenu()
                // Show the legal dialog once ready; it will appear above the
                // splash if parented correctly.
                legalWin.once('ready-to-show', () => { legalWin.show() })
                legalWin.on('closed', () => { legalWin = null })
            } else {
                createWindow()
                createMenu()
                createTray()
                // If splash was used previously, ensure the main window is shown
                try {
                    if (!splashWin && win) {
                        win.once && win.once('ready-to-show', () => {
                            try { if (win.isMinimized && win.isMinimized()) win.restore(); win.show() } catch { void 0 }
                        })
                    }
                } catch { void 0 }
                // Attempt an immediate show/focus with a brief alwaysOnTop toggle
                // but only if splash is no longer visible.
                if (!splashWin) {
                    try {
                        try { if (win && win.isMinimized && win.isMinimized()) win.restore() } catch { void 0 }
                        try { if (win) win.setAlwaysOnTop(true) } catch { void 0 }
                        try { if (win) { win.show(); win.focus() } } catch (e) { console.error('Error forcing main window visible in startAfterPrechecks', e) }
                        setTimeout(() => { try { if (win) win.setAlwaysOnTop(false) } catch { void 0 } }, 250)
                    } catch (e) { console.error('Immediate show/focus attempt in startAfterPrechecks failed', e) }
                }
            }
        }

        // Run initial dialogs (canary -> legal) before showing the splash.
        try {
            try { ConfigManager.load() } catch { /* best-effort */ }
            // Temporarily suppress global dialog IPC handlers while we await replies
            suppressDialogIPC = true

            // Helper to await an IPC once event and report which channel fired
            const waitOnce = (channel) => new Promise((resolve) => ipcMain.once(channel, (...args) => resolve({ channel, args })))

            // Canary flow: if a canary build and not acknowledged, show the canary dialog
            const isCanaryBuildEarly = pjson.version.includes('canary')
            if (isCanaryBuildEarly && !ConfigManager.getCanaryAcknowledged()) {
                let canaryWinEarly = new BrowserWindow({
                    width: 600,
                    height: 300,
                    resizable: false,
                    modal: !!(win || splashWin),
                    parent: win || splashWin || null,
                    show: false,
                    icon: getPlatformIcon('vis-icon'),
                    webPreferences: {
                        nodeIntegration: true,
                        contextIsolation: false
                    }
                })
                remoteMain.enable(canaryWinEarly.webContents)
                ejse.data('lang', (str, placeHolders) => LangLoader.queryEJS(str, placeHolders))
                const canaryWebsiteURL = LangLoader.queryEJS('landing.canaryWebsiteURL')
                ejse.data('websiteURL', canaryWebsiteURL)
                ejse.data('version', pjson.version)
                canaryWinEarly.loadURL(pathToFileURL(path.join(__dirname, 'app', 'canary.ejs')).toString())
                canaryWinEarly.removeMenu()
                canaryWinEarly.once('ready-to-show', () => canaryWinEarly.show())

                // Wait for either ack or close
                const canaryRes = await Promise.race([
                    waitOnce('canary-ack'),
                    waitOnce('canary-close')
                ])

                try { canaryWinEarly.close() } catch { void 0 }

                if (canaryRes && canaryRes.channel === 'canary-close') {
                    try { canaryWinEarly.close() } catch { void 0 }
                    app.quit()
                    return
                }

                // If ack resolved and the first argument is truthy (don't ask), persist
                if (canaryRes && canaryRes.channel === 'canary-ack' && canaryRes.args && canaryRes.args.length > 0 && canaryRes.args[0]) {
                    try { ConfigManager.setCanaryAcknowledged(pjson.version) } catch (e) { console.error('Failed to persist canary acknowledgment', e) }
                }
            }

            // Legal flow: if legal not accepted, show it and wait
            if (!ConfigManager.getLegalAccepted()) {
                let legalWinEarly = new BrowserWindow({
                    width: 960,
                    height: 720,
                    resizable: false,
                    modal: !!(win || splashWin),
                    parent: win || splashWin || null,
                    show: false,
                    icon: getPlatformIcon('vis-icon'),
                    webPreferences: {
                        nodeIntegration: true,
                        contextIsolation: false
                    }
                })
                remoteMain.enable(legalWinEarly.webContents)
                ejse.data('version', pjson.version)
                legalWinEarly.loadURL(pathToFileURL(path.join(__dirname, 'app', 'legal.ejs')).toString())
                legalWinEarly.removeMenu()
                legalWinEarly.once('ready-to-show', () => legalWinEarly.show())

                const legalRes = await Promise.race([
                    waitOnce('legal-accepted'),
                    waitOnce('legal-declined')
                ])

                try { legalWinEarly.close() } catch { void 0 }
                if (legalRes && legalRes.channel === 'legal-declined') {
                    // If declined we quit
                    app.quit()
                    return
                }
                // Mark accepted
                try { ConfigManager.setLegalAccepted(pjson.version) } catch { /* ignore */ }
            }
        } catch (err) {
            console.error('Error during initial dialogs', err)
        } finally {
            // Re-enable global IPC handlers
            suppressDialogIPC = false
            ranInitialDialogs = true
        }

        // Create and show splash after initial dialogs, preloader will send 'distributionIndexDone'
        try {
            createSplashWindow()
            // Start auto-update check for splash UI immediately
            try { configureAutoUpdaterForSplash() } catch { void 0 }
            // When preloader signals distributionIndexDone, close splash and continue
            ipcMain.once('distributionIndexDone', async (evt, res) => {
                // Ensure the splash is visible for at least 2.5 seconds to avoid flicker
                const minShowMs = 3000
                const elapsed = splashShownAt ? (Date.now() - splashShownAt) : minShowMs
                const remaining = Math.max(0, minShowMs - elapsed)

                // First: perform update check and, if an update is downloaded,
                // apply it (production) before continuing startup. This blocks
                // the boot until update resolution per user request.
                try {
                    if (splashWin && splashWin.webContents) splashWin.webContents.send('splash-message', 'Checking for updates...')

                    const waitForUpdateResolution = () => new Promise((resolve) => {
                        // Resolve values: { status: 'no-update' } | { status: 'downloaded', info } | { status: 'error', error, hadUpdate?: boolean }
                        let resolved = false
                        let hadUpdate = false
                        function cleanup() {
                            try { autoUpdater.removeListener('update-not-available', onNotAvailable) } catch { void 0 }
                            try { autoUpdater.removeListener('update-downloaded', onDownloaded) } catch { void 0 }
                            try { autoUpdater.removeListener('update-available', onUpdateAvailable) } catch { void 0 }
                            try { autoUpdater.removeListener('error', onError) } catch { void 0 }
                        }
                        const onNotAvailable = () => { if (resolved) return; resolved = true; cleanup(); resolve({ status: 'no-update' }) }
                        const onDownloaded = (info) => { if (resolved) return; resolved = true; cleanup(); resolve({ status: 'downloaded', info }) }
                        const onUpdateAvailable = (info) => {
                            hadUpdate = true
                            // autoDownload is off on macOS, so update-downloaded never fires.
                            if (process.platform === 'darwin' && !resolved) {
                                resolved = true
                                cleanup()
                                resolve({ status: 'no-update' })
                            }
                        }
                        const onError = (err) => { if (resolved) return; resolved = true; cleanup(); resolve({ status: 'error', error: err, hadUpdate }) }

                        autoUpdater.once('update-not-available', onNotAvailable)
                        autoUpdater.once('update-downloaded', onDownloaded)
                        autoUpdater.once('update-available', onUpdateAvailable)
                        autoUpdater.once('error', onError)

                        // Trigger check (best-effort). If checkForUpdates rejects,
                        // the onError handler will resolve the promise.
                        try {
                            autoUpdater.checkForUpdates().catch((err) => { onError(err) })
                        } catch (err) {
                            onError(err)
                        }
                    })

                    // Wait for update resolution. In dev mode skip blocking.
                    let updateResult = { status: 'no-update' }
                    if (!isDev) {
                        updateResult = await waitForUpdateResolution()
                    } else {
                        // Dev env, still allow auto-updater to run in background but don't block boot.
                        try { autoUpdater.checkForUpdates().catch(() => { }) } catch { void 0 }
                    }

                    if (updateResult.status === 'downloaded') {
                        try {
                            if (splashWin && splashWin.webContents) {
                                splashWin.webContents.send('splash-progress', { percent: 100, message: 'Update downloaded' })
                                splashWin.webContents.send('splash-message', 'Applying update...')
                            }
                        } catch { void 0 }
                        // On macOS the DMG is installed manually.
                        if (process.platform !== 'darwin') {
                            try {
                                autoUpdater.quitAndInstall()
                                return
                            } catch (err) {
                                console.error('Failed to quit and install update', err)
                                // Fallthrough to continue startup
                            }
                        }
                    } else if (updateResult.status === 'error') {
                        console.error('Auto-update failed during check/download:', updateResult.error)
                        const message = updateResult.hadUpdate ? 'Update download failed (continuing)' : 'Update check failed (continuing)'
                        try { if (splashWin && splashWin.webContents) splashWin.webContents.send('splash-message', message) } catch { void 0 }
                    } else {
                        try { if (splashWin && splashWin.webContents) splashWin.webContents.send('splash-message', 'No updates found') } catch { void 0 }
                    }
                } catch (err) {
                    console.error('Error while waiting for update resolution', err)
                }
                // First, perform the normal startup checks
                try {
                    startAfterPrechecks()
                } catch (e) {
                    console.error('Error during post-splash startup', e)
                }

                // Then wait until either the main window or legal window exists
                // before closing the splash so app doesn't receive window-all-closed.
                const maxWait = 5000 // ms
                const pollInterval = 100
                let waited = 0
                const checkAndClose = () => {
                    const elapsedNow = splashShownAt ? (Date.now() - splashShownAt) : minShowMs
                    // Close only when min display time has passed and a main/legal window exists
                    if ((elapsedNow >= minShowMs) && (win || legalWin)) {
                        // Make sure the UI the user should see is visible before
                        // closing the splash. Prefer legal dialog if present,
                        // otherwise show the main window.
                        try {
                            if (legalWin) {
                                try {
                                    // Only force the legal window to front if the splash is
                                    // not visible if the splash is still shown we should
                                    // avoid taking focus away from it.
                                    if (!splashWin) {
                                        try { legalWin.setAlwaysOnTop(true) } catch { void 0 }
                                        legalWin.show()
                                        try { legalWin.focus() } catch { void 0 }
                                        // Restore alwaysOnTop state
                                        setTimeout(() => { try { legalWin.setAlwaysOnTop(false) } catch { void 0 } }, 250)
                                    } else {
                                        // If splash is still visible, just ensure legalWin is
                                        // shown once the splash closes (handled elsewhere).
                                        try { /* no-op: wait for splash to close */ } catch { void 0 }
                                    }
                                } catch (e) { console.error('Error showing legalWin before splash close', e) }
                            } else if (win) {
                                try {
                                    if (win.isMinimized && win.isMinimized()) win.restore()
                                    win.show()
                                } catch (e) { console.error('Error showing main window before splash close', e) }
                            }
                        } catch (e) { console.error('Error during splash close show logic', e) }

                        // After attempting to show the intended window, set a
                        // short fallback to ensure the main window is visible
                        // in case the previous show attempts failed for any platform-specific reason.
                        try {
                            setTimeout(() => {
                                try {
                                    const anyVisible = (win && win.isVisible && win.isVisible()) || (legalWin && legalWin.isVisible && legalWin.isVisible())
                                    if (!anyVisible) {
                                        console.warn('No visible window after splash close attempts; creating and showing main window as fallback')
                                        if (!win) {
                                            try { createWindow(); createMenu(); createTray() } catch (e) { console.error('Fallback failed to create main window', e) }
                                        }
                                        try { if (win) { win.show(); win.focus() } } catch (e) { console.error('Fallback failed to show main window', e) }
                                    }
                                } catch (e) { console.error('Error during post-splash fallback check', e) }
                            }, 750)
                        } catch { void 0 }

                        try { if (splashWin) { splashWin.close(); splashWin = null } } catch { void 0 }
                        clearInterval(timer)
                        return
                    }
                    waited += pollInterval
                    if (waited >= maxWait) {
                        // give up and close splash to avoid blocking forever
                        try { if (splashWin) { splashWin.close(); splashWin = null } } catch { void 0 }
                        clearInterval(timer)
                    }
                }

                const timer = setInterval(checkAndClose, pollInterval)
                // start checking after remaining ms to respect min display
                setTimeout(() => checkAndClose(), remaining)
            })
            // We created the splash and will continue startup once the preloader
            // signals completion. Return here to avoid running the duplicate
            // legal/createWindow logic below and accidentally creating two apps.
            return
        } catch (err) {
            console.error('Failed to create splash window', err)
            startAfterPrechecks()
        }
        // If legal not accepted, show legal window first, otherwise create main window
        try {
            ConfigManager.load()
            // If this is a canary build, and user has not acknowledged canary warnings,
            // show a short modal that warns about possible instability. The dialog
            // requires at least 10 seconds before the user can accept and has a
            // "don't show again" checkbox.
            const isCanaryBuild = pjson.version.includes('canary')
            if (!ranInitialDialogs && isCanaryBuild && !ConfigManager.getCanaryAcknowledged()) {
                let canaryWin = new BrowserWindow({
                    width: 600,
                    height: 400,
                    resizable: false,
                    modal: !!(win || splashWin),
                    parent: win || splashWin || null,
                    show: false,
                    icon: getPlatformIcon('vis-icon'),
                    webPreferences: {
                        nodeIntegration: true,
                        contextIsolation: false
                    }
                })
                remoteMain.enable(canaryWin.webContents)

                ejse.data('lang', (str, placeHolders) => LangLoader.queryEJS(str, placeHolders))
                const canaryWebsiteURL = LangLoader.queryEJS('landing.canaryWebsiteURL')
                ejse.data('websiteURL', canaryWebsiteURL)
                ejse.data('version', pjson.version)

                canaryWin.loadURL(pathToFileURL(path.join(__dirname, 'app', 'canary.ejs')).toString())
                canaryWin.removeMenu()
                canaryWin.once('ready-to-show', () => canaryWin.show())

                const { ipcMain } = require('electron')
                ipcMain.once('canary-ack', (evt, dontAsk) => {
                    if (suppressDialogIPC) {
                        return
                    }
                    if (dontAsk) {
                        try { ConfigManager.setCanaryAcknowledged(pjson.version) } catch (e) { console.error('Failed to persist canary acknowledgement', e) }
                    }
                    ejse.data('websiteURL', LangLoader.queryEJS('landing.websiteURL'))
                    try { canaryWin.close() } catch (err) { console.error('Error closing canary window', err) }
                    // After canary dialog, we must re-check legal acceptance and
                    // only create the main window if legal was accepted for this
                    // version. This prevents the canary dialog from skipping the
                    // legal acceptance flow.
                    startAfterPrechecks()
                })
                ipcMain.once('canary-close', () => {
                    ejse.data('websiteURL', 'https://visoftware.dev')
                    try { canaryWin.close() } catch (err) { console.error('Error closing canary window', err) }
                    app.quit()
                })

                // Wait here and skip creating the main window until user responds
                return
            }
            if (!ranInitialDialogs && !ConfigManager.getLegalAccepted()) {
                legalWin = new BrowserWindow({
                    width: 960,
                    height: 720,
                    resizable: false,
                    modal: !!(win || splashWin),
                    parent: win || splashWin || null,
                    show: false,
                    icon: getPlatformIcon('vis-icon'),
                    webPreferences: {
                        nodeIntegration: true,
                        contextIsolation: false
                    }
                })
                remoteMain.enable(legalWin.webContents)
                ejse.data('version', pjson.version)
                legalWin.loadURL(pathToFileURL(path.join(__dirname, 'app', 'legal.ejs')).toString())
                legalWin.removeMenu()
                legalWin.once('ready-to-show', () => legalWin.show())
                legalWin.on('closed', () => { legalWin = null })
            } else {
                createWindow()
                createMenu()
                createTray()
                try {
                    if (!splashWin && win) {
                        win.once && win.once('ready-to-show', () => {
                            try { if (win.isMinimized && win.isMinimized()) win.restore(); win.show() } catch { void 0 }
                        })
                    }
                } catch { void 0 }
            }
        } catch (err) {
            console.error('Failed to load configuration for legal check', err)
            // If anything goes wrong, show legal window as safe default
            legalWin = new BrowserWindow({
                width: 960,
                height: 720,
                resizable: false,
                modal: !!win,
                parent: win || null,
                show: false,
                icon: getPlatformIcon('vis-icon'),
                webPreferences: {
                    nodeIntegration: true,
                    contextIsolation: false
                }
            })
            remoteMain.enable(legalWin.webContents)
            legalWin.loadURL(pathToFileURL(path.join(__dirname, 'app', 'legal.ejs')).toString())
            legalWin.removeMenu()
            legalWin.once('ready-to-show', () => legalWin.show())
            legalWin.on('closed', () => { legalWin = null })
        }
    })
}

app.on('window-all-closed', () => {
    // On macOS it is common for applications and their menu bar
    // to stay active until the user quits explicitly with Cmd + Q
    if (process.platform !== 'darwin') {
        app.quit()
    }
})

app.on('activate', () => {
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (win === null) {
        createWindow()
    }
})
