// Chromium starts one process per request. Never forward a browser-supplied method or key.
import { connect } from 'node:net'
import { destinations } from '../brain/src/web-references.ts'
import { join } from 'node:path'

const home = process.argv[2] || ''
const spaces = join(home,'live/spaces')
export function rpc(home,method,params) {
  return new Promise((resolve,reject)=>{
    const socket = connect(join(home,'brain.sock'))
    socket.setTimeout(8000,()=>socket.destroy(Error('timeout')))
    socket.on('error',reject)
    socket.on('end',()=>reject(Error('closed')))
    socket.setEncoding('utf8')
    let line = ''
    socket.on('data',part=>{
      line += part
      if (!line.includes('\n')) return
      socket.destroy()
      try {
        const response = JSON.parse(line)
        if ('error' in response) reject(Error('rejected'))
        else resolve(response.result)
      } catch(e) { reject(e) }
    })
    socket.write(JSON.stringify({id:1,method,params})+'\n')
  })
}

async function handle(request) {
  if (['lookup','count','open'].includes(request.op)) {
    const rows = await rpc(home,'web.references',{url:request.url})
    if (request.op==='count') return rows.length
    if (request.op==='lookup') return rows
    // Re-resolve on each click. Never accept a navigation target from the browser.
    const row = rows.find(r=>r.space===request.space && r.id===request.id && r.kind===request.kind)
    if (!row) throw Error()
    const value = row.kind==='conversation' ? {chat:Number(row.id)} :
      {place:row.page ? {space:row.space,page:row.page,id:row.id,title:row.name} : row.space}
    await rpc(home,'ui.emit',{name:'web-reference',value})
    return true
  }
  // Don't deliver new references into a key already mirrored by a live link.
  const links = await rpc(home,'data.get',{key:'shares/list'}) || []
  const list = destinations(spaces).filter(s=>!links.some(link=>!link.revoked && link.keys.includes(s.id+'/web-clips')))
  if (request.op==='list') return list
  const space = list.find(s=>s.id===request.space)
  if (!space) throw Error()
  const key = space.id+'/web-clips'
  if (request.op==='read') {
    const items = await rpc(home,'data.get',{key}) || []
    const index = request.id===undefined ? request.index : [...items].reverse().findIndex(r=>r.id===request.id)
    if (!Number.isSafeInteger(index) || index<0) throw Error()
    const item = items.at(-1-index)
    if (item && item.kind!=='text') {
      if (!/^uploads\/[a-f0-9]{8}-clip-[a-f0-9-]{36}\.png$/.test(item.material) ||
          !item.material.endsWith('-clip-'+item.id+'.png')) throw Error()
      const file = await rpc(home,'files.read',{src:item.material})
      item.material = 'data:image/png;base64,'+file.data
    }
    return {count:items.length,item,index}
  }
  const {kind,url,note,material} = request
  if (request.op!=='save' || !space.accept.includes(kind) || typeof note!=='string' ||
      note.length>500 || (space.requireNote && !note.trim()) ||
      typeof url!=='string' || url.length>8192 || !/^https?:\/\//.test(url) ||
      new URL(url).username || new URL(url).password ||
      typeof material!=='string' || !material ||
      (kind==='text' ? material.length>32000 :
        !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(material))) throw Error()
  const record = {id:crypto.randomUUID(),at:Date.now(),url,kind,note,material,tag:space.tag}
  if (kind!=='text') {
    const files = [{name:'clip-'+record.id+'.png',data:material.split(',')[1]}]
    const [image] = await rpc(home,'files.receive',{files})
    record.material = image.src
  }
  await rpc(home,'data.add',{key,records:[record]})
  return record.id
}

function send(value) {
  const body = Buffer.from(JSON.stringify(value))
  if (body.length>950000) throw Error()
  const header = Buffer.alloc(4)
  header.writeUInt32LE(body.length)
  process.stdout.write(Buffer.concat([header,body]))
}

if (import.meta.main) {
  try {
    let input = Buffer.alloc(0)
    for await (const part of process.stdin) {
      input = Buffer.concat([input,part])
      if (input.length<4) continue
      const size = input.readUInt32LE()
      if (size>900000) throw Error()
      if (input.length>=size+4) {
        send({value:await handle(JSON.parse(input.subarray(4,4+size)))})
        break
      }
    }
  } catch { send({error:'Check that Spaces is running and this space still accepts this selection.'}) }
}
