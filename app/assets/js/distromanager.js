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


const { DistributionAPI, HeliosDistribution } = require('@visoftware/vis-launcher-core/common')

const ConfigManager = require('./configmanager')
const { CDN_URL } = require('./apiconstants')

const defaultAuthHeaders = {  
    'authorization': 'public-servers',
}

let storedAuthHeaders
try {
    const stored = localStorage.getItem('authHeaders')
    storedAuthHeaders = stored ? JSON.parse(stored) : null
} catch {
    storedAuthHeaders = null
}

const api = new DistributionAPI(
    ConfigManager.getLauncherDirectory(),
    null, // Injected forcefully by the preloader.
    null, // Injected forcefully by the preloader.
    CDN_URL,
    false,
    storedAuthHeaders || defaultAuthHeaders,
    false
)

exports.DistroAPI = api

function setDistributionData(rawDistribution) {
    const distribution = new HeliosDistribution(rawDistribution, api.commonDir, api.instanceDir)
    api.rawDistribution = rawDistribution
    api.distribution = distribution
    return distribution
}

exports.setDistributionData = setDistributionData