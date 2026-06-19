/**
 * ConversationalService - Pre-subscribe AMB streaming pattern.
 *
 * Architecture:
 *  1. initAMB(sessionId) — called on widget mount. Subscribes to /cs/messages/{sessionId}
 *     BEFORE any conversation starts. Buffers all incoming messages.
 *  2. setConversationFilter(conversationId) — called after POST /chat returns.
 *     Flushes buffered messages matching conversationId to the onMessage callback.
 *  3. startConversation / sendMessage — POST endpoints for sending.
 *  4. Polling fallback if AMB init fails.
 */

const CHAT_API = '/api/x_snc_rn_react_ai/agent_service/chat';
const TABLE_API = '/api/now/table/sys_cs_message';
const POLL_INTERVAL = 2000;
const POLL_TIMEOUT = 120000;

class ConversationalService {
  constructor() {
    this._conversationId = null;
    this._agentId = null;
    this._channel = null;
    this._subscription = null;
    this._ambClient = null;
    this._onMessage = null;
    this._connected = false;
    this._seenMessageIds = new Set();
    this._mode = null; // 'amb' or 'poll'
    this._buffer = [];
    this._pollTimer = null;
    this._lastTimestamp = '';
    this._pollStartTime = null;
  }

  // ─── Public API ──────────────────────────────────────────────────────

  /**
   * Subscribe to the AMB channel on widget mount (BEFORE any conversation).
   * @param {string} sessionId - The user's persistent CS session ID
   * @returns {boolean} true if AMB connected, false if fell back to poll-ready state
   */
  initAMB(sessionId) {
    if (!sessionId) {
      console.warn('[AMB] No sessionId provided, will use polling fallback');
      this._mode = 'poll';
      return false;
    }

    const ambModule = window.amb;
    if (!ambModule || !ambModule.getClient) {
      console.warn('[AMB] window.amb not available, will use polling fallback');
      this._mode = 'poll';
      return false;
    }

    try {
      const client = ambModule.getClient();
      client.connect();
      this._ambClient = client;
      this._connected = true;

      const channelPath = '/cs/messages/' + sessionId;
      console.log('[AMB] Pre-subscribing to:', channelPath);

      this._channel = client.getChannel(channelPath);
      this._subscription = this._channel.subscribe(this._handleAMBMessage.bind(this));

      this._mode = 'amb';
      return true;
    } catch (e) {
      console.warn('[AMB] Failed to init:', e);
      this._mode = 'poll';
      return false;
    }
  }

  /**
   * Set the active conversation filter. Flushes buffered messages that match.
   * Called after POST /chat returns the conversationId.
   * @param {string} conversationId
   */
  setConversationFilter(conversationId) {
    this._conversationId = conversationId;

    // Flush buffered messages that match this conversation
    if (this._buffer.length > 0 && this._onMessage) {
      const toFlush = this._buffer.filter(
        (msg) => !msg.conversation || msg.conversation === conversationId
      );
      console.log(`[AMB] Flushing ${toFlush.length} buffered messages for conversation ${conversationId}`);
      for (const msg of toFlush) {
        this._onMessage(msg);
      }
    }
    this._buffer = [];

    // If AMB failed, start polling now that we have a conversationId
    if (this._mode === 'poll') {
      this._startPolling(conversationId);
    }
  }

  /**
   * Register the message callback.
   * @param {Function} callback - ({content, type, isProgress, raw}) => void
   */
  onMessage(callback) {
    this._onMessage = callback;
  }

  /**
   * Start a new conversation with an AI Agent.
   * @returns {Promise<{conversationId, executionPlanId, status}>}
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

    return {
      conversationId: result.conversationId || '',
      executionPlanId: result.executionPlanId || '',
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
   * Get the current delivery mode.
   */
  getMode() {
    return this._mode;
  }

  setAgentId(agentId) {
    this._agentId = agentId;
  }

  getConversationId() {
    return this._conversationId;
  }

  /**
   * Reset conversation state but keep AMB subscription alive.
   * Used when clearing conversation to start fresh.
   */
  reset() {
    this._conversationId = null;
    this._buffer = [];
    this._seenMessageIds = new Set();
    this._lastTimestamp = '';
    this._stopPolling();
    // AMB subscription stays alive — it's tied to the session, not conversation
  }

  /**
   * Full cleanup including AMB unsubscribe.
   * Used on widget unmount.
   */
  destroy() {
    this._stopPolling();
    this._unsubscribeAMB();
    this._conversationId = null;
    this._agentId = null;
    this._onMessage = null;
    this._seenMessageIds = new Set();
    this._buffer = [];
    this._mode = null;
    this._lastTimestamp = '';
  }

  // ─── AMB Message Handler ─────────────────────────────────────────────

  _handleAMBMessage(message) {
    try {
      if (!message || !message.data) return;

      const data = message.data;
      console.log('[AMB] Raw:', JSON.stringify(data).substring(0, 300));

      // Deduplicate by sysId
      const sysId = data.sysId || data.sys_id;
      if (sysId) {
        if (this._seenMessageIds.has(sysId)) return;
        this._seenMessageIds.add(sysId);
      }

      // Extract conversation from the message
      const msgConversation = data.conversation;

      // Extract content from payload
      const extracted = this._parsePayloadFromData(data.payload || data.content);
      if (!extracted.content) return;

      // If we have a conversationId filter, check it matches
      if (this._conversationId && msgConversation && msgConversation !== this._conversationId) {
        return;
      }

      // If no conversationId set yet, buffer the message
      if (!this._conversationId) {
        this._buffer.push({ ...extracted, conversation: msgConversation });
        return;
      }

      // Deliver to callback
      if (this._onMessage) {
        this._onMessage(extracted);
      }
    } catch (e) {
      console.error('[AMB] Error processing message:', e);
    }
  }

  // ─── AMB Lifecycle ───────────────────────────────────────────────────

  _unsubscribeAMB() {
    if (this._subscription && this._channel) {
      try {
        this._channel.unsubscribe(this._subscription);
      } catch (e) {
        // ignore
      }
    }
    this._channel = null;
    this._subscription = null;
    this._connected = false;
  }

  // ─── Polling Fallback ────────────────────────────────────────────────

  _startPolling(conversationId) {
    this._stopPolling();
    this._mode = 'poll';
    this._pollStartTime = Date.now();
    this._poll(conversationId);
  }

  _stopPolling() {
    if (this._pollTimer) {
      clearTimeout(this._pollTimer);
      this._pollTimer = null;
    }
  }

  async _poll(conversationId) {
    if (Date.now() - this._pollStartTime > POLL_TIMEOUT) return;

    try {
      const messages = await this._fetchMessages(conversationId);
      for (const msg of messages) {
        const msgId = msg.sys_id;
        if (this._seenMessageIds.has(msgId)) continue;
        this._seenMessageIds.add(msgId);

        const content = this._extractContentFromRecord(msg);
        if (content.content && this._onMessage) {
          this._onMessage(content);
        }
      }
    } catch (err) {
      console.warn('[Poll] Error:', err);
    }

    this._pollTimer = setTimeout(() => this._poll(conversationId), POLL_INTERVAL);
  }

  async _fetchMessages(conversationId) {
    const queryParts = [
      `conversation=${conversationId}`,
      'direction=outbound',
      'is_agentic=1',
    ];
    if (this._lastTimestamp) {
      queryParts.push(`sys_created_on>${this._lastTimestamp}`);
    }
    queryParts.push('ORDERBYsys_created_on');
    const query = queryParts.join('^');

    const url = `${TABLE_API}?sysparm_query=${encodeURIComponent(query)}&sysparm_fields=sys_id,payload,body,sys_created_on,message_type&sysparm_limit=10`;

    const headers = { Accept: 'application/json' };
    if (window.g_ck) headers['X-UserToken'] = window.g_ck;

    const resp = await fetch(url, { headers });
    if (!resp.ok) return [];

    const data = await resp.json();
    const results = data.result || [];

    if (results.length > 0) {
      this._lastTimestamp = results[results.length - 1].sys_created_on;
    }

    return results;
  }

  // ─── Content Extraction ──────────────────────────────────────────────

  /**
   * Parse payload from AMB message data (which comes as raw string or object).
   */
  _parsePayloadFromData(payloadRaw) {
    if (!payloadRaw) return { content: '', type: 'unknown' };

    let payload;
    try {
      payload = typeof payloadRaw === 'string' ? JSON.parse(payloadRaw) : payloadRaw;
    } catch (e) {
      return { content: String(payloadRaw), type: 'text' };
    }

    return this._parsePayload(payload);
  }

  _extractContentFromRecord(msg) {
    if (!msg.payload) return { content: '', type: 'unknown', raw: msg };

    try {
      const payload = typeof msg.payload === 'string' ? JSON.parse(msg.payload) : msg.payload;
      return this._parsePayload(payload, msg);
    } catch (e) {
      return { content: String(msg.payload), type: 'text', raw: msg };
    }
  }

  _parsePayload(payload, raw) {
    const uiType = payload.uiType || '';

    // Skip non-text controls
    if (['ContextualAction', 'TopicPickerControl', 'TopicFinished'].includes(uiType)) {
      return { content: '', type: uiType, raw };
    }

    // OutputText — primary agent response
    if (uiType === 'OutputText') {
      return {
        content: payload.value || payload.plainTextMessage || '',
        type: 'OutputText',
        raw,
      };
    }

    // DynamicLoaderRichControl — progress/status
    if (uiType === 'DynamicLoaderRichControl') {
      const progressMsgs = payload.progressMessages || [];
      const latest = progressMsgs.length > 0 ? progressMsgs[progressMsgs.length - 1] : null;
      return {
        content: payload.lastCompletedMessage || (latest && latest.message) || payload.header || '',
        type: 'progress',
        isProgress: true,
        isClosed: payload.isControlClosed || false,
        status: latest ? latest.status : '',
        raw,
      };
    }

    // InputText — agent requesting input
    if (uiType === 'InputText') {
      return { content: payload.promptMsg || payload.label || '', type: 'InputText', raw };
    }

    // Fallback
    const content = payload.plainTextMessage || payload.value || payload.text ||
      payload.message || payload.synthesizedText || '';
    return { content, type: uiType || 'unknown', raw };
  }

  // ─── Fetch ───────────────────────────────────────────────────────────

  async _fetch(url, body) {
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
    if (window.g_ck) headers['X-UserToken'] = window.g_ck;

    const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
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
