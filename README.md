# React Conversational AI — ServiceNow Application

A custom ServiceNow application that provides a **React-based chat interface** for interacting with **AI Agents** (sn_aia) directly from a UI Page. It demonstrates how to invoke AI Agents programmatically, receive responses via polling, and display them in a modern conversational UI.

## Architecture

```mermaid
graph TD
    subgraph "Client (React UI Page)"
        A[ChatWidget.jsx] --> B[ConversationalService.js]
        A --> C[IncidentList.jsx]
        A --> D[IncidentForm.jsx]
        B --> E[AgentService.js]
    end

    subgraph "Server (Scripted REST API)"
        F[agent-service REST API]
        F --> G[GET /agents — getAgents.js]
        F --> H[POST /chat — chatSync.js]
    end

    subgraph "ServiceNow Platform"
        I[sn_aia.AiAgentRuntimeUtil]
        J[sys_cs_message]
        K[sys_cs_conversation]
        L[AI Agent LLM + Tools]
    end

    B -->|"POST /chat"| H
    H -->|"startAiAgentConversation()"| I
    I -->|"Creates conversation"| K
    I -->|"Invokes agent"| L
    L -->|"Writes responses"| J
    B -->|"Poll every 2s"| J
    E -->|"GET /agents"| G
```

## How It Works

### Conversation Flow

```mermaid
sequenceDiagram
    participant User
    participant ChatWidget
    participant Service as ConversationalService
    participant API as REST /chat
    participant Runtime as AiAgentRuntimeUtil
    participant Messages as sys_cs_message

    User->>ChatWidget: Types "my laptop's broken"
    ChatWidget->>Service: startConversation(agentId, msg)
    Service->>API: POST {agent_id, message}
    API->>Runtime: startAiAgentConversation({agentId, objective, ...})
    Runtime-->>API: {conversationId, executionPlanId}
    API-->>Service: {conversationId}
    Service->>Service: Start polling (every 2s)
    ChatWidget->>ChatWidget: Show typing indicator ●●●

    Note over Runtime: Agent processes (LLM, tools, planning)
    Runtime->>Messages: Writes outbound messages

    Service->>Messages: GET where conversation=X & is_agentic=1
    Messages-->>Service: New messages found!
    Service-->>ChatWidget: onMessage({content})
    ChatWidget->>ChatWidget: Display response, hide typing

    User->>ChatWidget: Follow-up message
    ChatWidget->>Service: sendMessage(conversationId, msg)
    Service->>API: POST {agent_id, message, conversation_id}
    API->>API: enqueueCustomAdapterMessage()
    Note over Runtime: Agent continues processing
```

## Project Structure

```
src/
├── client/                          # React frontend (bundled as UI Page asset)
│   ├── main.jsx                     # Entry point
│   ├── app.jsx                      # Root component with agent selector
│   ├── app.css                      # Global styles
│   ├── index.html                   # HTML template
│   ├── components/
│   │   ├── ChatWidget.jsx           # Conversational AI chat panel
│   │   ├── ChatWidget.css           # Chat styles (ServiceNow design tokens)
│   │   ├── IncidentList.jsx         # Incident table display
│   │   ├── IncidentList.css         # Table styles
│   │   ├── IncidentForm.jsx         # Create/edit incident modal
│   │   └── IncidentForm.css         # Form styles
│   └── services/
│       ├── ConversationalService.js  # Chat service (polling-based)
│       ├── AgentService.js           # Agent list fetcher
│       └── IncidentService.js        # Incident CRUD via Table API
├── server/                           # Server-side scripts
│   ├── chatSync.js                   # Start conversation / send follow-up
│   └── getAgents.js                  # Query sn_aia_agent table
└── fluent/                           # ServiceNow Fluent DSL metadata
    ├── rest/
    │   └── agent-service.now.ts      # REST API definition (2 routes)
    └── ui-pages/
        └── incident-manager.now.ts   # UI Page record definition
```

## Key Components

### REST API Endpoints

| Method | Path | Script | Purpose |
|--------|------|--------|---------|
| GET | `/api/x_snc_rn_react_ai/agent_service/agents` | `getAgents.js` | List all active AI Agents |
| POST | `/api/x_snc_rn_react_ai/agent_service/chat` | `chatSync.js` | Start conversation or send follow-up |

### Chat Endpoint (`POST /chat`)

**Request (new conversation):**
```json
{
  "agent_id": "<sn_aia_agent sys_id>",
  "message": "my laptop's broken"
}
```

**Request (follow-up):**
```json
{
  "agent_id": "<sn_aia_agent sys_id>",
  "message": "it's a MacBook Pro",
  "conversation_id": "<sys_cs_conversation sys_id>"
}
```

**Response:**
```json
{
  "status": "success",
  "conversationId": "e12cfee193610f54762ff23cdd03d6d2",
  "executionPlanId": "912cfee193610f54762ff23cdd03d65f"
}
```

### ConversationalService (Client)

The client service handles the async nature of AI Agent responses:

- **`startConversation(agentId, message)`** — Creates a new agent conversation via the REST endpoint
- **`sendMessage(conversationId, message)`** — Sends follow-up messages to an existing conversation
- **`startPolling(conversationId, onMessage)`** — Polls `sys_cs_message` every 2 seconds for agent responses
- **`stopPolling()`** — Stops the polling loop
- **`reset()`** — Full cleanup

### Message Polling Details

The polling queries:
```
GET /api/now/table/sys_cs_message
  ?sysparm_query=conversation=<id>^direction=outbound^is_agentic=1^sys_created_on><last_timestamp>^ORDERBYsys_created_on
```

**Why these filters:**
- `direction=outbound` — Only bot responses (not user input)
- `is_agentic=1` — AI Agent messages (not `is_bot_message` which is false for agents)
- `sys_created_on>` — Only new messages since last poll (sequence field is hex, not numeric)

### Message Payload Types

The agent sends various rich control types. The service extracts text from:

| `uiType` | Action | Content Field |
|-----------|--------|---------------|
| `OutputText` | Display as chat message | `payload.value` or `payload.plainTextMessage` |
| `DynamicLoaderRichControl` | Display progress | `payload.lastCompletedMessage` |
| `ContextualAction` | Skip (UI buttons) | — |
| `TopicPickerControl` | Skip (topic menu) | — |

## Design Decisions

### Why Polling Instead of AMB WebSocket?

The app runs as a **custom UI Page** (`sys_ui_page`) which doesn't have access to ServiceNow's platform client-side objects like `window.amb`. The AMB WebSocket client is only available in the platform shell (workspaces, Agent Workspace, etc.). Polling `sys_cs_message` every 2 seconds is reliable and sufficient since agent LLM processing typically takes 5-15 seconds.

### Why `startAiAgentConversation` Instead of Direct API?

The platform's AI Agent REST API (`/api/sn_aia/agenticai/v1/agent/id/{id}`) hardcodes an async channel that doesn't return inline responses. The `AiAgentRuntimeUtil.startAiAgentConversation()` method properly handles:
- Agent routing (no guessing protected constant values)
- Execution plan creation
- License and ACL validation
- Correct VA topic invocation (`AIA-Agent Invoker`)

### Why Not `processSynchronousCustomAdapterMessage`?

We explored calling the VA sync processor directly, but the `AIAgentConstants` that control topic routing are `sys_policy: "protected"` — we couldn't read the correct context variable names needed to route to a specific agent (conversations kept landing on the generic "Greetings" topic instead).

## Tech Stack

- **Frontend:** React 18.2, CSS with ServiceNow design tokens (`--now-*`)
- **Backend:** ServiceNow Scripted REST API, GlideRecord
- **AI:** ServiceNow AI Agents (`sn_aia`), Virtual Agent conversation system
- **Build:** Now SDK Fluent DSL, Vite bundler
- **Styling:** ServiceNow Horizon Design System tokens, dark mode support

## Development

```bash
# Install dependencies
npm install

# Build
snc build

# Deploy to instance
snc install
```

## Instance Requirements

- ServiceNow instance with AI Agent Studio (`sn_aia`) activated
- At least one published AI Agent configured
- User with `sn_aia.viewer` or `sn_aia.admin` role

## Known Limitations

1. **No streaming:** Responses appear all-at-once when polling picks them up (not token-by-token)
2. **Polling delay:** Up to 2-second delay between agent response and display
3. **Agent errors:** If the agent's LLM or tools fail, the error message from the agent is displayed in chat (e.g., "Sorry, there was a problem on my side...")
4. **Single conversation:** Starting a new chat resets the previous conversation (no conversation history persistence in the UI)
5. **No file attachments:** Text-only input currently supported

## Scope

- **App Scope:** `x_snc_rn_react_ai`
- **App Name:** React conversational AI
- **UI Page URL:** `/x_snc_rn_react_ai_incident_manager.do`
