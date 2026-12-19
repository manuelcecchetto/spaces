// Run once after loading the unpacked extension. No listener or browser-wide access.
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'

const [id, directory, home] = process.argv.slice(2)
if (!/^[a-p]{32}$/.test(id) || !directory || !home)
  throw Error('Expected extension ID, NativeMessagingHosts directory and Spaces home')
const folder = resolve(directory)
mkdirSync(folder, {recursive:true})
const name = 'app.usespaces.clip'
const path = join(folder, name)
const quote = s => "'" + s.replaceAll("'", "'\\''") + "'"
const args = [process.execPath, join(import.meta.dirname,'host.mjs'), resolve(home)]
writeFileSync(path, '#!/bin/sh\nexec '+args.map(quote).join(' ')+' "$@"\n', {mode:0o700,flag:'wx'})
writeFileSync(path+'.json', JSON.stringify({
  name, path, type:'stdio', description:'Save a selection to Spaces',
  allowed_origins:['chrome-extension://'+id+'/']
}), {flag:'wx'})
