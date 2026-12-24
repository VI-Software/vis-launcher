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

const fs = require('fs-extra')
const os = require('os')
const path = require('path')

const ConfigManager = require('./configmanager')
const { DistroAPI } = require('./distromanager')
const LangLoader = require('./langloader')
const { LoggerUtil } = require('@visoftware/vis-launcher-core')
const { ipcRenderer } = require('electron')

const logger = LoggerUtil.getLogger('Preloader')

logger.info('VI Software Launcher')
logger.info('© 2023-2026 VI Software and contributors.')
logger.info('License: AGPL-3.0 https://www.gnu.org/licenses/agpl-3.0.en.html')
logger.info('GitHub: https://github.com/VI-Software')
logger.info('Website: https://visoftware.dev')

const { sendSplashProgress, sendSplashMessage, sendSplashDone } = require('./splash-utils')

let finished = false

function finish(data) {
    if (finished) return
    finished = true

    if (data != null) {
        try {
            const selectedServer = ConfigManager.getSelectedServer()
            if (selectedServer == null || data.getServerById(selectedServer) == null) {
                const defaultServer = data.getMainServer()
                if (defaultServer?.rawServer?.id != null) {
                    logger.info('Determining default server...')
                    ConfigManager.setSelectedServer(defaultServer.rawServer.id)
                    sendSplashMessage('Determining default server...')
                    ConfigManager.save()
                }
            }
        } catch (err) {
            logger.warn('Failed to select the default server', err)
        }
        sendSplashProgress(100, 'Launcher data ready')
    } else {
        logger.warn('Distribution index unavailable')
        sendSplashProgress(100, 'Unable to load launcher data')
    }

    sendSplashDone(data != null, data != null ? data.rawDistribution : null)
}

function configureRendererDistribution() {
    DistroAPI.commonDir = ConfigManager.getCommonDirectory()
    DistroAPI.instanceDir = ConfigManager.getInstanceDirectory()

    const selectedAccount = ConfigManager.getSelectedAccount()
    const authHeaders = selectedAccount?.accessToken
        ? { authorization: selectedAccount.accessToken }
        : { authorization: 'public-servers' }
    DistroAPI.authHeaders = authHeaders
    localStorage.setItem('authHeaders', JSON.stringify(authHeaders))
}

async function load() {
    sendSplashProgress(5, 'Starting launcher...')

    sendSplashProgress(12, 'Loading configuration...')
    ConfigManager.load()
    sendSplashProgress(20, 'Configuration loaded')

    configureRendererDistribution()

    sendSplashProgress(22, 'Loading language packs...')
    try {
        LangLoader.setupLanguage()
        sendSplashProgress(25, 'Language packs loaded')
    } catch (err) {
        logger.warn('Failed to load language packs', err)
    }

    sendSplashProgress(28, 'Preparing launcher...')
    try {
        await fs.remove(path.join(os.tmpdir(), ConfigManager.getTempNativeFolder()))
        logger.info('Directorio de nativos limpiado.')
    } catch (err) {
        logger.warn('Error al limpiar el directorio de nativas', err)
    }

    sendSplashProgress(30, 'Checking distribution index...')
    try {
        const data = await DistroAPI.getDistribution()
        if (data == null) {
            finish(null)
            return
        }
        logger.info('Índice de distribución cargado.')
        sendSplashProgress(75, 'Launcher data loaded')
        sendSplashProgress(95, 'Finalizing launcher...')
        finish(data)
    } catch (err) {
        logger.warn('Failed to load distribution index', err)
        finish(null)
    }
}

function initializeMainWindowRenderer() {
    try {
        if (!ConfigManager.isLoaded()) ConfigManager.load()
        configureRendererDistribution()
        LangLoader.setupLanguage()
    } catch (err) {
        console.error('Failed to initialize the main window', err)
        ipcRenderer.send('main-window-init-error', err.message)
    }
}

ipcRenderer.on('main-log', (_event, message) => {
    console.log(message)
})

window.LoggerUtil = LoggerUtil

function start() {
    load().catch(err => {
        logger.error('Splash preloader failed', err)
        finish(null)
    })
}

if (process.argv.includes('--vis-main-window')) {
    initializeMainWindowRenderer()
} else if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true })
} else {
    start()
}
