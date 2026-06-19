import React, { useState, useRef, useEffect, useCallback } from 'react';
import ConversationalService from '../services/ConversationalService.js';
import './ChatWidget.css';

/**
 * ChatWidget - Pre-subscribe AMB streaming pattern.
 *
 * Flow:
 *  1. On mount, initAMB(sessionId) subscribes to the user's persistent session channel
 *  2. User sends first message → startConversation() → gets conversationId
 *  3. setConversationFilter(conversationId) flushes buffered messages + starts filtering
 *  4. Subsequent messages → sendMessage(conversationId, message)
 *  5. Agent responses arrive via AMB push → displayed in chat
 *
 * Props:
 *  @param {string} [agentId] - AI Agent sys_id (required for conversation)
 *  @param {string} [sessionId] - Persistent CS session ID for AMB pre-subscribe
 *  @param {string} [title='AI Assistant'] - Widget header title
 *  @param {string} [subtitle='Powered by ServiceNow AI'] - Widget subtitle
 *  @param {string} [placeholder='Type a message...'] - Input placeholder text
 *  @param {string} [welcomeMessage] - Initial greeting from the assistant
 *  @param {boolean} [floating=true] - Show as floating bubble (true) or inline (false)
 *  @param {boolean} [startOpen=false] - Start with chat panel open
 *  @param {Function} [onMessageSent] - Callback when user sends a message
 *  @param {Function} [onResponseReceived] - Callback when AI responds
 */
export default function ChatWidget({
  agentId = '',
  sessionId = '',
  title = 'AI Assistant',
  subtitle = 'Powered by ServiceNow AI',
  placeholder = 'Type a message...',
  welcomeMessage = "Hi! I'm your AI assistant. How can I help you today?",
  floating = true,
  startOpen = false,
  onMessageSent,
  onResponseReceived,
}) {
  const [isOpen, setIsOpen] = useState(startOpen);
  const [messages, setMessages] = useState([]);
  const [inputValue, setInputValue] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [conversationId, setConversationId] = useState(null);

  const messagesEndRef = useRef(null);
  const inputRef = useRef(null);
  const serviceRef = useRef(null);
  const typingTimeoutRef = useRef(null);
  const ambInitRef = useRef(false);

  /**
   * Handle incoming AMB messages from the agent.
   */
  const handleAmbMessage = useCallback(
    (msg) => {
      // Clear typing indicator
      setIsTyping(false);
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
        typingTimeoutRef.current = null;
      }

      // Progress messages update the last progress bubble or add new one
      if (msg.isProgress) {
        setMessages((prev) => {
          const lastMsg = prev[prev.length - 1];
          // Update existing progress message in-place
          if (lastMsg && lastMsg.metadata?.isProgress) {
            const updated = [...prev];
            updated[updated.length - 1] = {
              ...lastMsg,
              content: msg.content || lastMsg.content,
              metadata: { ...lastMsg.metadata, status: msg.status, isClosed: msg.isClosed },
            };
            return updated;
          }
          // Add new progress message
          return [...prev, {
            role: 'assistant',
            content: msg.content,
            timestamp: new Date(),
            metadata: { isProgress: true, status: msg.status, isClosed: msg.isClosed, type: msg.type },
          }];
        });
        return;
      }

      // Regular message
      const responseMessage = {
        role: 'assistant',
        content: msg.content,
        timestamp: new Date(),
        metadata: { type: msg.type },
      };

      setMessages((prev) => [...prev, responseMessage]);

      if (onResponseReceived) {
        onResponseReceived(responseMessage);
      }
    },
    [onResponseReceived]
  );

  // Initialize the conversational service and pre-subscribe AMB
  useEffect(() => {
    serviceRef.current = new ConversationalService();
    if (agentId) {
      serviceRef.current.setAgentId(agentId);
    }

    // Register message callback
    serviceRef.current.onMessage(handleAmbMessage);

    // Pre-subscribe to AMB if sessionId is available
    if (sessionId && !ambInitRef.current) {
      const success = serviceRef.current.initAMB(sessionId);
      ambInitRef.current = true;
      console.log('[ChatWidget] AMB init:', success ? 'connected' : 'will use polling');
    }

    // Add welcome message
    if (welcomeMessage) {
      setMessages([
        {
          role: 'assistant',
          content: welcomeMessage,
          timestamp: new Date(),
        },
      ]);
    }

    // Cleanup on unmount
    return () => {
      if (serviceRef.current) {
        serviceRef.current.destroy();
      }
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
      }
    };
  }, [agentId, sessionId, welcomeMessage, handleAmbMessage]);

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isTyping]);

  // Focus input when panel opens
  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  }, [isOpen]);

  /**
   * Handle sending a message (first message starts conversation, subsequent ones follow up).
   */
  const handleSendMessage = useCallback(async () => {
    const message = inputValue.trim();
    if (!message || isTyping) return;

    if (!agentId) {
      setHasError(true);
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: 'No AI Agent configured. Please select an agent first.',
          timestamp: new Date(),
          metadata: { error: true },
        },
      ]);
      return;
    }

    setInputValue('');
    setHasError(false);

    // Add user message to chat
    const userMsg = { role: 'user', content: message, timestamp: new Date() };
    setMessages((prev) => [...prev, userMsg]);

    if (onMessageSent) onMessageSent(message);

    // Show typing indicator
    setIsTyping(true);

    // Set a timeout to show an extended-wait message (safety net)
    typingTimeoutRef.current = setTimeout(() => {
      setIsTyping(true); // Keep typing indicator visible
    }, 30000);

    try {
      if (!conversationId) {
        // First message: start a new conversation
        const result = await serviceRef.current.startConversation(agentId, message);

        if (result.conversationId) {
          setConversationId(result.conversationId);
          // Set conversation filter — flushes buffered AMB messages and starts filtering
          serviceRef.current.setConversationFilter(result.conversationId);
        } else {
          throw new Error('No conversation ID returned from server');
        }
      } else {
        // Follow-up message: send to existing conversation
        await serviceRef.current.sendMessage(conversationId, message);
      }
    } catch (error) {
      console.error('Chat error:', error);
      setIsTyping(false);
      setHasError(true);
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
        typingTimeoutRef.current = null;
      }

      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: `Something went wrong: ${error.message || 'Please try again.'}`,
          timestamp: new Date(),
          metadata: { error: true },
        },
      ]);
    }
  }, [inputValue, isTyping, agentId, conversationId, onMessageSent]);

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  const handleClearChat = () => {
    // Reset conversation state but keep AMB alive
    if (serviceRef.current) {
      serviceRef.current.reset();
    }
    setConversationId(null);
    setIsTyping(false);
    setHasError(false);
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = null;
    }
    setMessages(
      welcomeMessage
        ? [{ role: 'assistant', content: welcomeMessage, timestamp: new Date() }]
        : []
    );
  };

  const formatTime = (date) => {
    return new Date(date).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  /**
   * Render markdown-like content (bold, bullet points, links)
   */
  const renderContent = (content) => {
    const lines = content.split('\n');
    return lines.map((line, i) => {
      // Bold text: **text**
      let processed = line.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
      // Bullet points
      if (processed.startsWith('• ') || processed.startsWith('- ')) {
        processed = `<span class="chat-bullet">${processed}</span>`;
      }
      // Numbered lists
      if (/^\d+\.\s/.test(processed)) {
        processed = `<span class="chat-numbered">${processed}</span>`;
      }

      return (
        <span key={i}>
          <span dangerouslySetInnerHTML={{ __html: processed }} />
          {i < lines.length - 1 && <br />}
        </span>
      );
    });
  };

  // ─── Render ─────────────────────────────────────────────────

  const chatPanel = (
    <div className={`chat-widget-panel ${floating ? 'floating' : 'inline'}`}>
      {/* Header */}
      <div className="chat-widget-header">
        <div className="chat-header-info">
          <div className="chat-header-avatar">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
              <path
                d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 15h-2v-2h2v2zm0-4h-2V7h2v6zm4 4h-2v-2h2v2zm0-4h-2V7h2v6z"
                fill="currentColor"
              />
              <circle cx="12" cy="12" r="3" fill="currentColor" />
            </svg>
          </div>
          <div className="chat-header-text">
            <span className="chat-header-title">{title}</span>
            <span className="chat-header-subtitle">{subtitle}</span>
          </div>
        </div>
        <div className="chat-header-actions">
          <button
            className="chat-header-btn"
            onClick={handleClearChat}
            title="Clear conversation"
            aria-label="Clear conversation"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
              <path
                d="M17.65 6.35A7.958 7.958 0 0012 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0112 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"
                fill="currentColor"
              />
            </svg>
          </button>
          {floating && (
            <button
              className="chat-header-btn"
              onClick={() => setIsOpen(false)}
              title="Close chat"
              aria-label="Close chat"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                <path
                  d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12 19 6.41z"
                  fill="currentColor"
                />
              </svg>
            </button>
          )}
        </div>
      </div>

      {/* Connection status indicator */}
      <div className={`chat-mode-badge ${conversationId ? 'mode-direct' : 'mode-demo'}`}>
        {conversationId
          ? `🔗 Streaming (${serviceRef.current?.getMode() || '...'})`
          : `⚡ Ready (${serviceRef.current?.getMode() || '...'})`}
      </div>

      {/* Messages */}
      <div className="chat-widget-messages">
        {messages.map((msg, index) => (
          <div
            key={index}
            className={`chat-message ${msg.role} ${msg.metadata?.error ? 'error' : ''} ${msg.metadata?.isProgress ? 'progress' : ''} ${msg.metadata?.status === 'ERRORED' ? 'errored' : ''}`}
          >
            {msg.role === 'assistant' && (
              <div className="chat-message-avatar">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 2a2 2 0 012 2c0 .74-.4 1.39-1 1.73V7h1a7 7 0 017 7h1a1 1 0 011 1v3a1 1 0 01-1 1h-1.17A7 7 0 0113 21h-2a7 7 0 01-6.83-2H3a1 1 0 01-1-1v-3a1 1 0 011-1h1a7 7 0 017-7h1V5.73c-.6-.34-1-.99-1-1.73a2 2 0 012-2zm-3 12a1.5 1.5 0 100 3 1.5 1.5 0 000-3zm6 0a1.5 1.5 0 100 3 1.5 1.5 0 000-3z" />
                </svg>
              </div>
            )}
            <div className="chat-message-bubble">
              <div className="chat-message-content">{renderContent(msg.content)}</div>
              <div className="chat-message-time">{formatTime(msg.timestamp)}</div>
            </div>
          </div>
        ))}

        {/* Typing indicator */}
        {isTyping && (
          <div className="chat-message assistant">
            <div className="chat-message-avatar">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 2a2 2 0 012 2c0 .74-.4 1.39-1 1.73V7h1a7 7 0 017 7h1a1 1 0 011 1v3a1 1 0 01-1 1h-1.17A7 7 0 0113 21h-2a7 7 0 01-6.83-2H3a1 1 0 01-1-1v-3a1 1 0 011-1h1a7 7 0 017-7h1V5.73c-.6-.34-1-.99-1-1.73a2 2 0 012-2zm-3 12a1.5 1.5 0 100 3 1.5 1.5 0 000-3zm6 0a1.5 1.5 0 100 3 1.5 1.5 0 000-3z" />
              </svg>
            </div>
            <div className="chat-message-bubble">
              <div className="chat-typing-indicator">
                <span></span>
                <span></span>
                <span></span>
              </div>
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div className="chat-widget-input">
        {hasError && (
          <div className="chat-error-banner">
            Connection issue. Check your network and try again.
          </div>
        )}
        <div className="chat-input-container">
          <textarea
            ref={inputRef}
            className="chat-input-field"
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            rows={1}
            disabled={isTyping}
            aria-label="Chat message input"
          />
          <button
            className="chat-send-btn"
            onClick={handleSendMessage}
            disabled={!inputValue.trim() || isTyping}
            title="Send message"
            aria-label="Send message"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
              <path
                d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"
                fill="currentColor"
              />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );

  // Floating mode: show as bubble + expandable panel
  if (floating) {
    return (
      <div className="chat-widget-wrapper">
        {isOpen && chatPanel}
        <button
          className={`chat-widget-fab ${isOpen ? 'open' : ''}`}
          onClick={() => setIsOpen(!isOpen)}
          aria-label={isOpen ? 'Close chat' : 'Open chat'}
        >
          {isOpen ? (
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
              <path
                d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12 19 6.41z"
                fill="currentColor"
              />
            </svg>
          ) : (
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
              <path
                d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H5.17L4 17.17V4h16v12z"
                fill="currentColor"
              />
              <circle cx="8" cy="10" r="1.5" fill="currentColor" />
              <circle cx="12" cy="10" r="1.5" fill="currentColor" />
              <circle cx="16" cy="10" r="1.5" fill="currentColor" />
            </svg>
          )}
        </button>
      </div>
    );
  }

  // Inline mode: just render the panel directly
  return <div className="chat-widget-wrapper inline">{chatPanel}</div>;
}
