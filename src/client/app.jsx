import React, { useState, useEffect, useMemo } from 'react'
import { IncidentService } from './services/IncidentService'
import { AgentService } from './services/AgentService'
import IncidentList from './components/IncidentList'
import IncidentForm from './components/IncidentForm'
import ChatWidget from './components/ChatWidget'
import './app.css'

export default function App() {
    const [incidents, setIncidents] = useState([])
    const [loading, setLoading] = useState(true)
    const [showForm, setShowForm] = useState(false)
    const [selectedIncident, setSelectedIncident] = useState(null)
    const [error, setError] = useState(null)
    const [agents, setAgents] = useState([])
    const [selectedAgent, setSelectedAgent] = useState(null)
    const [sessionId, setSessionId] = useState('')

    const incidentService = useMemo(() => new IncidentService(), [])
    const agentService = useMemo(() => new AgentService(), [])

    const refreshIncidents = async () => {
        try {
            setLoading(true)
            setError(null)
            const data = await incidentService.list()
            setIncidents(data)
        } catch (err) {
            setError('Failed to load incidents: ' + (err.message || 'Unknown error'))
            console.error(err)
        } finally {
            setLoading(false)
        }
    }

    const fetchAgents = async () => {
        try {
            const result = await agentService.list()
            // AgentService now returns {agents: [...], sessionId: "..."}
            setAgents(result.agents)
            if (result.sessionId) {
                setSessionId(result.sessionId)
                console.log('[App] Got persistent sessionId:', result.sessionId)
            }
        } catch (err) {
            console.error('Failed to load agents:', err)
            // Non-blocking: agents list will just be empty
        }
    }

    useEffect(() => {
        void refreshIncidents()
        void fetchAgents()
    }, [])

    const handleAgentChange = (e) => {
        const value = e.target.value
        if (value === 'demo') {
            setSelectedAgent(null)
        } else {
            const agent = agents.find((a) => {
                const sysId = typeof a.sys_id === 'object' ? a.sys_id.value : a.sys_id
                return sysId === value
            })
            setSelectedAgent(agent || null)
        }
    }

    const getAgentSysId = () => {
        if (!selectedAgent) return undefined
        return typeof selectedAgent.sys_id === 'object' ? selectedAgent.sys_id.value : selectedAgent.sys_id
    }

    const getChatMode = () => {
        return selectedAgent ? 'direct' : 'demo'
    }

    const handleCreateClick = () => {
        setSelectedIncident(null)
        setShowForm(true)
    }

    const handleEditClick = (incident) => {
        setSelectedIncident(incident)
        setShowForm(true)
    }

    const handleFormClose = () => {
        setShowForm(false)
        setSelectedIncident(null)
    }

    const handleFormSubmit = async (formData) => {
        setLoading(true)
        try {
            if (selectedIncident) {
                const sysId =
                    typeof selectedIncident.sys_id === 'object'
                        ? selectedIncident.sys_id.value
                        : selectedIncident.sys_id
                await incidentService.update(sysId, formData)
            } else {
                await incidentService.create(formData)
            }
            setShowForm(false)
            await refreshIncidents()
        } catch (err) {
            setError('Failed to save incident: ' + (err.message || 'Unknown error'))
            console.error(err)
        } finally {
            setLoading(false)
        }
    }

    return (
        <div className="incident-app">
            <header className="app-header">
                <h1>Incident Response Manager</h1>
                <div className="header-controls">
                    <div className="agent-selector">
                        <label htmlFor="agent-select" className="agent-selector-label">
                            AI Agent:
                        </label>
                        <select
                            id="agent-select"
                            className="agent-select"
                            value={selectedAgent ? getAgentSysId() : 'demo'}
                            onChange={handleAgentChange}
                        >
                            <option value="demo">🤖 Demo Mode</option>
                            {agents.map((agent) => {
                                const sysId = typeof agent.sys_id === 'object' ? agent.sys_id.value : agent.sys_id
                                const name = typeof agent.name === 'object' ? agent.name.display_value : agent.name
                                const description = typeof agent.description === 'object' ? agent.description.display_value : agent.description
                                return (
                                    <option key={sysId} value={sysId} title={description || ''}>
                                        🧠 {name}
                                    </option>
                                )
                            })}
                        </select>
                    </div>
                    <button className="create-button" onClick={handleCreateClick}>
                        Create New Incident
                    </button>
                </div>
            </header>

            {error && (
                <div className="error-message">
                    {error}
                    <button onClick={() => setError(null)}>Dismiss</button>
                </div>
            )}

            {loading ? (
                <div className="loading">Loading...</div>
            ) : (
                <IncidentList
                    incidents={incidents}
                    onEdit={handleEditClick}
                    onRefresh={refreshIncidents}
                    service={incidentService}
                />
            )}

            {showForm && (
                <IncidentForm incident={selectedIncident} onSubmit={handleFormSubmit} onCancel={handleFormClose} />
            )}

            <ChatWidget
                key={selectedAgent ? getAgentSysId() : 'demo'}
                mode={getChatMode()}
                agentId={getAgentSysId()}
                sessionId={sessionId}
                title="Incident AI Assistant"
                subtitle={selectedAgent ? `Connected to ${typeof selectedAgent.name === 'object' ? selectedAgent.name.display_value : selectedAgent.name}` : 'Ask me about incidents'}
                welcomeMessage="Hi! I'm your Incident AI Assistant. I can help you create, update, find, or resolve incidents. What would you like to do?"
                floating={true}
            />
        </div>
    )
}
