import { useState, useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { Bell } from 'lucide-react'
import { useAgentIdentity } from '../../hooks/useAgentIdentity'
import { useAuth } from '../../../../../../Core/src/context/AuthContext'
import { getProfileImageUrl } from '../../utils/profileImageHelper'
import './Header.css'
import AuthImage from '../../../../../../Core/src/auth/AuthImage';

function Header() {
  const [imageError, setImageError] = useState(false)
  const location = useLocation()
  const { currentUser } = useAuth()
  const { agentId, agentData, loadingAgent } = useAgentIdentity()

  const getPageTitle = () => {
    switch (location.pathname) {
      case '/Agent/dashboard':
        return 'Agent Dashboard'
      case '/Agent/add-customer':
        return 'Add Customer'
      case '/Agent/submission-history':
        return 'Submission History'
      case '/Agent/profile':
        return 'My Profile'
      default:
        return 'Agent Portal'
    }
  }

  const [imageVersion, setImageVersion] = useState(Date.now())
  const resolvedAgentId = agentId
    || agentData?.agentId
    || agentData?.AgentId
    || agentData?.AgentID
    || agentData?.agentID
    || agentData?.id
    || currentUser?.agentId
    || currentUser?.AgentId
    || currentUser?.AgentID
    || currentUser?.agentID
  const profileImageUrl = resolvedAgentId ? getProfileImageUrl('Agent', resolvedAgentId, imageVersion) : null

  useEffect(() => {
    setImageError(false)
  }, [profileImageUrl])

  useEffect(() => {
    const handleUpdate = (e) => {
      if (!e.detail?.role || e.detail.role.toLowerCase().includes('agent')) {
        setImageVersion(e.detail?.timestamp || Date.now())
        setImageError(false)
      }
    }
    window.addEventListener('profile-image-updated', handleUpdate)
    return () => window.removeEventListener('profile-image-updated', handleUpdate)
  }, [])

  const agentName = agentData?.fullName || currentUser?.fullName || currentUser?.name || 'Agent'
  const agentInitial = agentName ? agentName.charAt(0).toUpperCase() : 'A'
  const agentCode = agentData?.agentCode || currentUser?.agentCode || 'N/A'

  return (
    <header className="header">
      {/* Left Section */}
      <div className="header-left">
        <h2 className="header-page-title">{getPageTitle()}</h2>
      </div>

      {/* Right Section */}
      <div className="header-right">
        <button className="header-notification" aria-label="Notifications">
          <Bell size={18} strokeWidth={1.8} />
          <span className="header-notification-badge">3</span>
        </button>

        <div className="header-profile">
          <div className="header-avatar" style={{ overflow: 'hidden' }}>
            {loadingAgent ? '' : (!imageError && profileImageUrl) ? (
              <AuthImage 
                src={profileImageUrl} 
                alt={agentName}
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                onLoad={() => setImageError(false)}
                onError={() => setImageError(true)}
              />
            ) : (
              <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%', height: '100%' }}>
                {agentInitial}
              </span>
            )}
          </div>
          <div className="header-user-info">
            <span className="header-user-name">{loadingAgent ? 'Loading...' : agentName}</span>
            <span className="header-user-role">Agent ID : {loadingAgent ? '...' : agentCode}</span>
          </div>
        </div>
      </div>
    </header>
  )
}

export default Header
