/**
 * ConversationalService - Option B: Init → Subscribe → Send
 *
 * Three-step flow:
 *  1. POST /init → {sessionId}
 *  2. Subscribe to /cs/messages/{sessionId}
 *  3. POST /chat → {conversationId} (agent triggered AFTER subscription)
 *
 * Then filter AMB messages by conversationId.
 */

const INIT_API = '/api/x_snc_rn_react_ai/agent_service/init';
const CHAT_API = '/api/x_snc_rn_react_ai/agent_service/chat';
const TABLE_API = '/api/now/table/sys_cs_message';
const POLL_INTERVAL = 2000;
const POLL_TIMEOUT = 120000;

class ConversationalService {
  constructor() {
    this._sessionId = null;
    this._conversationId = null;
    this._agentId = null;
    this._channel = null;
    this._subscription = null;
    this._ambClient = null;
    this._onMessage = null;
    this._connected = false;
    this._subscribed = false;
    this._seenMessageIds = new Set();
    this._mode = null; // 'amb' or 'poll'
    this._pollTimer = null;
    this._lastTimestamp = '';
    this._pollStartTime = null;
  }

  // ─── Step 1: Init Session ────────────────────────────────────────────

  async initSession() {
    console.log('[Step 1] POST /init — getting session ID');
    const result = await this._fetch(INIT_API, {});
    if (result.status === 'error') throw new Error(result.message);
    this._sessionId = result.sessionId;
    console.log('[Step 1] ✅ Session:', this._sessionId);
    return this._sessionId;
  }

  // ─── Step 2: Subscribe ───────────────────────────────────────────────

  subscribe(sessionId) {
    const sid = sessionId || this._sessionId;
    if (!sid) throw new Error('No sessionId — call initSession() first');

    console.log('[Step 2] Subscribing to /cs/messages/' + sid);

    const ambModule = window.amb;
    if (!ambModule || !ambModule.getClient) {
      console.warn('[Step 2] AMB not available, will use polling fallback');
      this._mode = 'poll';
      return false;
    }

    try {
      const client = ambModule.getClient();
      client.connect();
      this._ambClient = client;
      this._connected = true;

      const channelPath = '/cs/messages/' + sid;
      this._channel = client.getChannel(channelPath);
      this._subscription = this._channel.subscribe(this._handleAMBMessage.bind(this));
      this._subscribed = true;
      this._mode = 'amb';
      console.log('[Step 2] ✅ Subscribed to:', channelPath);
      return true;
    } catch (e) {
      console.warn('[Step 2] ❌ AMB failed:', e);
      this._mode = 'poll';
      return false;
    }
  }

  // ─── Step 3: Start Conversation (triggers agent) ─────────────────────

  async startConversation(agentId, message) {
    if (!agentId || !message) throw new Error('agentId and message required');
    this._agentId = agentId;

    console.log('[Step 3] POST /chat — triggering agent');
    const result = await this._fetch(CHAT_API, { agent_id: agentId, message: message });
    if (result.status === 'error') throw new Error(result.message);

    this._conversationId = result.conversationId;
    console.log('[Step 3] ✅ Conversation:', this._conversationId);

    // If polling mode, start polling now
    if (this._mode === 'poll') this._startPolling(this._conversationId);

    return { conversationId: result.conversationId, executionPlanId: result.executionPlanId };
  }

  // ─── Follow-up messages ──────────────────────────────────────────────

  async sendMessage(conversationId, message) {
    if (!conversationId || !message) throw new Error('conversationId and message required');
    const result = await this._fetch(CHAT_API, {
      agent_id: this._agentId || '',
      message: message,
      conversation_id: conversationId,
    });
    if (result.status === 'error') throw new Error(result.message);
    return { status: result.status };
  }

  // ─── Callback registration ──────────────────────────────────────────

  onMessage(callback) { this._onMessage = callback; }
  getMode() { return this._mode; }
  getConversationId() { return this._conversationId; }
  getSessionId() { return this._sessionId; }
  setAgentId(id) { this._agentId = id; }

  // ─── Reset / Destroy ─────────────────────────────────────────────────

  reset() {
    this._conversationId = null;
    this._seenMessageIds = new Set();
    this._lastTimestamp = '';
    this._stopPolling();
    // AMB stays alive — same session channel
  }

  destroy() {
    this._stopPolling();
    if (this._subscription && this._channel) {
      try { this._channel.unsubscribe(this._subscription); } catch (e) { /* ignore */ }
    }
    this._channel = null;
    this._subscription = null;
    this._subscribed = false;
    this._connected = false;
    this._conversationId = null;
    this._sessionId = null;
    this._onMessage = null;
    this._mode = null;
  }

  // ─── AMB Handler ─────────────────────────────────────────────────────

  _handleAMBMessage(message) {
    try {
      if (!message || !message.data) return;

      // CServerAMBProcessor structure: message.data.data is the MessageDto
      const messageDto = message.data.data;
      if (!messageDto) {
        console.log('[AMB] ⏭️ No messageDto (message.data.data is empty)');
        return;
      }

      console.log('[AMB] Raw:', messageDto.conversationId, messageDto.richControl?.uiType, messageDto.messageId);

      // Dedup by messageId
      const msgId = messageDto.messageId;

      // Filter: only outbound messages
      if (messageDto.direction !== 'outbound') {
        console.log('[AMB] ⏭️ Not outbound:', messageDto.direction);
        return;
      }

      // Filter by conversationId (if set)
      if (this._conversationId && messageDto.conversationId && messageDto.conversationId !== this._conversationId) {
        console.log('[AMB] ⏭️ Wrong conversation:', messageDto.conversationId, '!==', this._conversationId);
        return;
      }

      // Extract content from richControl
      const rc = messageDto.richControl;
      if (!rc) {
        console.log('[AMB] ⏭️ No richControl');
        return;
      }

      const extracted = this._parsePayload(rc);
      if (!extracted.content) {
        console.log('[AMB] ⏭️ No content extracted from', rc.uiType);
        return;
      }

      // Dedup: for updates (updateToPreviousMessage=true), allow through to update progress
      if (!messageDto.updateToPreviousMessage) {
        if (msgId && this._seenMessageIds.has(msgId)) {
          console.log('[AMB] ⏭️ Duplicate messageId:', msgId);
          return;
        }
        if (msgId) this._seenMessageIds.add(msgId);
      }

      console.log('[AMB] ✅', extracted.type, extracted.content.substring(0, 80));
      if (this._onMessage) {
        this._onMessage(extracted);
      } else {
        console.log('[AMB] ⚠️ No onMessage callback registered!');
      }
    } catch (e) {
      console.error('[AMB] Error:', e);
    }
  }

  // ─── Polling fallback ────────────────────────────────────────────────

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
      return {
        content: payload.lastCompletedMessage || payload.header || '',
        type: 'progress',
        isProgress: true,
        isClosed: payload.isControlClosed || false,
        steps: progressMsgs,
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

  // ─── Fetch helper ────────────────────────────────────────────────────

  async _fetch(url, body) {
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
    if (window.g_ck) headers['X-UserToken'] = window.g_ck;
    const resp = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
    if (!resp.ok) {
      const errorText = await resp.text();
      throw new Error(`API Error (${resp.status}): ${errorText}`);
    }
    const data = await resp.json();
    return data.result || data;
  }
}

export default ConversationalService;
export { ConversationalService };
