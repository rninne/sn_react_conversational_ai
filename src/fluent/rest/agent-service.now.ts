import '@servicenow/sdk/global'
import { RestApi } from '@servicenow/sdk/core'

/**
 * Custom REST API to expose AI Agent data and synchronous chat to our React client.
 * 
 * Endpoints:
 *   GET  /api/x_snc_rn_react_ai/agent_service/agents  - List all AI agents
 *   POST /api/x_snc_rn_react_ai/agent_service/chat    - Synchronous chat with an agent
 */
RestApi({
    $id: Now.ID['agent-service-api'],
    name: 'Agent Service',
    serviceId: 'agent_service',
    shortDescription: 'Provides AI Agent data and AMB-based conversation initiation for the conversational UI',
    active: true,
    produces: 'application/json',
    consumes: 'application/json',
    routes: [
        {
            $id: Now.ID['get-agents-route'],
            name: 'Get Agents',
            method: 'GET',
            path: '/agents',
            authentication: true,
            script: Now.include('../../server/getAgents.js'),
        },
        {
            $id: Now.ID['chat-route'],
            name: 'Start Agent Conversation',
            method: 'POST',
            path: '/chat',
            authentication: true,
            shortDescription: 'Start a new AI Agent conversation or send a follow-up message via AMB',
            script: Now.include('../../server/chatSync.js'),
        },
    ],
})
