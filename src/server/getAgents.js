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

        response.setStatus(200);
        response.setBody({ agents: agents });
    } catch (e) {
        gs.error('AgentService getAgents error: ' + e.message);
        response.setStatus(500);
        response.setBody({ error: { message: e.toString() } });
    }
})(request, response);
