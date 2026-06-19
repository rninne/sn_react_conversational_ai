import '@servicenow/sdk/global'
import { RestApi } from '@servicenow/sdk/core'

/**
 * Custom REST API to expose AI Agent data and AMB-based conversation initiation for the React client.
 * 
 * Endpoints:
 *   GET  /api/x_snc_rn_react_ai/agent_service/agents  - List all AI agents
 *   POST /api/x_snc_rn_react_ai/agent_service/init    - Get persistent CS session ID
 *   POST /api/x_snc_rn_react_ai/agent_service/chat    - Start conversation or send follow-up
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
            $id: Now.ID['init-session-route'],
            name: 'Init Session',
            method: 'POST',
            path: '/init',
            authentication: true,
            shortDescription: 'Returns the persistent CS session ID for AMB subscription',
            script: Now.include('../../server/initSession.js'),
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
