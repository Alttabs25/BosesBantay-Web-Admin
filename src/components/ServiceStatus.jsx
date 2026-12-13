import { useCallback, useEffect, useRef, useState } from 'react'
import { RefreshCw, Save, Wifi, RotateCcw } from 'lucide-react'
import { supabase } from '../lib/supabaseClient'
import './ServiceStatus.css'

const ENDPOINT_STORAGE_KEY='bb-local-status-endpoint'
const CONFIGURED_ENDPOINT=import.meta.env.VITE_LOCAL_STATUS_ENDPOINT||''

function normalizeEndpoint(value){
  let parsed
  try{parsed=new URL(value.trim())}catch{throw new Error('Enter the full service URL, including https://.')}
  if(!['https:','http:'].includes(parsed.protocol)||parsed.username||parsed.password||parsed.search||parsed.hash||!['','/'].includes(parsed.pathname))throw new Error('Enter only the base endpoint URL, without a path.')
  if(parsed.protocol==='http:'&&!['localhost','127.0.0.1'].includes(parsed.hostname))throw new Error('Use HTTPS for remote endpoints.')
  return parsed.origin
}

export default function ServiceStatus(){
  const [endpoint,setEndpoint]=useState(()=>{
    try{return localStorage.getItem(ENDPOINT_STORAGE_KEY)||CONFIGURED_ENDPOINT}catch{return CONFIGURED_ENDPOINT}
  })
  const [endpointDraft,setEndpointDraft]=useState(()=>{
    try{return localStorage.getItem(ENDPOINT_STORAGE_KEY)||CONFIGURED_ENDPOINT}catch{return CONFIGURED_ENDPOINT}
  })
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  const [checkedAt,setCheckedAt]=useState(null),[services,setServices]=useState([])
  const requestActive=useRef(false)

  const checkStatus=useCallback(async()=>{
    if(!endpoint.trim())return
    if(requestActive.current)return
    requestActive.current=true
    setBusy(true);setError('')
    try{
      const base=normalizeEndpoint(endpoint)
      const {data:sessionData,error:sessionError}=await supabase.auth.getSession()
      if(sessionError)throw sessionError
      const accessToken=sessionData.session?.access_token
      if(!accessToken)throw new Error('Sign in to the Web Admin to view service status.')
      const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),8000)
      let response
      try{response=await fetch(base+'/status',{method:'GET',headers:{Authorization:`Bearer ${accessToken}`,'ngrok-skip-browser-warning':'1'},cache:'no-store',signal:controller.signal})}
      finally{clearTimeout(timeout)}
      const payload=await response.json().catch(()=>null)
      if(!response.ok||payload?.service!=='boses-local-readonly-status')throw new Error(payload?.error||'Could not verify the local status endpoint.')
      if(!payload.services?.length)throw new Error('The endpoint responded, but returned no service status.')
      setServices(payload.services);setCheckedAt(new Date())
    }catch(reason){
      setServices([]);setCheckedAt(null)
      setError(reason.name==='AbortError'?'Status check timed out. Make sure the laptop, local gateway and tunnel are running.':reason instanceof TypeError?'Could not reach the endpoint. Check the URL and make sure the laptop gateway and tunnel are running.':reason.message||'Unable to reach the laptop status endpoint.')
    }finally{requestActive.current=false;setBusy(false)}
  },[endpoint])

  useEffect(()=>{
    checkStatus()
    const timer=setInterval(()=>checkStatus(false),30000)
    return()=>clearInterval(timer)
  },[checkStatus])

  function saveEndpoint(){
    try{
      const normalized=normalizeEndpoint(endpointDraft)
      try{localStorage.setItem(ENDPOINT_STORAGE_KEY,normalized)}catch{}
      setEndpoint(normalized);setEndpointDraft(normalized);setError('')
      if(normalized===endpoint)checkStatus()
    }catch(reason){setError(reason.message)}
  }

  function useConfiguredEndpoint(){
    try{localStorage.removeItem(ENDPOINT_STORAGE_KEY)}catch{}
    setEndpoint(CONFIGURED_ENDPOINT);setEndpointDraft(CONFIGURED_ENDPOINT)
    setError('')
  }

  return <section className="remote-status" aria-label="Laptop service status">
    <header className="remote-status-header"><div><p className="remote-status-kicker">LAPTOP CONNECTION</p><h2>Service Status</h2><p>Automatically checks the laptop gateway, transcription and AI services.</p></div><div className="remote-status-header-state"><span className={`remote-status-pill ${checkedAt?'is-online':''}`}><i/>{busy?'Checking':checkedAt?'Connected':endpoint?'Waiting for laptop':'Endpoint needed'}</span><button type="button" className="remote-check" onClick={()=>checkStatus()} disabled={busy||!endpoint}><RefreshCw size={15} className={busy?'remote-spinning':''}/>{busy?'Checking…':'Check now'}</button></div></header>
    <div className="remote-status-config">
      <label className="remote-endpoint-field"><span>Service endpoint</span><input value={endpointDraft} onChange={event=>setEndpointDraft(event.target.value)} placeholder="https://your-service-domain" inputMode="url" autoComplete="url"/></label>
      <div className="remote-endpoint-actions"><button type="button" className="remote-save" onClick={saveEndpoint}><Save size={15}/>Save endpoint</button>{CONFIGURED_ENDPOINT&&endpoint!==CONFIGURED_ENDPOINT&&<button type="button" className="remote-reset-endpoint" onClick={useConfiguredEndpoint}><RotateCcw size={14}/>Use configured</button>}</div>
    </div>
    <p className="remote-status-hint">Status is available to signed-in Web Admin staff. Use the public HTTPS address shown by the local services app; localhost and LAN addresses only work on the same device or network. The laptop and tunnel must be online for these checks.</p>
    {error&&<p className="remote-status-error" role="alert">{error}</p>}
    <div className="remote-status-results">
      {services.length?services.map(item=><article className="remote-service-item" key={item.id}><div><strong>{item.name}</strong><span>{item.detail}</span></div><span className={`remote-service-state ${item.status==='online'?'is-online':'is-offline'}`}>{item.status==='online'?'Online':item.status==='offline'?'Offline':'Not configured'}</span></article>):<div className="remote-status-empty"><Wifi size={20}/><div><strong>{!endpoint?'Add the laptop endpoint':error?'Laptop not reachable':'Checking laptop services'}</strong><p>{error||(!endpoint?'Enter the endpoint shown in the local services app.':'The laptop and its tunnel need to be running.')}</p></div></div>}
    </div>
    <footer className="remote-status-footer"><span>{checkedAt?`Updated ${checkedAt.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'})} · Checks every 30 seconds`:'Checks every 30 seconds'}</span><span>Read-only · Signed-in Web Admin staff · Controls stay in the desktop app</span></footer>
  </section>
}
