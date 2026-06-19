/**
 * AgentService - Fetches AI Agents from our custom Scripted REST API.
 *
 * Uses: GET /api/x_snc_rn_react_ai/agent_service/agents
 *
 * Returns just the agents array. Session lookup is now handled
 * by POST /init via ConversationalService.
 */
export class AgentService {
    constructor() {
        this.endpoint = '/api/x_snc_rn_react_ai/agent_service/agents'
    }

    /**
     * Fetch all AI agents.
     * @returns {Promise<Array>} Array of agent objects
     */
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
            // ServiceNow REST wraps body in 'result'
            const result = data.result

            // The server returns {agents: [...]}
            if (result && typeof result === 'object' && Array.isArray(result.agents)) {
                return result.agents
            }

            // Fallback: if result is an array directly
            if (Array.isArray(result)) {
                return result
            }

            return []
        } catch (error) {
            console.error('Error fetching AI agents:', error)
            throw error
        }
    }

    // Get a single agent by sys_id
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
