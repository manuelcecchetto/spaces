const $ = selector=>document.querySelector(selector)
const space = $('#space'), note = $('textarea'), form = $('form')
const canvas = $('canvas'), ctx = canvas.getContext('2d')
const article = $('article'), hint = $('#hint'), source = $('#source')
const modes = [...document.querySelectorAll('nav button')]
const frame = new Image()
let draft, kind, material, start, spaces, index = 0

function error(message) {
  $('#error').textContent = message
  if (message) $('#error').scrollIntoView()
}

async function native(request) {
  let response
  try { response = await chrome.runtime.sendNativeMessage('app.usespaces.clip',request) }
  catch { throw Error('Connect the Spaces native host, then try again.') }
  if (response.error) throw Error(response.error)
  return response.value
}

function preview(type,value) {
  article.replaceChildren()
  article.hidden = !value
  if (type==='text') article.textContent = value
  else if (value && value.startsWith('data:image/png;base64,')) {
    const img = new Image()
    img.src = value
    article.append(img)
  }
}

function validate() {
  const target = spaces.find(s=>s.id===space.value)
  note.placeholder = target?.requireNote ? 'Add a note to save here' : 'What caught your eye?'
  $('#save').disabled = !target || !material || (target.requireNote && !note.value.trim())
}

function choose(type) {
  error('')
  kind = type
  start = null
  material = type==='text' ? draft.text : ''
  preview(kind,material)
  for (const button of modes) button.setAttribute('aria-pressed',String(type===button.id))
  canvas.hidden = type==='text'
  if (draft.frame) ctx.drawImage(frame,0,0)
  hint.textContent = type==='area' ? 'Drag around a detail. The preview will show exactly what gets saved.' :
    type==='image' ? 'Click a fully visible image. Use Rectangle for other details.' : 'Only this passage will be saved with the source and your note.'
  const previous = space.value
  space.replaceChildren(new Option('Choose a space',''))
  for (const s of spaces.filter(s=>s.accept.includes(type))) {
    space.add(new Option(s.name+'  ·  '+s.id+(s.tag?'  /  '+s.tag:''),s.id))
    if (s.id===previous) space.value = s.id
  }
  if (space.length===1) error('No local spaces accept this kind of clip.')
  validate()
}

function point(e) {
  const r = canvas.getBoundingClientRect()
  const clamp = x=>Math.max(0,Math.min(x,1))
  return [clamp((e.clientX-r.left)/r.width),clamp((e.clientY-r.top)/r.height)]
}

function rect(e) {
  const [x,y] = point(e)
  const [a,b] = start
  return [Math.min(a,x),Math.min(b,y),Math.abs(x-a),Math.abs(y-b)]
}

function pixels([x,y,w,h]) {
  const left = Math.round(x*frame.width), top = Math.round(y*frame.height)
  return [left,top,Math.round((x+w)*frame.width)-left,Math.round((y+h)*frame.height)-top]
}

canvas.onpointerdown = e=>{
  if (e.button!==0) return
  start = point(e)
  canvas.setPointerCapture(e.pointerId)
}
canvas.onpointermove = e=>{
  if (!start || kind!=='area') return
  ctx.drawImage(frame,0,0)
  ctx.strokeStyle = '#008e67'
  ctx.lineWidth = 3
  ctx.strokeRect(...pixels(rect(e)))
}
canvas.onpointercancel = ()=>choose(kind)
canvas.onpointerup = e=>{
  if (!start) return
  const [a,b] = point(e)
  const region = kind==='area' ? rect(e) :
    draft.images.find(([x,y,w,h])=>a>=x && a<x+w && b>=y && b<y+h)
  start = null
  if (!region) return error('No image there. Try Rectangle.')
  const [x,y,w,h] = pixels(region)
  if (!w || !h) return
  const crop = document.createElement('canvas')
  crop.width = w
  crop.height = h
  crop.getContext('2d').drawImage(frame,x,y,w,h,0,0,w,h)
  material = crop.toDataURL()
  if (material.length>800000) {
    choose(kind)
    return error('That image is too large. Select a smaller detail.')
  }
  error('')
  canvas.hidden = true
  preview(kind,material)
  hint.textContent = 'Preview · Click the selection mode again to redraw.'
  validate()
}

let revision = 0
async function read(idOfClip) {
  const current = ++revision
  hint.textContent = source.textContent = ''
  article.hidden = $('#paging').hidden = true
  error('')
  const id = space.value
  const result = await native({op:'read',space:id,index,id:idOfClip})
  if (revision!==current) return
  index = result.index
  const {item,count} = result
  hint.textContent = item ? item.note : 'No clips yet.'
  preview(item?.kind,item?.material)
  source.textContent = item ? item.url+'\n'+new Date(item.at).toLocaleString()+(item.tag?'  ·  '+item.tag:'') : ''
  $('#paging').hidden = count<2
  $('footer span').textContent = (index+1)+' / '+count
  $('#newer').disabled = !index
  $('#older').disabled = index+1>=count
}

async function init() {
  const token = location.hash.slice(1)
  if (token) {
    draft = await chrome.runtime.sendMessage(token)
    if (!draft || draft.error) return error(draft?.error || 'Selection expired. Clip again from the source tab.')
    if (draft.frame) {
      frame.src = draft.frame
      await frame.decode()
      canvas.width = frame.width
      canvas.height = frame.height
    } else {
      if (draft.text.length>32000) return error('Select fewer than 32,001 characters.')
      $('nav').hidden = true
    }
    source.textContent = draft.url
  }
  spaces = await native({op:'list'})
  if (!spaces.length) return error('Create a local space in Spaces first.')
  $('#editor').hidden = false
  if (!token) {
    $('nav').hidden = true
    for (const s of spaces) space.add(new Option(s.name+'  ·  '+s.id,s.id))
    space.value = new URLSearchParams(location.search).get('space') || spaces[0].id
    const load = n=>{ index=n; read().catch(e=>error(e.message)) }
    space.onchange = ()=>load(0)
    $('#newer').onclick = ()=>load(index-1)
    $('#older').onclick = ()=>load(index+1)
    return read(new URLSearchParams(location.search).get('clip') ?? undefined)
  }
  await references(draft.url)
  form.hidden = false
  $('#text').hidden = !draft.text.trim()
  $('#image').disabled = !draft.images.length
  for (const button of modes) button.onclick = ()=>choose(button.id)
  choose(draft.frame?'area':'text')
  note.oninput = space.onchange = validate
  $('#cancel').onclick = ()=>window.close()
  form.onsubmit = async e=>{
    e.preventDefault()
    if ($('#save').disabled) return
    const id = space.value
    $('#editor').inert = true
    try {
      await native({op:'save',space:id,kind,material,url:draft.url,note:note.value})
      location.replace('clips.html?space='+id)
    } catch(e) {
      $('#editor').inert = false
      error(e.message)
    }
  }
}

init().catch(e=>error(e.message))

async function references(url) {
  const {protocol,hostname} = new URL(url)
  const origin = protocol+'//'+hostname+'/*'
  const auto = $('#auto'), matches = $('#matches'), lookup = $('#lookup')
  $('#references').hidden = false
  $('bdi').textContent = hostname
  const enabled = async()=> (await chrome.permissions.getAll()).origins.includes(origin)
  auto.checked = await enabled()
  auto.onchange = async()=>{
    try {
      const grant = {origins:[origin]}
      if (auto.checked) await chrome.permissions.request(grant)
      else await chrome.permissions.remove(grant)
    } catch { error('Check site access in extension settings.') }
    auto.checked = await enabled()
    if (auto.checked) lookup.click()
  }
  lookup.onclick = async()=>{
    error('')
    lookup.disabled = true
    matches.textContent = 'Checking this page…'
    try {
      const rows = await native({op:'lookup',url})
      matches.textContent = rows.length ? '' : 'No local references to this page.'
      lookup.textContent = 'Check again'
      for (const {space,id,kind,name,text,note} of rows) {
        const row = document.createElement('button')
        const title = document.createElement('strong')
        title.textContent = name+'  ·  '+kind
        const body = document.createElement('span')
        body.textContent = text
        row.append(title,body)
        if (note) {
          const detail = document.createElement('small')
          detail.textContent = note
          row.append(detail)
        }
        row.onclick = async()=>{
          row.disabled = true
          try {
            await native({op:'open',url,space,id,kind})
            if (kind==='clip') await chrome.tabs.create({url:chrome.runtime.getURL('clips.html?'+new URLSearchParams({space,clip:id}))})
          } catch { error('Check that Spaces is running, then check this page again.') }
          finally { row.disabled = false }
        }
        matches.append(row)
      }
    } catch {
      matches.textContent = 'Could not check references. Start Spaces or wait for indexing to finish, then try again.'
    } finally { lookup.disabled = false }
  }
  if (auto.checked) lookup.click()
}
