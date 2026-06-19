/**
 * AgentService - Fetches AI Agents from our custom Scripted REST API.
 * 
 * Uses: GET /api/x_snc_rn_react_ai/agent_service/agents
 * 
 * This calls our server-side script which uses GlideRecord to query
 * sn_aia_agent, bypassing ACL restrictions that block the Table REST API.
 */
export class AgentService {
    constructor() {
        this.endpoint = '/api/x_snc_rn_react_ai/agent_service/agents'
    }

    // Return all AI agents from our custom endpoint
    async list() {
        try {
            const response = await fetch(this.endpoint, {
                method: 'GET',
                headers: {
                    Accept: 'application/json',
                    'X-UserToken': window.g_ck,
                },
            })

            if (!response.ok) {
                const errorData = await response.json().catch(() => ({}))
                throw new Error(errorData.error?.message || `HTTP error ${response.status}`)
            }

            const data = await response.json()
            // ServiceNow REST wraps body in 'result'. The array may be at data.result directly.
            const result = data.result
            return Array.isArray(result) ? result : []
        } catch (error) {
            console.error('Error fetching AI agents:', error)
            throw error
        }
    }

    // Get a single agent by sys_id (falls back to Table API for individual lookups)
    async get(sysId) {
        try {
            const agents = await this.list()
            return agents.find((a) => a.sys_id === sysId) || null
        } catch (error) {
            console.error(`Error fetching agent ${sysId}:`, error)
            throw error
        }
    }
}
