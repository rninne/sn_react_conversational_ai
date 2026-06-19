(function process(/*RESTAPIRequest*/ request, /*RESTAPIResponse*/ response) {
    try {
        var sessionId = '';

        // Find the consumer record for the current user
        var consumerGr = new GlideRecord('sys_cs_consumer');
        consumerGr.addQuery('user_id', gs.getUserID());
        consumerGr.setLimit(1);
        consumerGr.query();

        if (consumerGr.next()) {
            // Query sys_cs_message for the consumer to find their persistent session
            var msgGr = new GlideRecord('sys_cs_message');
            msgGr.addQuery('consumer', consumerGr.getUniqueValue());
            msgGr.addNotNullQuery('session');
            msgGr.setLimit(1);
            msgGr.orderByDesc('sys_created_on');
            msgGr.query();
            if (msgGr.next()) {
                sessionId = msgGr.getValue('session');
            }
        }

        response.setStatus(200);
        response.setBody({ status: 'success', sessionId: sessionId });
    } catch (e) {
        gs.error('initSession error: ' + e.message);
        response.setStatus(500);
        response.setBody({ status: 'error', message: e.toString() });
    }
})(request, response);
