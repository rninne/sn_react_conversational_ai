(function process(/*RESTAPIRequest*/ request, /*RESTAPIResponse*/ response) {
    try {
        var agents = [];
        var gr = new GlideRecord('sn_aia_agent');
        gr.orderBy('name');
        gr.query();

        while (gr.next()) {
            agents.push({
                sys_id: gr.getUniqueValue(),
                name: gr.getValue('name') || '',
                description: gr.getValue('description') || '',
                role: gr.getValue('role') || ''
            });
        }

        // Look up the persistent CS session for the current user.
        // All conversations for a user share the same session.
        var sessionId = '';

        // First, find the consumer record for the current user
        var consumerGr = new GlideRecord('sys_cs_consumer');
        consumerGr.addQuery('user_id', gs.getUserID());
        consumerGr.setLimit(1);
        consumerGr.query();

        var consumerSysId = '';
        if (consumerGr.next()) {
            consumerSysId = consumerGr.getUniqueValue();
        }

        // Query sys_cs_message for the consumer to find their persistent session
        if (consumerSysId) {
            var msgGr = new GlideRecord('sys_cs_message');
            msgGr.addQuery('consumer', consumerSysId);
            msgGr.addNotNullQuery('session');
            msgGr.setLimit(1);
            msgGr.orderByDesc('sys_created_on');
            msgGr.query();
            if (msgGr.next()) {
                sessionId = msgGr.getValue('session');
            }
        }

        response.setStatus(200);
        response.setBody({
            agents: agents,
            sessionId: sessionId
        });
    } catch (e) {
        gs.error('AgentService getAgents error: ' + e.message);
        response.setStatus(500);
        response.setBody({ error: { message: e.toString() } });
    }
})(request, response);
