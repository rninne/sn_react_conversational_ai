/**
 * ConversationalService - Polling-based service for ServiceNow AI Agent conversations.
 *
 * Flow:
 *  1. Client calls startConversation(agentId, message) → POST to REST endpoint
 *  2. Server calls startAiAgentConversation → returns {conversationId, executionPlanId}
 *  3. Client polls sys_cs_message for outbound bot messages on that conversation
 *  4. Agent responses arrive via polling and are delivered to the callback
 *  5. Follow-up messages use sendMessage(conversationId, message)
 */

const CHAT_API = '/api/x_snc_rn_react_ai/agent_service/chat';
const TABLE_API = '/api/now/table/sys_cs_message';
const POLL_INTERVAL = 2000; // 2 seconds
const POLL_TIMEOUT = 120000; // 2 minutes max

class ConversationalService {
  constructor() {
    this.conversationId = null;
    this._agentId = null;
    this._pollTimer = null;
    this._lastTimestamp = '';
    this._pollStartTime = null;
    this._onMessage = null;
    this._onError = null;
    this._onDone = null;
  }

  /**
   * Start a new conversation with an AI Agent.
   */
  async startConversation(agentId, message) {
    if (!agentId || !message) {
      throw new Error('agentId and message are required');
    }

    this._agentId = agentId;

    const result = await this._fetch(CHAT_API, {
      agent_id: agentId,
      message: message,
    });

    if (result.status === 'error') {
      throw new Error(result.message || 'Failed to start conversation');
    }

    this.conversationId = result.conversationId;

    return {
      conversationId: result.conversationId,
      executionPlanId: result.executionPlanId,
      status: result.status,
    };
  }

  /**
   * Send a follow-up message to an existing conversation.
   */
  async sendMessage(conversationId, message) {
    if (!conversationId || !message) {
      throw new Error('conversationId and message are required');
    }

    // Reset polling state for new response
    this._lastSequence = this._lastSequence; // keep current position

    const result = await this._fetch(CHAT_API, {
      agent_id: this._agentId || '',
      message: message,
      conversation_id: conversationId,
    });

    if (result.status === 'error') {
      throw new Error(result.message || 'Failed to send message');
    }

    return { status: result.status };
  }

  /**
   * Start polling for bot messages on a conversation.
   * @param {string} conversationId
   * @param {Function} onMessage - ({content, isBot, raw}) => void
   * @param {Function} [onError] - (error) => void
   * @param {Function} [onDone] - () => void (called when polling ends)
   */
  startPolling(conversationId, onMessage, onError, onDone) {
    if (!conversationId) {
      throw new Error('conversationId is required');
    }

    this.stopPolling();
    this._onMessage = onMessage;
    this._onError = onError;
    this._onDone = onDone;
    this._pollStartTime = Date.now();
    this.conversationId = conversationId;

    this._poll();
  }

  /**
   * Stop polling.
   */
  stopPolling() {
    if (this._pollTimer) {
      clearTimeout(this._pollTimer);
      this._pollTimer = null;
    }
  }

  /**
   * Reset all state.
   */
  reset() {
    this.stopPolling();
    this.conversationId = null;
    this._agentId = null;
    this._lastTimestamp = '';
    this._pollStartTime = null;
    this._onMessage = null;
    this._onError = null;
    this._onDone = null;
  }

  setAgentId(agentId) {
    this._agentId = agentId;
  }

  getConversationId() {
    return this.conversationId;
  }

  // ─── Private ─────────────────────────────────────────────────────────

  async _poll() {
    // Check timeout
    if (Date.now() - this._pollStartTime > POLL_TIMEOUT) {
      if (this._onDone) this._onDone();
      return;
    }

    try {
      const messages = await this._fetchMessages(this.conversationId);

      if (messages.length > 0) {
        for (const msg of messages) {
          const content = this._extractContent(msg);
          if (content && this._onMessage) {
            this._onMessage({
              content,
              isBot: true,
              raw: msg,
            });
          }
        }
      }
    } catch (err) {
      console.warn('Poll error:', err);
      if (this._onError) this._onError(err);
    }

    // Schedule next poll
    this._pollTimer = setTimeout(() => this._poll(), POLL_INTERVAL);
  }

  async _fetchMessages(conversationId) {
    // Use is_agentic=1 (not is_bot_message) since AI Agent messages have is_bot_message=false
    // Use sys_created_on for ordering since sequence is a hex string
    const queryParts = [
      `conversation=${conversationId}`,
      'direction=outbound',
      'is_agentic=1',
    ];

    // Only add timestamp filter after first successful fetch
    if (this._lastTimestamp) {
      queryParts.push(`sys_created_on>${this._lastTimestamp}`);
    }

    queryParts.push('ORDERBYsys_created_on');
    const query = queryParts.join('^');

    const url = `${TABLE_API}?sysparm_query=${encodeURIComponent(query)}&sysparm_fields=sys_id,payload,body,sequence,send_time,sys_created_on,message_type&sysparm_limit=10`;

    const headers = {
      Accept: 'application/json',
    };
    if (typeof window !== 'undefined' && window.g_ck) {
      headers['X-UserToken'] = window.g_ck;
    }

    const resp = await fetch(url, { headers });
    if (!resp.ok) return [];

    const data = await resp.json();
    const results = data.result || [];

    // Update last timestamp
    if (results.length > 0) {
      const lastMsg = results[results.length - 1];
      if (lastMsg.sys_created_on) {
        this._lastTimestamp = lastMsg.sys_created_on;
      }
    }

    return results;
  }

  _extractContent(msg) {
    // Try payload first
    if (msg.payload) {
      try {
        const payload = typeof msg.payload === 'string' ? JSON.parse(msg.payload) : msg.payload;

        // Skip non-text controls that aren't useful for chat display
        const skipTypes = ['ContextualAction', 'TopicPickerControl'];
        if (skipTypes.includes(payload.uiType)) return '';

        // OutputText — primary agent response format
        if (payload.uiType === 'OutputText') {
          return payload.value || payload.plainTextMessage || '';
        }

        // DynamicLoaderRichControl — progress messages
        if (payload.uiType === 'DynamicLoaderRichControl') {
          return payload.lastCompletedMessage || '';
        }

        // Rich control format
        if (payload.richControl) {
          const rc = payload.richControl;
          if (rc.uiType === 'OutputText' && rc.model && rc.model.value) return rc.model.value;
          if (rc.model && rc.model.value) return rc.model.value;
          if (rc.model && rc.model.text) return rc.model.text;
          if (rc.model && rc.model.message) return rc.model.message;
        }

        // Generic value/text/message/plainTextMessage fields
        if (payload.plainTextMessage) return payload.plainTextMessage;
        if (payload.value) return payload.value;
        if (payload.text) return payload.text;
        if (payload.message) return payload.message;
        if (payload.synthesizedText) return payload.synthesizedText;

        // Array of content blocks
        if (Array.isArray(payload)) {
          return payload
            .map((b) => b.value || b.text || b.content || '')
            .filter(Boolean)
            .join('\n');
        }
      } catch (e) {
        // payload is plain string
        return String(msg.payload);
      }
    }

    // Fallback to body
    if (msg.body) {
      try {
        const body = typeof msg.body === 'string' ? JSON.parse(msg.body) : msg.body;
        if (body.value) return body.value;
        if (body.text) return body.text;
        return typeof msg.body === 'string' ? msg.body : '';
      } catch (e) {
        return String(msg.body);
      }
    }

    return '';
  }

  async _fetch(url, body) {
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (typeof window !== 'undefined' && window.g_ck) {
      headers['X-UserToken'] = window.g_ck;
    }

    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`API Error (${response.status}): ${errorText}`);
    }

    const data = await response.json();
    return data.result || data;
  }
}

export default ConversationalService;
export { ConversationalService };
