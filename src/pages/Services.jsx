import ComputersPanel from '../components/ComputersPanel'
import ServiceControls from '../components/ServiceControls'

export default function Services() {
  return (
    <div>
      {/* Phase 2: host computers enrolled with one-time codes (works on Vercel). */}
      <ComputersPanel />
      {/* Local-only start/stop controls (needs the laptop's local adapter). */}
      <ServiceControls />
    </div>
  )
}
