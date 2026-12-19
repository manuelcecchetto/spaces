// The page never sees the review UI, destinations or note. Keep the viewport only in memory.
chrome.action.onClicked.addListener(async tab=>{
  let draft
  try {
    if (!/^https?:\/\//.test(tab.url)) throw Error()
    const [{result,documentId}] = await chrome.scripting.executeScript({
      target:{tabId:tab.id},
      func:()=>({
        url:location.href,
        text:getSelection().toString(),
        images:Array.from(document.images,img=>img.getBoundingClientRect())
          .filter(r=>r.width && r.height && r.left>=0 && r.top>=0 && r.right<=innerWidth && r.bottom<=innerHeight)
          .map(r=>[r.left/innerWidth,r.top/innerHeight,r.width/innerWidth,r.height/innerHeight])
      })
    })
    const active = async()=>{
      const [current] = await chrome.tabs.query({active:true,windowId:tab.windowId})
      if (current.id!==tab.id || current.url!==result.url) throw Error()
    }
    await active()
    // A selected passage needs no screenshot, even temporarily.
    const frame = result.text.trim() ? null : await chrome.tabs.captureVisibleTab(tab.windowId,{format:'png'})
    await active()
    const [after] = await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>location.href})
    if (after.documentId!==documentId || after.result!==result.url) throw Error()
    draft = {...result,frame}
  } catch (e) {
    draft = {error:String(e).includes('MAX_CAPTURE_VISIBLE_TAB') ?
      'Wait a second before taking another clip.' : 'Open a normal web page, then click Clip to Spaces again.'}
  }

  const token = crypto.randomUUID()
  const url = chrome.runtime.getURL('clips.html#'+token)
  function deliver(message,sender,reply) {
    if (sender.url!==url || message!==token) return
    reply(draft)
    clearTimeout(timer)
    chrome.runtime.onMessage.removeListener(deliver)
  }
  const timer = setTimeout(()=>chrome.runtime.onMessage.removeListener(deliver),10000)
  chrome.runtime.onMessage.addListener(deliver)
  await chrome.tabs.create({url,windowId:tab.windowId})
})

// activeTab grants are temporary, not consent to watch a site. Check persistent grants only.
const pending = new Map()
async function badge(tabId,tab) {
  const token = Symbol()
  pending.set(tabId,token)
  const set = text=>chrome.action.setBadgeText({tabId,text}).catch(()=>{})
  try {
    await set('')
    if (!/^https?:\/\//.test(tab.url) || tab.incognito) return
    const {protocol,hostname} = new URL(tab.url)
    if (!(await chrome.permissions.getAll()).origins.includes(protocol+'//'+hostname+'/*')) return
    const {value} = await chrome.runtime.sendNativeMessage('app.usespaces.clip',{op:'count',url:tab.url})
    if (pending.get(tabId)===token && value) await set(String(value))
  } catch { /* No badge while the home or tab is unavailable. */ }
  finally { if (pending.get(tabId)===token) pending.delete(tabId) }
}
chrome.tabs.onUpdated.addListener((id,change,tab)=>{
  if (change.status==='loading') {
    pending.delete(id)
    chrome.action.setBadgeText({tabId:id,text:''}).catch(()=>{})
  } else if (change.status==='complete' || change.url) badge(id,tab)
})
chrome.permissions.onRemoved.addListener(async()=>{
  pending.clear()
  for (const tab of await chrome.tabs.query({})) chrome.action.setBadgeText({tabId:tab.id,text:''}).catch(()=>{})
})
