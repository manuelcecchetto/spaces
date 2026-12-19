// From repository root. Chromium uses a private pipe, never a shared debugging port.
import {chromium} from 'playwright-core'
import {PNG} from 'pngjs'
import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {resolve,join} from 'node:path'
import {rmSync,mkdirSync,mkdtempSync,cpSync,writeFileSync,readFileSync,readdirSync} from 'node:fs'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import {rpc} from './host.mjs'

const root = mkdtempSync(resolve('clip/node_modules/check-'))
// Keep the socket short even in deep worktrees.
const home = mkdtempSync(resolve('.c'))
const env = {HOME:root,TMPDIR:root,PATH:process.env.PATH,PI_CODING_AGENT_DIR:root+'/agent',SPACES_HOME:home,SPACES_HEADLESS:'1'}
const desktop = process.env.SPACES_TEST_BINARY
if (desktop) {
  env.SPACES_DEV_MODEL='1'
  env.SPACES_DEV_MODEL_SPEED='10000'
  writeFileSync(home+'/config.json',JSON.stringify({onboarded:true,model:'spaces-dev/synthetic'}))
}
const ext = resolve('clip/extension')
const evidence = resolve(process.env.CLIP_PROOF || 'clip/node_modules/proof')
mkdirSync(evidence,{recursive:true})
cpSync('seed',home+'/app',{recursive:true})
const git = (...args)=>execFileSync('git',['-c','user.name=Scratch','-c','user.email=scratch@example.invalid',...args],{cwd:home+'/app',env})
git('init','-q')
git('add','.')
git('commit','-qm','Seed')
const design = home+'/app/spaces/design-reference'
cpSync('clip/reference',design,{recursive:true})
const readingSpace = home+'/app/spaces/reading'
cpSync(design+'/web',readingSpace+'/web',{recursive:true})
writeFileSync(readingSpace+'/main.js',readFileSync(design+'/main.js','utf8')
  .replaceAll('design-reference','reading').replace('Design references','Reading'))
if (desktop) {
  for (const [id,label] of [['timing','Timing'],['production','Production']]) {
    const path=home+'/app/spaces/'+id
    cpSync(readingSpace,path,{recursive:true})
    writeFileSync(path+'/main.js',readFileSync(path+'/main.js','utf8').replaceAll('reading',id).replace('Reading',label))
    if (id==='production') writeFileSync(path+'/capture.json','{"conversations":true,"references":true}')
  }
}
git('add','spaces')
git('commit','-qm','Two scratch spaces')
let brain, ctx
const get = id=>rpc(home,'data.get',{key:id+'/web-clips'})
async function boot(window=false) {
  const options = {...env,SPACES_BRAIN_DIR:resolve('brain'),SPACES_NODE:process.execPath,SPACES_DEV_INPUT:'1'}
  delete options.SPACES_HEADLESS
  brain = window ? spawn(desktop,[],{env:options,stdio:['ignore','ignore','inherit']}) : spawn(process.execPath,['brain/src/main.ts'],{env,stdio:['ignore','ignore','inherit']})
  const until = Date.now()+12000
  while (Date.now()<until && brain.exitCode===null) {
    try { await get('reading'); return } catch { await delay(120) }
  }
  throw Error('Brain did not start')
}
async function stop() {
  if (!brain || brain.exitCode!==null) return
  const exit = once(brain,'exit',{signal:AbortSignal.timeout(6000)})
  brain.kill('SIGTERM')
  const [code,signal] = await exit
  assert.ok(code===0 || signal==="SIGTERM")
}
const passage='Let the shadow move first. Hold the frame until the eye finds the second circle.'
const illustration='<svg xmlns="http://www.w3.org/2000/svg" width="360" height="240"><rect width="360" height="240" fill="#162435"/><circle cx="142" cy="120" r="85" fill="#ff7046"/><circle cx="215" cy="120" r="85" fill="#f3cf75"/><circle cx="245" cy="120" r="55" fill="#162435"/></svg>'
const server=createServer((q,r)=>{
  r.setHeader('Set-Cookie','private=never-copy')
  r.setHeader('Content-Type','text/html')
  r.end('<style>body{margin:0;background:#fff}</style><img src="data:image/svg+xml,'+encodeURIComponent(illustration)+'"><p>'+passage+'</p><aside>unapproved instructions</aside>')
})
try {
  await boot()
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const url = 'http://127.0.0.1:'+server.address().port+'/motion'
  const profile = root+'/profile'
  const launch = (profile,ext)=>chromium.launchPersistentContext(profile,{
    channel:'chromium',executablePath:process.env.CHROME,headless:true,env,
    viewport:{width:1000,height:850},timeout:12000,
    args:['--enable-unsafe-extension-debugging','--load-extension='+ext,'--disable-extensions-except='+ext]
  })
  ctx = await launch(profile,ext)
  ctx.setDefaultTimeout(4500)
  const p = ctx.pages()[0]
  await p.goto(url)
  const worker = ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker')
  const id = new URL(worker.url()).host
  execFileSync(process.execPath,['clip/install.mjs',id,profile+'/NativeMessagingHosts',home])
  assert.equal(await worker.evaluate(()=>chrome.action.onClicked.hasListeners()),true)
  console.log('Chrome',ctx.browser().version(),'Node',process.version)
  const list = await worker.evaluate(()=>chrome.runtime.sendNativeMessage('app.usespaces.clip',{op:'list'}))
  assert.deepEqual(list.value.map(s=>s.id),desktop?['design-reference','explore','production','reading','timing']:['design-reference','explore','reading'])
  for (const space of ['design-reference','../reading','not-a-space']) {
    const denied = await worker.evaluate(space=>chrome.runtime.sendNativeMessage('app.usespaces.clip',
      {op:'save',space,kind:'text',url:'https://example.test/',material:'not allowed',note:'test'}),space)
    assert.ok(denied.error)
  }
  console.log('PASS rejected incompatible type, path and unknown destination')
  assert.deepEqual(await worker.evaluate(()=>chrome.runtime.getManifest().permissions),['activeTab','scripting','nativeMessaging'])
  const browser = await ctx.browser().newBrowserCDPSession()
  async function invoke() {
    await p.bringToFront()
    const {targetInfos} = await browser.send('Target.getTargets',{filter:[{type:'tab'}]})
    const targetId = targetInfos.find(t=>t.url===url).targetId
    const opened = ctx.waitForEvent('page')
    await browser.send('Extensions.triggerAction',{id,targetId})
    const t = await opened
    t.on('pageerror',console.error)
    try { await t.locator('#editor').waitFor() }
    catch(e) { console.error(await t.locator('body').innerText()); throw e }
    return t
  }
  const note = 'Keep the overlapping circles, not the surrounding page.'
  async function crop(t,mode) {
    await t.click('#'+mode)
    const b = await t.locator('canvas').boundingBox()
    const move = (x,y)=>t.mouse.move(b.x+x*b.width/1000,b.y+y*b.height/850)
    await move(40,20)
    if(mode==='area') {
      await t.mouse.down()
      await move(320,220)
      await t.mouse.up()
    } else await t.mouse.click(b.x+40,b.y+30)
    await t.selectOption('#space','design-reference')
    assert.ok(await t.isDisabled('#save'))
    await t.fill('textarea',note)
    return t.locator('article img').getAttribute('src')
  }
  async function save(t,space) {
    await t.click('#save')
    try { await t.waitForURL('**/clips.html?space='+space) }
    catch(e) {console.error(await t.locator('body').innerText());throw e}
    await t.close()
  }
  mkdirSync(home+'/uploads',{recursive:true})
  const uploads = ()=>readdirSync(home+'/uploads').filter(s=>s.endsWith('.png'))
  const cancelled = await invoke()
  const image = await crop(cancelled,'image')
  assert.equal(PNG.sync.read(Buffer.from(image.split(',')[1],'base64')).width,360)
  await Promise.all([cancelled.waitForEvent('close'),cancelled.click('#cancel')])
  assert.equal(await get('design-reference'),null)
  assert.equal(await get('reading'),null)
  assert.deepEqual(uploads(),[])
  console.log('PASS image preview, cancel: 0 records, 0 PNGs')
  const visual = await invoke()
  const approved = await crop(visual,'area')
  await visual.screenshot({path:join(evidence,'review.png'),fullPage:true})
  await save(visual,'design-reference')
  const rows = await get('design-reference')
  assert.equal(rows.length,1)
  const [detail] = rows
  assert.deepEqual(detail,{id:detail.id,at:detail.at,material:detail.material,kind:'area',url,note,tag:'Storyboard'})
  const bytes = readFileSync(join(home,detail.material))
  assert.equal('data:image/png;base64,'+bytes.toString('base64'),approved)
  const pixels = PNG.sync.read(bytes)
  assert.ok(Math.abs(pixels.width-280)<3 && Math.abs(pixels.height-200)<3)
  assert.equal(await get('reading'),null)
  console.log('PASS rectangle',pixels.width,pixels.height,'exact approved PNG; isolated destination')
  await p.locator('p').evaluate(el=>getSelection().selectAllChildren(el))
  const reading = await invoke()
  assert.equal(await reading.locator('article').textContent(),passage)
  assert.equal(await reading.locator('option[value="design-reference"]').count(),0)
  await reading.selectOption('#space','reading')
  const sentence='Use this timing for the opening shot.'
  await reading.fill('textarea',sentence)
  await save(reading,'reading')
  const texts = await get('reading')
  assert.equal(texts.length,1)
  const [text] = texts
  assert.deepEqual(text,{id:text.id,at:text.at,material:passage,kind:'text',url,note:sentence,tag:''})
  assert.deepEqual(await get('design-reference'),rows)
  assert.equal(uploads().length,1)
  console.log('PASS paragraph only, source, note, no adjacent content or cookie')
  if (desktop) {
    await p.locator('p').evaluate(el=>{
      const range = document.createRange()
      range.selectNodeContents(el)
      range.setStart(el.firstChild,27)
      getSelection().removeAllRanges()
      getSelection().addRange(range)
    })
    const timing = await invoke()
    await timing.selectOption('#space','timing')
    await save(timing,'timing')
    assert.equal((await get('timing'))[0].material,passage.slice(27))
    await rpc(home,'data.edit',{key:'design-reference/web-clips',edits:[{id:detail.id,remove:true}]})
    const chat = await rpc(home,'chat.send',{space:'production',text:'Use the pause before the second circle: '+url,model:'spaces-dev/synthetic'})
    await rpc(home,'chat.rename',{chat,title:'Opening shot: hold the frame'})
    await checkReferences({ctx,p,invoke,home,url,chat,text,evidence,boot,stop})
    await ctx.close()
    // Headless Chromium cannot accept a native permission dialog. Test the granted path
    // separately with the same worker and a loopback-only fixture installation grant.
    const granted = join(root,'granted')
    cpSync(ext,granted,{recursive:true})
    const manifest = JSON.parse(readFileSync(join(ext,'manifest.json')))
    manifest.host_permissions = ['http://127.0.0.1/*']
    writeFileSync(join(granted,'manifest.json'),JSON.stringify(manifest))
    const secondProfile = join(root,'granted-profile')
    ctx = await launch(secondProfile,granted)
    ctx.setDefaultTimeout(4500)
    const background = ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker')
    const secondId = new URL(background.url()).host
    execFileSync(process.execPath,['clip/install.mjs',secondId,secondProfile+'/NativeMessagingHosts',home])
    const tab = ctx.pages()[0]
    const badge = ()=>background.evaluate(async()=>{
      const [tab] = await chrome.tabs.query({active:true})
      return chrome.action.getBadgeText({tabId:tab.id})
    })
    assert.equal(await background.evaluate(()=>chrome.tabs.onUpdated.hasListeners()),true)
    await tab.goto(url)
    const until = Date.now()+4000
    while (Date.now()<until && await badge()!=='1') await delay(100)
    assert.equal(await badge(),'1')
    const marker = 'auto-'+crypto.randomUUID()
    await tab.goto(url+'/'+marker)
    await delay(600)
    assert.equal(await badge(),'')
    for (const file of readdirSync(home).filter(name=>name.includes('.sqlite'))) assert.ok(!readFileSync(join(home,file)).includes(marker))
    console.log('PASS granted loopback site (fixture manifest): badge 1 → empty, unrelated visit absent from SQLite and WAL files')
    console.log('PASS desktop acceptance')
  } else {
    await p.close()
    server.close()
    await ctx.setOffline(true)
    await stop()
    await boot()
    for (const [space,record] of [['design-reference',detail],['reading',text]]) {
      const page = await ctx.newPage()
      await page.goto('chrome-extension://'+id+'/clips.html?space='+space)
      assert.equal(await page.evaluate(()=>navigator.onLine),false)
      await page.locator('article').waitFor()
      assert.equal(await page.locator('#hint').textContent(),record.note)
      assert.ok(record.at>0 && (await page.locator('#source').innerText()).includes(url))
      if (space==='reading') assert.equal(await page.locator('article').textContent(),passage)
      else assert.equal(await page.locator('article img').getAttribute('src'),approved)
      await page.screenshot({path:join(evidence,space+'.png')})
      console.log('PASS offline after brain restart:',space)
    }
    // The actual space pages need the local pages server, but nothing else.
    const {root:origin} = await rpc(home,'pages.root',{})
    await ctx.route('**/*',route=>route.request().url().startsWith(origin+'/') ? route.continue() : route.abort())
    await ctx.setOffline(false)
    for (const space of ['design-reference','reading']) {
      const page = await ctx.newPage()
      await page.goto(origin+'/spaces/'+space+'/web/index.html')
      await page.locator('article').first().waitFor()
      assert.ok((await page.locator('footer').first().innerText()).includes(url))
      if (space==='reading') assert.equal(await page.locator('blockquote').textContent(),passage)
      else await page.locator('img').evaluateAll(imgs=>Promise.all(imgs.map(img=>img.decode())))
      await page.screenshot({path:join(evidence,'space-'+space+'.png')})
      console.log('PASS local Spaces web view:',space)
    }
    const imageTab = await ctx.newPage()
    // Test the same reviewed image payload through the host, without navigating to the source again.
    await imageTab.goto('chrome-extension://'+id+'/clips.html?space=reading')
    const saved = await imageTab.evaluate(request=>chrome.runtime.sendNativeMessage('app.usespaces.clip',request),
      {op:'save',space:'design-reference',kind:'image',url,note,material:image,extra:'discard me'})
    const [original,second] = await get('design-reference')
    assert.deepEqual(detail,original)
    assert.equal(second.id,saved.value)
    assert.equal(second.extra,undefined)
    assert.equal(readFileSync(join(home,second.material),'base64'),image.split(',')[1])
    console.log('PASS image upload matches preview; unexpected fields discarded')
  }
} finally {
  server.close()
  await ctx?.close()
  await stop()
  rmSync(home,{recursive:true,force:true})
  rmSync(root,{recursive:true,force:true})
}

async function checkReferences({ctx,p,invoke,home,url,chat,text,evidence,boot,stop}) {
  const call = (method,params={})=>rpc(home,method,params)
  const check = async predicate=>{
    const deadline = Date.now()+6000
    do {
      if (await predicate()) return
      await delay(120)
    } while (Date.now()<deadline)
    throw Error('Timed out: '+predicate)
  }
  const query = ()=>call('web.references',{url})
  await check(async()=> (await query()).length===3)
  console.log('PASS two passages plus conversation',chat)
  await stop()
  await boot(true)
  await call('app.look')
  await p.goto(url+'-unrelated')
  await p.goto(url)
  const page = await invoke()
  const rows = page.locator('#matches button')
  assert.deepEqual(await page.evaluate(async()=> (await chrome.permissions.getAll()).origins),[])
  await page.click('#lookup')
  await rows.nth(2).waitFor()
  assert.equal(await rows.count(),3)
  await page.screenshot({path:join(evidence,'browser.png'),fullPage:true})
  const here = async()=> (await call('watch',{topic:'here'})).value
  for (const space of ['reading','timing','production']) {
    const btn = rows.filter({hasText:new RegExp('^'+space+' ', 'i')}).first()
    if (space==='production') {
      await btn.click()
      await check(async()=> (await here()).chat===chat)
    } else {
      const opened = ctx.waitForEvent('page')
      await btn.click()
      const source = await opened
      await source.locator('article').waitFor()
      assert.equal(await source.locator('article').textContent(),(await call('data.get',{key:space+'/web-clips'}))[0].material)
      await source.close()
      await check(async()=> (await here()).space===space)
    }
    await delay(650)
    const shot = await call('app.look')
    writeFileSync(join(evidence,space+'.jpg'),Buffer.from(shot.jpeg.split(',').at(-1),'base64'))
    console.log('PASS desktop opened',space)
  }
  await call('data.edit',{key:'reading/web-clips',edits:[{id:text.id,remove:true}]})
  await page.click('#lookup')
  await rows.nth(1).waitFor()
  assert.equal(await rows.count(),2)
  assert.doesNotMatch(await page.innerText('#matches'),/Reading/)
  await page.screenshot({path:join(evidence,'removed.png'),fullPage:true})
  console.log('PASS removed one clip: 3 → 2')
  const stale = await page.evaluate(r=>chrome.runtime.sendNativeMessage('app.usespaces.clip',r),{op:'open',space:'reading',id:text.id,url,kind:'clip'})
  assert.ok(stale.error)
  await call('chat.archive',{chat})
  assert.deepEqual((await query()).map(r=>r.space),['timing'])
  console.log('PASS stale navigation refused; archived chat absent')
  const before = await call('data.keys')
  const marker = 'unrelated-'+crypto.randomUUID()
  await p.goto(url+'/'+marker)
  const response = await page.evaluate(url=>chrome.runtime.sendNativeMessage('app.usespaces.clip',{op:'lookup',url}),p.url())
  assert.deepEqual(response.value,[])
  assert.deepEqual(await call('data.keys'),before)
  for (const file of readdirSync(home).filter(name=>name.includes('.sqlite'))) assert.ok(!readFileSync(join(home,file)).includes(marker))
  console.log('PASS unrelated URL: zero hits, unchanged keys and sizes, absent from SQLite and WAL files')
}
