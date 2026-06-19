(function process(/*RESTAPIRequest*/ request, /*RESTAPIResponse*/ response) {
    try {
        var body = request.body.data;
        var agentId = body.agent_id;
        var message = body.message;
        var conversationId = body.conversation_id;

        if (!agentId || !message) {
            response.setStatus(400);
            response.setBody({
                status: 'error',
                message: 'agent_id and message are required'
            });
            return;
        }

        // If we have an existing conversation, send a follow-up message
        if (conversationId) {
            var PROVIDER_APP_SYS_ID = '63c306dca3e382106a24d78446fcda55';

            var payload = JSON.stringify({
                request_id: gs.generateGUID(),
                inputs: [{ content_type: 'text', content: message }],
                metadata: { session_id: conversationId },
                clientSessionId: conversationId,
                message: { text: message, typed: true }
            });

            sn_cs.VASystemObject.enqueueCustomAdapterMessage(
                PROVIDER_APP_SYS_ID,
                payload,
                JSON.stringify({}),
                new GlideDateTime().getNumericValue()
            );

            response.setStatus(200);
            response.setBody({
                status: 'success',
                conversationId: conversationId,
                message: 'Follow-up message sent'
            });
            return;
        }

        // No existing conversation - start a new one via AiAgentRuntimeUtil
        var aiRequest = {
            agentId: agentId,
            objective: message,
            conversationUser: gs.getUserID(),
            targetRecordId: gs.getUserID()
        };

        var runtimeUtil = new sn_aia.AiAgentRuntimeUtil();
        var result = runtimeUtil.startAiAgentConversation(aiRequest);

        if (!result || result.status === 'error') {
            var errorMsg = 'Failed to start agent conversation';
            var errorCode = '';
            if (result && result.error) {
                errorMsg = result.error.message || errorMsg;
                errorCode = result.error.code || '';
            }
            response.setStatus(500);
            response.setBody({
                status: 'error',
                message: errorMsg,
                errorCode: errorCode
            });
            return;
        }

        var data = result.data || {};
        response.setStatus(200);
        response.setBody({
            status: 'success',
            conversationId: data.conversationId || '',
            executionPlanId: data.executionPlanId || ''
        });

    } catch (e) {
        gs.error('chatSync error: ' + e.message);
        response.setStatus(500);
        response.setBody({
            status: 'error',
            message: e.toString()
        });
    }
})(request, response);
